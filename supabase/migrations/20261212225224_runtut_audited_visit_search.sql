create extension if not exists pg_trgm with schema extensions;

create index hospitalops_visits_search_trgm on public.hospitalops_patient_visits using gin
  ((patient_name || ' ' || coalesce(mrn, '') || ' ' || coalesce(registration, '')) extensions.gin_trgm_ops);
create index hospitalops_visits_workspace_unit_id on public.hospitalops_patient_visits (workspace_id, lower(unit), id desc);
create index hospitalops_visits_workspace_payer_id on public.hospitalops_patient_visits (workspace_id, lower(payer_name), id desc);

create function runtut_private.hospitalops_patient_search_page(
  target_workspace uuid, before_id bigint default null, page_size integer default 25,
  search_text text default null, discharged_from date default null, discharged_to date default null,
  visit_unit text default null, payer text default null
)
returns jsonb language plpgsql volatile security definer set search_path = '' as $$
declare
  actor uuid := auth.uid();
  term text := nullif(btrim(search_text), '');
  unit_filter text := nullif(lower(btrim(visit_unit)), '');
  payer_filter text := nullif(lower(btrim(payer)), '');
  needle text;
  result jsonb;
begin
  if actor is null or not exists (
    select 1 from public.hospitalops_workspace_members m
    where m.user_id = actor and m.workspace_id = target_workspace
  ) then
    raise insufficient_privilege using message = 'Workspace access denied';
  end if;

  if page_size is null or page_size not between 1 and 100 or before_id < 1
    or length(term) > 120 or length(unit_filter) > 120 or length(payer_filter) > 120
    or discharged_from > discharged_to then
    raise exception 'Invalid search arguments' using errcode = '22023';
  end if;

  needle := '%' || replace(replace(replace(term, chr(92), chr(92)||chr(92)),
    '%', chr(92)||'%'), '_', chr(92)||'_') || '%';

  with hits as materialized (
    select v.id, v.patient_name, v.mrn, v.registration, v.admitted_on, v.discharged_on,
      v.unit, v.payer_name, v.payer_group, v.revenue
    from public.hospitalops_patient_visits v
    where v.workspace_id = target_workspace
      and (before_id is null or v.id < before_id)
      and (needle is null or (v.patient_name || ' ' || coalesce(v.mrn, '') || ' ' || coalesce(v.registration, ''))
        ilike needle escape chr(92))
      and (discharged_from is null or v.discharged_on >= discharged_from)
      and (discharged_to is null or v.discharged_on <= discharged_to)
      and (unit_filter is null or lower(v.unit) = unit_filter)
      and (payer_filter is null or lower(v.payer_name) = payer_filter)
    order by v.id desc
    limit page_size + 1
  ), page as (
    select * from hits order by id desc limit page_size
  )
  select jsonb_build_object('rows', coalesce(jsonb_agg(to_jsonb(page) ||
    jsonb_build_object('id', page.id::text) order by page.id desc), '[]'::jsonb),
    'more', (select count(*) > page_size from hits),
    'next_cursor', case when (select count(*) > page_size from hits) then min(page.id)::text end)
  into result from page;

  insert into runtut_private.patient_access_log (workspace_id, actor_id, action)
  values (target_workspace, actor, 'list');
  return result;
end;
$$;

revoke all on function runtut_private.hospitalops_patient_search_page(uuid,bigint,integer,text,date,date,text,text)
  from public, anon, authenticated;
grant execute on function runtut_private.hospitalops_patient_search_page(uuid,bigint,integer,text,date,date,text,text)
  to authenticated;

create function public.hospitalops_patient_search_page(
  target_workspace uuid, before_id bigint default null, page_size integer default 25,
  search_text text default null, discharged_from date default null, discharged_to date default null,
  visit_unit text default null, payer text default null
)
returns jsonb language sql volatile security invoker set search_path = '' as $$
  select runtut_private.hospitalops_patient_search_page(
    target_workspace, before_id, page_size, search_text, discharged_from, discharged_to, visit_unit, payer);
$$;

revoke all on function public.hospitalops_patient_search_page(uuid,bigint,integer,text,date,date,text,text)
  from public, anon, authenticated;
grant execute on function public.hospitalops_patient_search_page(uuid,bigint,integer,text,date,date,text,text)
  to authenticated;
notify pgrst, 'reload schema';
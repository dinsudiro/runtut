create function runtut_private.payer_reference_key(value text) returns text
language sql immutable strict set search_path='' as $$
 select lower(btrim(regexp_replace(value,'[[:space:]]+',' ','g')));
$$;
revoke all on function runtut_private.payer_reference_key(text) from public, anon;
grant execute on function runtut_private.payer_reference_key(text) to authenticated;
create table public.hospitalops_payer_references (
 workspace_id uuid not null references public.hospitalops_workspaces(id) on delete cascade,
 payer_name text not null check(length(btrim(payer_name)) between 1 and 250),
 payer_type text not null check(length(btrim(payer_type)) between 1 and 120),
 payer_key text generated always as (runtut_private.payer_reference_key(payer_name)) stored,
 primary key (workspace_id,payer_key),
 check (payer_key <> '')
);
alter table public.hospitalops_payer_references enable row level security;
revoke all on public.hospitalops_payer_references from public, anon, authenticated;
grant select, insert, update on public.hospitalops_payer_references to authenticated;
create policy payer_ref_manager on public.hospitalops_payer_references for all to authenticated
 using (exists (select 1 from public.hospitalops_workspace_members m where m.workspace_id=hospitalops_payer_references.workspace_id and m.user_id=(select auth.uid()) and m.role='owner'))
 with check (exists (select 1 from public.hospitalops_workspace_members m where m.workspace_id=hospitalops_payer_references.workspace_id and m.user_id=(select auth.uid()) and m.role='owner'));
CREATE OR REPLACE FUNCTION runtut_private.hospitalops_patient_search_page(target_workspace uuid, before_id bigint DEFAULT NULL::bigint, page_size integer DEFAULT 25, search_text text DEFAULT NULL::text, discharged_from date DEFAULT NULL::date, discharged_to date DEFAULT NULL::date, visit_unit text DEFAULT NULL::text, payer text DEFAULT NULL::text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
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
    jsonb_build_object('id', page.id::text, 'payer_type', ref.payer_type) order by page.id desc), '[]'::jsonb),
    'more', (select count(*) > page_size from hits),
    'next_cursor', case when (select count(*) > page_size from hits) then min(page.id)::text end)
  into result from page left join public.hospitalops_payer_references ref
    on ref.workspace_id=target_workspace and ref.payer_key=runtut_private.payer_reference_key(page.payer_name);

  insert into runtut_private.patient_access_log (workspace_id, actor_id, action)
  values (target_workspace, actor, 'list');
  return result;
end;
$function$;
CREATE OR REPLACE FUNCTION runtut_private.hospitalops_patient_visit_detail(target_workspace uuid, target_visit_id bigint)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  actor uuid := auth.uid();
  result jsonb;
begin
  if actor is null or not exists (
    select 1 from public.hospitalops_workspace_members m
    where m.user_id = actor and m.workspace_id = target_workspace
  ) then
    raise insufficient_privilege using message = 'Workspace access denied';
  end if;

  select to_jsonb(v) || jsonb_build_object('id', v.id::text, 'payer_type', ref.payer_type) into result
  from public.hospitalops_patient_visits v
  left join public.hospitalops_payer_references ref on ref.workspace_id=v.workspace_id
    and ref.payer_key=runtut_private.payer_reference_key(v.payer_name)
  where v.workspace_id = target_workspace and v.id = target_visit_id;

  if not found then
    raise sqlstate 'PT404' using message = 'Visit not found';
  end if;

  insert into runtut_private.patient_access_log (workspace_id, actor_id, action, visit_id)
  values (target_workspace, actor, 'detail', target_visit_id);
  return result;
end;
$function$;
CREATE OR REPLACE FUNCTION runtut_private.hospitalops_patient_visit_update(target_workspace uuid, target_visit_id bigint, expected_revision integer, new_unit text, new_payer_name text, new_admitted_on date, new_discharged_on date)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  actor uuid := auth.uid();
  prior_visit public.hospitalops_patient_visits;
  updated_visit public.hospitalops_patient_visits;
  editable_fields text[] := array['unit','payer_name','admitted_on','discharged_on','revision'];
begin
  if actor is null or not exists (
    select 1 from public.hospitalops_workspace_members m
    where m.user_id=actor and m.workspace_id=target_workspace and m.role='owner'
  ) then
    raise insufficient_privilege using message='Workspace manager access required';
  end if;
  if expected_revision is null or expected_revision < 0 or length(new_unit)>120 or length(new_payer_name)>120
    or new_discharged_on < new_admitted_on then
    raise exception 'Invalid visit values' using errcode='22023';
  end if;
  select v.* into prior_visit from public.hospitalops_patient_visits v
  where v.workspace_id=target_workspace and v.id=target_visit_id for update;
  if not found then raise sqlstate 'PT404' using message='Visit not found'; end if;
  if prior_visit.revision <> expected_revision then
    raise sqlstate 'PT409' using message='Visit has changed';
  end if;
  update public.hospitalops_patient_visits v
  set unit=nullif(btrim(new_unit),''),
      payer_name=nullif(btrim(new_payer_name),''),
      payer_group=case when lower(v.payer_name) is distinct from lower(nullif(btrim(new_payer_name),''))
                        then null else v.payer_group end,
      admitted_on=new_admitted_on, discharged_on=new_discharged_on, revision=v.revision+1
  where v.workspace_id=target_workspace and v.id=target_visit_id returning v.* into updated_visit;
  insert into runtut_private.patient_edit_log (workspace_id,visit_id,actor_id,previous_fields,updated_fields)
  select target_workspace,target_visit_id,actor,
    (select jsonb_object_agg(key,value) from jsonb_each(to_jsonb(prior_visit)) where key=any(editable_fields || array['payer_group'])),
    (select jsonb_object_agg(key,value) from jsonb_each(to_jsonb(updated_visit)) where key=any(editable_fields || array['payer_group']));
  return to_jsonb(updated_visit) || jsonb_build_object('id',updated_visit.id::text, 'payer_type',
    (select ref.payer_type from public.hospitalops_payer_references ref where ref.workspace_id=target_workspace
      and ref.payer_key=runtut_private.payer_reference_key(updated_visit.payer_name)));
end;
$function$;
notify pgrst,'reload schema';
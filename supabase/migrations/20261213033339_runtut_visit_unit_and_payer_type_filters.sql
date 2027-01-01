CREATE OR REPLACE FUNCTION runtut_private.hospitalops_patient_search_page_v2(target_workspace uuid, before_id bigint DEFAULT NULL::bigint, page_size integer DEFAULT 25, search_text text DEFAULT NULL::text, discharged_from date DEFAULT NULL::date, discharged_to date DEFAULT NULL::date, visit_unit text DEFAULT NULL::text, payer_type text DEFAULT NULL::text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  actor uuid := auth.uid();
  term text := nullif(btrim(search_text), '');
  unit_filter text := nullif(lower(btrim(visit_unit)), '');
  payer_filter text := nullif(lower(btrim(payer_type)), '');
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
      and (payer_filter is null or exists (
        select 1 from public.hospitalops_payer_references f
        where f.workspace_id=target_workspace and f.payer_key=runtut_private.payer_reference_key(v.payer_name)
          and lower(btrim(f.payer_type))=payer_filter))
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
revoke all on function runtut_private.hospitalops_patient_search_page_v2(uuid,bigint,integer,text,date,date,text,text) from public,anon,authenticated;
grant execute on function runtut_private.hospitalops_patient_search_page_v2(uuid,bigint,integer,text,date,date,text,text) to authenticated;
create function public.hospitalops_patient_search_page_v2(
 target_workspace uuid,before_id bigint default null,page_size integer default 25,
 search_text text default null,discharged_from date default null,discharged_to date default null,
 visit_unit text default null,payer_type text default null
) returns jsonb language sql volatile security invoker set search_path='' as $$
 select runtut_private.hospitalops_patient_search_page_v2(target_workspace,before_id,page_size,
   search_text,discharged_from,discharged_to,visit_unit,payer_type);
$$;
revoke all on function public.hospitalops_patient_search_page_v2(uuid,bigint,integer,text,date,date,text,text) from public,anon,authenticated;
grant execute on function public.hospitalops_patient_search_page_v2(uuid,bigint,integer,text,date,date,text,text) to authenticated;

create function runtut_private.hospitalops_patient_filter_options(target_workspace uuid)
returns jsonb language plpgsql stable security definer set search_path='' as $$
declare actor uuid := auth.uid(); result jsonb;
begin
 if actor is null or not exists (select 1 from public.hospitalops_workspace_members m
   where m.workspace_id=target_workspace and m.user_id=actor) then
   raise insufficient_privilege using message='Workspace access denied';
 end if;
 with pairs as materialized (
   select distinct v.unit, v.payer_name from public.hospitalops_patient_visits v
   where v.workspace_id=target_workspace
 ), units as (
   select min(unit) label from pairs where nullif(btrim(unit),'') is not null group by lower(unit)
 ), payer_names as (
   select distinct payer_name from pairs where payer_name is not null
 ), types as (
   select min(btrim(ref.payer_type)) label from payer_names p
   join public.hospitalops_payer_references ref on ref.workspace_id=target_workspace
     and ref.payer_key=runtut_private.payer_reference_key(p.payer_name)
   group by lower(btrim(ref.payer_type))
 )
 select jsonb_build_object(
   'units',coalesce((select jsonb_agg(label order by lower(label)) from units),'[]'::jsonb),
   'payer_types',coalesce((select jsonb_agg(label order by lower(label)) from types),'[]'::jsonb)
 ) into result;
 return result;
end;
$$;
revoke all on function runtut_private.hospitalops_patient_filter_options(uuid) from public,anon,authenticated;
grant execute on function runtut_private.hospitalops_patient_filter_options(uuid) to authenticated;
create function public.hospitalops_patient_filter_options(target_workspace uuid)
returns jsonb language sql stable security invoker set search_path='' as $$
 select runtut_private.hospitalops_patient_filter_options(target_workspace);
$$;
revoke all on function public.hospitalops_patient_filter_options(uuid) from public,anon,authenticated;
grant execute on function public.hospitalops_patient_filter_options(uuid) to authenticated;
notify pgrst,'reload schema';
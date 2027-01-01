create table public.hospitalops_referral_sample_references (
 id uuid primary key default gen_random_uuid(),
 workspace_id uuid not null references public.hospitalops_workspaces(id) on delete cascade,
 sample_name text not null check(length(btrim(sample_name)) between 1 and 250),
 unit_price numeric(12,2) not null check(unit_price>=0 and unit_price<10000000000),
 name_key text generated always as (runtut_private.payer_reference_key(sample_name)) stored,
 unique(workspace_id,name_key), check(name_key<>'')
);
alter table public.hospitalops_referral_sample_references enable row level security;
revoke all on public.hospitalops_referral_sample_references from public,anon,authenticated;
grant select on public.hospitalops_referral_sample_references to authenticated;
grant insert(workspace_id,sample_name,unit_price), update(unit_price) on public.hospitalops_referral_sample_references to authenticated;
create policy referral_sample_ref_manager on public.hospitalops_referral_sample_references for all to authenticated
 using (exists (select 1 from public.hospitalops_workspace_members m where m.workspace_id=hospitalops_referral_sample_references.workspace_id and m.user_id=(select auth.uid()) and m.role='owner'))
 with check (exists (select 1 from public.hospitalops_workspace_members m where m.workspace_id=hospitalops_referral_sample_references.workspace_id and m.user_id=(select auth.uid()) and m.role='owner'));

alter table public.hospitalops_patient_visits add column referral_samples jsonb not null default '[]'::jsonb;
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

  select to_jsonb(v) || jsonb_build_object('id', v.id::text, 'payer_type', ref.payer_type, 'referral_revenue', case when runtut_private.payer_reference_key(ref.payer_type)='mitra rumah sakit' then (select sum((x.value->>'unit_price')::numeric * (x.value->>'quantity')::integer) from jsonb_array_elements(v.referral_samples) x(value)) end, 'procedures', runtut_private.visit_procedures(v.workspace_id,v.procedure_ids)) into result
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
CREATE OR REPLACE FUNCTION runtut_private.hospitalops_patient_visit_update_v3(target_workspace uuid, target_visit_id bigint, expected_revision integer, new_unit text, new_payer_name text, new_admitted_on date, new_discharged_on date, new_procedure_ids uuid[], new_samples jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  actor uuid := auth.uid();
  resolved_samples jsonb;
  prior_visit public.hospitalops_patient_visits;
  updated_visit public.hospitalops_patient_visits;
  editable_fields text[] := array['unit','payer_name','admitted_on','discharged_on','revision','procedure_ids','referral_samples'];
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
  if new_procedure_ids is null or cardinality(new_procedure_ids)>50
     or cardinality(new_procedure_ids) <> (
       select count(*) from public.hospitalops_procedure_references ref
       where ref.workspace_id=target_workspace and ref.id=any(new_procedure_ids)
     ) then
    raise invalid_parameter_value using message='Invalid procedure selection';
  end if;
  select v.* into prior_visit from public.hospitalops_patient_visits v
  where v.workspace_id=target_workspace and v.id=target_visit_id for update;
  if not found then raise sqlstate 'PT404' using message='Visit not found'; end if;
  if prior_visit.revision <> expected_revision then
    raise sqlstate 'PT409' using message='Visit has changed';
  end if;
  if new_samples is null or jsonb_typeof(new_samples)<>'array' then
    raise invalid_parameter_value using message='Invalid referral samples';
  end if;
  if jsonb_array_length(new_samples)>50 then
    raise invalid_parameter_value using message='Too many referral samples';
  end if;
  if jsonb_array_length(new_samples)>0 and not exists (
    select 1 from public.hospitalops_payer_references p where p.workspace_id=target_workspace
      and p.payer_key=runtut_private.payer_reference_key(new_payer_name)
      and runtut_private.payer_reference_key(p.payer_type)='mitra rumah sakit'
  ) then raise invalid_parameter_value using message='Referral samples require hospital partner payer'; end if;

  select coalesce(jsonb_agg(jsonb_build_object(
      'id',ref.id,'sample_name',ref.sample_name,'quantity',item.quantity,
      'unit_price',coalesce((old.value->>'unit_price')::numeric,ref.unit_price)) order by item.position),'[]'::jsonb)
  into resolved_samples
  from jsonb_array_elements(new_samples) with ordinality item_json(value,position)
  cross join lateral (
    select (item_json.value->>'id')::uuid id,(item_json.value->>'quantity')::integer quantity,item_json.position
  ) item
  join public.hospitalops_referral_sample_references ref on ref.workspace_id=target_workspace and ref.id=item.id
  left join lateral (
    select value from jsonb_array_elements(prior_visit.referral_samples) x(value)
    where value->>'id'=ref.id::text limit 1
  ) old on true
  where item.quantity between 1 and 10000;
  if jsonb_array_length(resolved_samples)<>jsonb_array_length(new_samples) or
     (select count(distinct value->>'id') from jsonb_array_elements(resolved_samples) x(value))<>jsonb_array_length(resolved_samples)
  then raise invalid_parameter_value using message='Invalid or duplicate referral sample'; end if;
  update public.hospitalops_patient_visits v
  set unit=nullif(btrim(new_unit),''),
      payer_name=nullif(btrim(new_payer_name),''),
      payer_group=case when lower(v.payer_name) is distinct from lower(nullif(btrim(new_payer_name),''))
                        then null else v.payer_group end,
      admitted_on=new_admitted_on, discharged_on=new_discharged_on, procedure_ids=new_procedure_ids, referral_samples=resolved_samples, revision=v.revision+1
  where v.workspace_id=target_workspace and v.id=target_visit_id returning v.* into updated_visit;
  insert into runtut_private.patient_edit_log (workspace_id,visit_id,actor_id,previous_fields,updated_fields)
  select target_workspace,target_visit_id,actor,
    (select jsonb_object_agg(key,value) from jsonb_each(to_jsonb(prior_visit)) where key=any(editable_fields || array['payer_group'])),
    (select jsonb_object_agg(key,value) from jsonb_each(to_jsonb(updated_visit)) where key=any(editable_fields || array['payer_group']));
  return to_jsonb(updated_visit) || jsonb_build_object('id',updated_visit.id::text, 'procedures', runtut_private.visit_procedures(target_workspace,updated_visit.procedure_ids), 'referral_revenue',(select sum((x.value->>'unit_price')::numeric * (x.value->>'quantity')::integer) from jsonb_array_elements(updated_visit.referral_samples) x(value)), 'payer_type',
    (select ref.payer_type from public.hospitalops_payer_references ref where ref.workspace_id=target_workspace
      and ref.payer_key=runtut_private.payer_reference_key(updated_visit.payer_name)));
end;
$function$;
revoke all on function runtut_private.hospitalops_patient_visit_update_v3(uuid,bigint,integer,text,text,date,date,uuid[],jsonb) from public,anon,authenticated;
grant execute on function runtut_private.hospitalops_patient_visit_update_v3(uuid,bigint,integer,text,text,date,date,uuid[],jsonb) to authenticated;
create function public.hospitalops_patient_visit_update_v3(target_workspace uuid,target_visit_id bigint,expected_revision integer,
 new_unit text,new_payer_name text,new_admitted_on date,new_discharged_on date,new_procedure_ids uuid[],new_samples jsonb)
returns jsonb language sql volatile security invoker set search_path='' as $$
 select runtut_private.hospitalops_patient_visit_update_v3(target_workspace,target_visit_id,expected_revision,new_unit,new_payer_name,new_admitted_on,new_discharged_on,new_procedure_ids,new_samples);
$$;
revoke all on function public.hospitalops_patient_visit_update_v3(uuid,bigint,integer,text,text,date,date,uuid[],jsonb) from public,anon,authenticated;
grant execute on function public.hospitalops_patient_visit_update_v3(uuid,bigint,integer,text,text,date,date,uuid[],jsonb) to authenticated;
notify pgrst,'reload schema';
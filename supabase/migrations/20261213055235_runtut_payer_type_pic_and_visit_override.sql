create table public.hospitalops_payer_type_pic_references (
 workspace_id uuid not null references public.hospitalops_workspaces(id) on delete cascade,
 payer_type text not null check(length(btrim(payer_type)) between 1 and 120),
 pic_name text check(pic_name is null or length(btrim(pic_name)) between 1 and 120),
 name_key text generated always as (runtut_private.payer_reference_key(payer_type)) stored,
 primary key(workspace_id,name_key), check(name_key<>'')
);
alter table public.hospitalops_payer_type_pic_references enable row level security;
revoke all on public.hospitalops_payer_type_pic_references from public,anon,authenticated;
grant select on public.hospitalops_payer_type_pic_references to authenticated;
grant insert(workspace_id,payer_type,pic_name),update(pic_name) on public.hospitalops_payer_type_pic_references to authenticated;
create policy payer_type_pic_manager on public.hospitalops_payer_type_pic_references for all to authenticated
 using(exists(select 1 from public.hospitalops_workspace_members m where m.workspace_id=hospitalops_payer_type_pic_references.workspace_id and m.user_id=(select auth.uid()) and m.role='owner'))
 with check(exists(select 1 from public.hospitalops_workspace_members m where m.workspace_id=hospitalops_payer_type_pic_references.workspace_id and m.user_id=(select auth.uid()) and m.role='owner'));
alter table public.hospitalops_patient_visits add column pic_override text;
create function runtut_private.visit_default_pic(target_workspace uuid,payer_name text)
returns text language sql stable security invoker set search_path='' as $$
 select p.pic_name
 from public.hospitalops_payer_references r
 join public.hospitalops_payer_type_pic_references p on p.workspace_id=r.workspace_id
   and p.name_key=runtut_private.payer_reference_key(r.payer_type)
 where r.workspace_id=$1 and r.payer_key=runtut_private.payer_reference_key($2);
$$;
revoke all on function runtut_private.visit_default_pic(uuid,text) from public,anon,authenticated;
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

  select to_jsonb(v) || jsonb_build_object('id', v.id::text, 'payer_type', ref.payer_type, 'pic_utama', runtut_private.visit_default_pic(v.workspace_id, v.payer_name), 'sample_referral_match', runtut_private.referral_sample_match(v.workspace_id,v.payer_name,v.revenue), 'procedures', runtut_private.visit_procedures(v.workspace_id,v.procedure_ids)) into result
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
CREATE OR REPLACE FUNCTION runtut_private.hospitalops_patient_visit_update_with_pic(target_workspace uuid, target_visit_id bigint, expected_revision integer, new_unit text, new_payer_name text, new_admitted_on date, new_discharged_on date, new_procedure_ids uuid[], new_pic_override text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  actor uuid := auth.uid();
  prior_visit public.hospitalops_patient_visits;
  updated_visit public.hospitalops_patient_visits;
  editable_fields text[] := array['unit','payer_name','admitted_on','discharged_on','revision','procedure_ids','pic_override'];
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
  if length(new_pic_override)>120 then raise invalid_parameter_value using message='Invalid visit PIC'; end if;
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
  update public.hospitalops_patient_visits v
  set unit=nullif(btrim(new_unit),''),
      payer_name=nullif(btrim(new_payer_name),''),
      payer_group=case when lower(v.payer_name) is distinct from lower(nullif(btrim(new_payer_name),''))
                        then null else v.payer_group end,
      admitted_on=new_admitted_on, discharged_on=new_discharged_on, procedure_ids=new_procedure_ids, pic_override=nullif(btrim(new_pic_override),''), revision=v.revision+1
  where v.workspace_id=target_workspace and v.id=target_visit_id returning v.* into updated_visit;
  insert into runtut_private.patient_edit_log (workspace_id,visit_id,actor_id,previous_fields,updated_fields)
  select target_workspace,target_visit_id,actor,
    (select jsonb_object_agg(key,value) from jsonb_each(to_jsonb(prior_visit)) where key=any(editable_fields || array['payer_group'])),
    (select jsonb_object_agg(key,value) from jsonb_each(to_jsonb(updated_visit)) where key=any(editable_fields || array['payer_group']));
  return to_jsonb(updated_visit) || jsonb_build_object('id',updated_visit.id::text, 'procedures', runtut_private.visit_procedures(target_workspace,updated_visit.procedure_ids), 'pic_utama',runtut_private.visit_default_pic(target_workspace,updated_visit.payer_name), 'sample_referral_match',runtut_private.referral_sample_match(target_workspace,updated_visit.payer_name,updated_visit.revenue), 'payer_type',
    (select ref.payer_type from public.hospitalops_payer_references ref where ref.workspace_id=target_workspace
      and ref.payer_key=runtut_private.payer_reference_key(updated_visit.payer_name)));
end;
$function$;
revoke all on function runtut_private.hospitalops_patient_visit_update_with_pic(uuid,bigint,integer,text,text,date,date,uuid[],text) from public,anon,authenticated;
grant execute on function runtut_private.hospitalops_patient_visit_update_with_pic(uuid,bigint,integer,text,text,date,date,uuid[],text) to authenticated;
create function public.hospitalops_patient_visit_update_with_pic(target_workspace uuid,target_visit_id bigint,expected_revision integer,
 new_unit text,new_payer_name text,new_admitted_on date,new_discharged_on date,new_procedure_ids uuid[],new_pic_override text)
returns jsonb language sql volatile security invoker set search_path='' as $$
 select runtut_private.hospitalops_patient_visit_update_with_pic(target_workspace,target_visit_id,expected_revision,new_unit,new_payer_name,
 new_admitted_on,new_discharged_on,new_procedure_ids,new_pic_override);
$$;
revoke all on function public.hospitalops_patient_visit_update_with_pic(uuid,bigint,integer,text,text,date,date,uuid[],text) from public,anon,authenticated;
grant execute on function public.hospitalops_patient_visit_update_with_pic(uuid,bigint,integer,text,text,date,date,uuid[],text) to authenticated;
notify pgrst,'reload schema';
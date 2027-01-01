create sequence runtut_private.touchpoint_code_seq;
create table runtut_private.touchpoint_references (
 id uuid primary key default gen_random_uuid(), workspace_id uuid not null,
 kind text not null check (kind in ('campaign','event')), name text not null,
 code text not null unique, spend numeric(16,2) not null check (spend>=0 and spend<>'NaN'::numeric),
 pic_user_id uuid not null, unique(workspace_id,id)
);
alter table runtut_private.touchpoint_references enable row level security;
create unique index touchpoint_names on runtut_private.touchpoint_references(workspace_id,kind,lower(name));
alter table public.hospitalops_patient_visits add column touchpoint_id uuid,
 add foreign key(workspace_id,touchpoint_id) references runtut_private.touchpoint_references(workspace_id,id);

create function runtut_private.visit_touchpoint(w uuid, ref uuid) returns jsonb language sql stable set search_path to '' as $$
 select jsonb_build_object('id',t.id,'kind',t.kind,'name',t.name,'code',t.code)
 from runtut_private.touchpoint_references t where t.workspace_id=w and t.id=ref
$$;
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

  select to_jsonb(v) || jsonb_build_object('id', v.id::text, 'touchpoint', runtut_private.visit_touchpoint(v.workspace_id,v.touchpoint_id), 'payer_type', ref.payer_type, 'ucc_affiliate_name', ucc.affiliate_name, 'pic_assignment', runtut_private.visit_pic(v.workspace_id,v.payer_name,v.ucc_affiliate_id,v.pic_user_id,v.pic_override),
  'can_edit_attribution', (runtut_private.visit_pic(v.workspace_id,v.payer_name,v.ucc_affiliate_id,v.pic_user_id,v.pic_override)->>'user_id')=actor::text,
  'my_pic_claim', (select c.status from public.hospitalops_pic_claims c where c.visit_id=v.id and c.workspace_id=v.workspace_id and c.requester_id=actor order by c.requested_at desc,c.id desc limit 1), 'pic_utama', runtut_private.visit_default_pic(v.workspace_id, v.payer_name), 'sample_referral_match', runtut_private.referral_sample_match(v.workspace_id,v.payer_name,v.revenue), 'procedures', runtut_private.visit_procedures(v.workspace_id,v.procedure_ids)) into result
  from public.hospitalops_patient_visits v
  left join public.hospitalops_payer_references ref on ref.workspace_id=v.workspace_id
    and ref.payer_key=runtut_private.payer_reference_key(v.payer_name)
  left join public.hospitalops_ucc_affiliates ucc on ucc.workspace_id=v.workspace_id and ucc.id=v.ucc_affiliate_id
  where v.workspace_id = target_workspace and v.id = target_visit_id;

  if not found then
    raise sqlstate 'PT404' using message = 'Visit not found';
  end if;

  insert into runtut_private.patient_access_log (workspace_id, actor_id, action, visit_id)
  values (target_workspace, actor, 'detail', target_visit_id);
  return result;
end;
$function$;
CREATE OR REPLACE FUNCTION runtut_private.hospitalops_patient_visit_update_touchpoint(target_workspace uuid, target_visit_id bigint, expected_revision integer, new_unit text, new_payer_name text, new_admitted_on date, new_discharged_on date, new_procedure_ids uuid[], new_pic_override text, new_ucc_referred boolean, new_ucc_affiliate_id uuid, new_pic_user_id uuid, new_touchpoint_id uuid, keep_touchpoint boolean)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  actor uuid := auth.uid();
  manager boolean;
  prior_visit public.hospitalops_patient_visits;
  updated_visit public.hospitalops_patient_visits;
  editable_fields text[] := array['unit','payer_name','admitted_on','discharged_on','revision','procedure_ids','pic_override','ucc_referred','ucc_affiliate_id','pic_user_id','touchpoint_id'];
begin
  if actor is null or not exists (
    select 1 from public.hospitalops_workspace_members m
    where m.user_id=actor and m.workspace_id=target_workspace
  ) then
    raise insufficient_privilege using message='Workspace manager access required';
  end if;
  select exists(select 1 from public.hospitalops_workspace_members m
    where m.user_id=actor and m.workspace_id=target_workspace and m.role='owner') into manager;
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
  if (new_ucc_referred is true) <> (new_ucc_affiliate_id is not null) or
    (new_ucc_affiliate_id is not null and not exists (
      select 1 from public.hospitalops_ucc_affiliates a where a.workspace_id=target_workspace and a.id=new_ucc_affiliate_id
    )) then raise invalid_parameter_value using message='Invalid Teman UCC affiliate'; end if;
  select v.* into prior_visit from public.hospitalops_patient_visits v
  where v.workspace_id=target_workspace and v.id=target_visit_id for update;
  if not found then raise sqlstate 'PT404' using message='Visit not found'; end if;
  if prior_visit.revision <> expected_revision then
    raise sqlstate 'PT409' using message='Visit has changed';
  end if;
  if not manager then
    if (runtut_private.visit_pic(target_workspace,prior_visit.payer_name,prior_visit.ucc_affiliate_id,
        prior_visit.pic_user_id,prior_visit.pic_override)->>'user_id') is distinct from actor::text
    then raise insufficient_privilege using message='Only the current PIC can edit this visit'; end if;
    new_unit:=prior_visit.unit; new_payer_name:=prior_visit.payer_name;
    new_admitted_on:=prior_visit.admitted_on; new_discharged_on:=prior_visit.discharged_on;
    new_pic_user_id:=prior_visit.pic_user_id; new_pic_override:=prior_visit.pic_override;
  elsif new_pic_user_id is not null and not exists (
    select 1 from public.hospitalops_workspace_members m where m.workspace_id=target_workspace and m.user_id=new_pic_user_id
  ) then raise invalid_parameter_value using message='PIC must belong to workspace'; end if;
  if keep_touchpoint then new_touchpoint_id:=prior_visit.touchpoint_id; end if;
  update public.hospitalops_patient_visits v
  set unit=nullif(btrim(new_unit),''),
      payer_name=nullif(btrim(new_payer_name),''),
      payer_group=case when lower(v.payer_name) is distinct from lower(nullif(btrim(new_payer_name),''))
                        then null else v.payer_group end,
      admitted_on=new_admitted_on, discharged_on=new_discharged_on, procedure_ids=new_procedure_ids, pic_user_id=new_pic_user_id, pic_override=case when new_pic_user_id is null then nullif(btrim(new_pic_override),'') end, ucc_referred=new_ucc_referred, ucc_affiliate_id=new_ucc_affiliate_id, touchpoint_id=new_touchpoint_id, revision=v.revision+1
  where v.workspace_id=target_workspace and v.id=target_visit_id returning v.* into updated_visit;
  insert into runtut_private.patient_edit_log (workspace_id,visit_id,actor_id,previous_fields,updated_fields)
  select target_workspace,target_visit_id,actor,
    (select jsonb_object_agg(key,value) from jsonb_each(to_jsonb(prior_visit)) where key=any(editable_fields || array['payer_group'])),
    (select jsonb_object_agg(key,value) from jsonb_each(to_jsonb(updated_visit)) where key=any(editable_fields || array['payer_group']));
  return to_jsonb(updated_visit) || jsonb_build_object('id',updated_visit.id::text, 'touchpoint',runtut_private.visit_touchpoint(target_workspace,updated_visit.touchpoint_id), 'procedures', runtut_private.visit_procedures(target_workspace,updated_visit.procedure_ids), 'ucc_affiliate_name',(select a.affiliate_name from public.hospitalops_ucc_affiliates a where a.workspace_id=target_workspace and a.id=updated_visit.ucc_affiliate_id), 'pic_assignment',runtut_private.visit_pic(target_workspace,updated_visit.payer_name,updated_visit.ucc_affiliate_id,updated_visit.pic_user_id,updated_visit.pic_override),
    'can_edit_attribution',(runtut_private.visit_pic(target_workspace,updated_visit.payer_name,updated_visit.ucc_affiliate_id,updated_visit.pic_user_id,updated_visit.pic_override)->>'user_id')=actor::text,
    'my_pic_claim',(select c.status from public.hospitalops_pic_claims c where c.visit_id=target_visit_id and c.workspace_id=target_workspace and c.requester_id=actor order by c.requested_at desc,c.id desc limit 1), 'pic_utama',runtut_private.visit_default_pic(target_workspace,updated_visit.payer_name), 'sample_referral_match',runtut_private.referral_sample_match(target_workspace,updated_visit.payer_name,updated_visit.revenue), 'payer_type',
    (select ref.payer_type from public.hospitalops_payer_references ref where ref.workspace_id=target_workspace
      and ref.payer_key=runtut_private.payer_reference_key(updated_visit.payer_name)));
end;
$function$;
revoke all on function runtut_private.hospitalops_patient_visit_update_touchpoint(uuid,bigint,integer,text,text,date,date,uuid[],text,boolean,uuid,uuid,uuid,boolean) from public,anon,authenticated;
create or replace function runtut_private.hospitalops_patient_visit_update_account(target_workspace uuid,target_visit_id bigint,expected_revision integer,new_unit text,new_payer_name text,new_admitted_on date,new_discharged_on date,new_procedure_ids uuid[],new_pic_override text,new_ucc_referred boolean,new_ucc_affiliate_id uuid,new_pic_user_id uuid)
returns jsonb language sql security definer set search_path to '' as $$
 select runtut_private.hospitalops_patient_visit_update_touchpoint(target_workspace,target_visit_id,expected_revision,new_unit,new_payer_name,new_admitted_on,new_discharged_on,new_procedure_ids,new_pic_override,new_ucc_referred,new_ucc_affiliate_id,new_pic_user_id,null,true)
$$;
create function public.hospitalops_patient_visit_update_touchpoint(target_workspace uuid,target_visit_id bigint,expected_revision integer,new_unit text,new_payer_name text,new_admitted_on date,new_discharged_on date,new_procedure_ids uuid[],new_pic_override text,new_ucc_referred boolean,new_ucc_affiliate_id uuid,new_pic_user_id uuid,new_touchpoint_id uuid,keep_touchpoint boolean)
returns jsonb language sql security definer set search_path to '' as $$
 select runtut_private.hospitalops_patient_visit_update_touchpoint(target_workspace,target_visit_id,expected_revision,new_unit,new_payer_name,new_admitted_on,new_discharged_on,new_procedure_ids,new_pic_override,new_ucc_referred,new_ucc_affiliate_id,new_pic_user_id,new_touchpoint_id,keep_touchpoint)
$$;
revoke all on function public.hospitalops_patient_visit_update_touchpoint(uuid,bigint,integer,text,text,date,date,uuid[],text,boolean,uuid,uuid,uuid,boolean) from public,anon;
grant execute on function public.hospitalops_patient_visit_update_touchpoint(uuid,bigint,integer,text,text,date,date,uuid[],text,boolean,uuid,uuid,uuid,boolean) to authenticated;

create function public.hospitalops_touchpoint_references(w uuid, action text, ref uuid default null,
 ref_kind text default null, ref_name text default null, ref_spend numeric default null, pic uuid default null)
returns jsonb language plpgsql security definer set search_path to '' as $$
declare manager boolean; saved uuid; slug text;
begin
 select m.role='owner' into manager from public.hospitalops_workspace_members m where m.workspace_id=w and m.user_id=auth.uid();
 if not found then raise insufficient_privilege; end if;
 if action='list' then
  return jsonb_build_object('items',coalesce((select jsonb_agg(
   runtut_private.visit_touchpoint(w,t.id) || case when manager then jsonb_build_object('spend',t.spend,'pic_user_id',t.pic_user_id) else '{}'::jsonb end
   order by t.kind,t.name,t.id) from runtut_private.touchpoint_references t where t.workspace_id=w),'[]'::jsonb),
   'staff',case when manager then coalesce((select jsonb_agg(jsonb_build_object('id',m.user_id,'name',m.display_name) order by m.display_name,m.user_id)
    from public.hospitalops_workspace_members m where m.workspace_id=w and m.role<>'owner' and m.display_name is not null),'[]'::jsonb) else '[]'::jsonb end);
 end if;
 if action is distinct from 'save' or not manager then raise insufficient_privilege; end if;
 if ref_kind is null or ref_kind not in ('campaign','event') or coalesce(length(btrim(ref_name)),0) not between 1 and 160
  or ref_spend is null or ref_spend<0 or ref_spend>=100000000000000 or ref_spend<>round(ref_spend,2)
  or not exists(select 1 from public.hospitalops_workspace_members m where m.workspace_id=w and m.user_id=pic and m.role<>'owner' and m.display_name is not null)
 then raise invalid_parameter_value; end if;
 if ref is null then
  slug := btrim(left(regexp_replace(upper(btrim(ref_name)), '[^A-Z0-9]+', '-', 'g'),36),'-');
  insert into runtut_private.touchpoint_references(workspace_id,kind,name,code,spend,pic_user_id)
  values(w,ref_kind,btrim(ref_name),(case ref_kind when 'campaign' then 'CMP-' else 'EVT-' end)||
    coalesce(nullif(slug,''),'REF')||'-'||nextval('runtut_private.touchpoint_code_seq'),ref_spend,pic) returning id into saved;
 else
  update runtut_private.touchpoint_references t set name=btrim(ref_name),spend=ref_spend,pic_user_id=pic
  where t.workspace_id=w and t.id=ref and t.kind=ref_kind returning id into saved;
  if not found then raise sqlstate 'PT404'; end if;
 end if;
 return to_jsonb(saved);
end;
$$;
revoke all on function public.hospitalops_touchpoint_references(uuid,text,uuid,text,text,numeric,uuid) from public,anon;
grant execute on function public.hospitalops_touchpoint_references(uuid,text,uuid,text,text,numeric,uuid) to authenticated;
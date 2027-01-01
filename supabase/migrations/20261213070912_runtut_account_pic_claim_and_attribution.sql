-- Nama contoh di workspace demo diganti menjadi 'PIC Demo' karena repo ini publik. Selain itu, isinya sama dengan riwayat database live.
alter table public.hospitalops_workspace_members add column display_name text;
update public.hospitalops_workspace_members m set display_name=case u.email when 'demo-runtut@example.invalid' then 'PIC Demo' else 'Manager Demo' end
 from auth.users u, public.hospitalops_workspaces w where u.id=m.user_id and w.id=m.workspace_id
 and w.name='Runtut Demo Sintetis' and u.email in ('demo-runtut@example.invalid','manager-runtut@example.invalid');
alter table public.hospitalops_patient_visits add column pic_user_id uuid,
 add constraint visit_pic_member foreign key(workspace_id,pic_user_id) references public.hospitalops_workspace_members(workspace_id,user_id) on delete set null (pic_user_id);
alter table public.hospitalops_payer_type_pic_references add column pic_user_id uuid,
 add constraint payer_pic_member foreign key(workspace_id,pic_user_id) references public.hospitalops_workspace_members(workspace_id,user_id) on delete set null (pic_user_id);
alter table public.hospitalops_ucc_affiliates add column pic_user_id uuid,
 add constraint affiliate_pic_member foreign key(workspace_id,pic_user_id) references public.hospitalops_workspace_members(workspace_id,user_id) on delete set null (pic_user_id);
update public.hospitalops_payer_type_pic_references p set pic_user_id=m.user_id from public.hospitalops_workspace_members m
 where p.workspace_id=m.workspace_id and m.display_name='PIC Demo' and lower(btrim(p.pic_name))='pic demo';
update public.hospitalops_ucc_affiliates p set pic_user_id=m.user_id from public.hospitalops_workspace_members m
 where p.workspace_id=m.workspace_id and m.display_name='PIC Demo' and lower(btrim(p.pic_name))='pic demo';
update public.hospitalops_patient_visits p set pic_user_id=m.user_id from public.hospitalops_workspace_members m
 where p.workspace_id=m.workspace_id and m.display_name='PIC Demo' and lower(btrim(p.pic_override))='pic demo';

create table public.hospitalops_pic_claims (
 id uuid primary key default gen_random_uuid(), workspace_id uuid not null, visit_id bigint not null,
 requester_id uuid not null, status text not null default 'pending' check(status in ('pending','approved','rejected')),
 requested_at timestamptz not null default now(), reviewed_at timestamptz, reviewer_id uuid
);
create unique index hospitalops_pic_one_pending_claim on public.hospitalops_pic_claims(workspace_id,visit_id,requester_id) where status='pending';
create index hospitalops_pic_claim_queue on public.hospitalops_pic_claims(workspace_id,status,requested_at);
alter table public.hospitalops_pic_claims enable row level security;
revoke all on public.hospitalops_pic_claims from public,anon,authenticated;

create function runtut_private.visit_pic(w uuid,payer text,affiliate uuid,manual uuid,legacy text)
returns jsonb language sql stable security invoker set search_path='' as $$
 with candidates as (
   select manual id,legacy label, 'kunjungan' source, 0 priority
    where manual is not null or nullif(btrim(legacy),'') is not null
   union all
   select a.pic_user_id,a.pic_name,'teman_ucc',1 from public.hospitalops_ucc_affiliates a
    where a.workspace_id=w and a.id=affiliate and (a.pic_user_id is not null or a.pic_name is not null)
   union all
   select t.pic_user_id,t.pic_name,'tipe_penjamin',2 from public.hospitalops_payer_references p
    join public.hospitalops_payer_type_pic_references t on t.workspace_id=p.workspace_id
     and t.name_key=runtut_private.payer_reference_key(p.payer_type)
    where p.workspace_id=w and p.payer_key=runtut_private.payer_reference_key(payer)
       and (t.pic_user_id is not null or t.pic_name is not null)
 )
 select jsonb_build_object('user_id',c.id,'name',coalesce(m.display_name,c.label),'source',c.source)
 from candidates c left join public.hospitalops_workspace_members m on m.workspace_id=w and m.user_id=c.id
 order by c.priority limit 1;
$$;
revoke all on function runtut_private.visit_pic(uuid,text,uuid,uuid,text) from public,anon,authenticated;
create function runtut_private.hospitalops_pic_claim_request(target_workspace uuid,target_visit_id bigint) returns uuid language plpgsql volatile security definer set search_path='' as $$
declare actor uuid:=auth.uid(); v public.hospitalops_patient_visits; claim_id uuid;
begin
 if actor is null or not exists(select 1 from public.hospitalops_workspace_members m where m.workspace_id=target_workspace and m.user_id=actor and m.role='member')
 then raise insufficient_privilege using message='Staff account required'; end if;
 select * into v from public.hospitalops_patient_visits where workspace_id=target_workspace and id=target_visit_id for update;
 if not found then raise sqlstate 'PT404' using message='Visit not found'; end if;
 if (runtut_private.visit_pic(target_workspace,v.payer_name,v.ucc_affiliate_id,v.pic_user_id,v.pic_override)->>'user_id')=actor::text then
  raise invalid_parameter_value using message='Already the visit PIC'; end if;
 insert into public.hospitalops_pic_claims(workspace_id,visit_id,requester_id)
 values(target_workspace,target_visit_id,actor)
 on conflict(workspace_id,visit_id,requester_id) where status='pending' do nothing returning id into claim_id;
 return coalesce(claim_id,(select id from public.hospitalops_pic_claims c where c.workspace_id=target_workspace
 and c.visit_id=target_visit_id and c.requester_id=actor and c.status='pending'));
end;$$;
revoke all on function runtut_private.hospitalops_pic_claim_request(uuid,bigint) from public,anon,authenticated;
grant execute on function runtut_private.hospitalops_pic_claim_request(uuid,bigint) to authenticated;
create function public.hospitalops_pic_claim_request(target_workspace uuid,target_visit_id bigint) returns uuid language sql volatile security invoker set search_path='' as $$ select runtut_private.hospitalops_pic_claim_request(target_workspace,target_visit_id); $$;
revoke all on function public.hospitalops_pic_claim_request(uuid,bigint) from public,anon,authenticated;
grant execute on function public.hospitalops_pic_claim_request(uuid,bigint) to authenticated;
create function runtut_private.hospitalops_pic_claim_review(target_workspace uuid,target_claim uuid,approve boolean) returns text language plpgsql volatile security definer set search_path='' as $$
declare actor uuid:=auth.uid(); v public.hospitalops_patient_visits; c public.hospitalops_pic_claims; choice text;
begin
 if actor is null or not exists(select 1 from public.hospitalops_workspace_members m where m.workspace_id=target_workspace and m.user_id=actor and m.role='owner')
 then raise insufficient_privilege using message='Manager access required'; end if;
 if approve is null then raise invalid_parameter_value using message='Decision required'; end if;
 select * into c from public.hospitalops_pic_claims where workspace_id=target_workspace and id=target_claim;
 if not found then raise sqlstate 'PT404' using message='Claim not found'; end if;
 select * into v from public.hospitalops_patient_visits where workspace_id=target_workspace and id=c.visit_id for update;
 if not found then raise sqlstate 'PT404' using message='Visit not found'; end if;
 select * into c from public.hospitalops_pic_claims where workspace_id=target_workspace and id=target_claim for update;
 if c.status<>'pending' then raise sqlstate 'PT409' using message='Claim already reviewed'; end if;
 choice:=case when approve then 'approved' else 'rejected' end;
 if approve then
   if not exists(select 1 from public.hospitalops_workspace_members m where m.workspace_id=target_workspace and m.user_id=c.requester_id and m.role='member')
   then raise invalid_parameter_value using message='Claimant is no longer a staff member'; end if;
   update public.hospitalops_patient_visits set pic_user_id=c.requester_id,pic_override=null,revision=revision+1
    where workspace_id=target_workspace and id=c.visit_id;
   insert into runtut_private.patient_edit_log(workspace_id,visit_id,actor_id,previous_fields,updated_fields)
    values(target_workspace,c.visit_id,actor,jsonb_build_object('pic_user_id',v.pic_user_id,'pic_override',v.pic_override),
           jsonb_build_object('pic_user_id',c.requester_id,'pic_override',null,'claim_id',c.id));
   update public.hospitalops_pic_claims set status='rejected',reviewed_at=now(),reviewer_id=actor
    where workspace_id=target_workspace and visit_id=c.visit_id and id<>c.id and status='pending';
 end if;
 update public.hospitalops_pic_claims set status=choice,reviewed_at=now(),reviewer_id=actor where id=c.id;
 return choice;
end;$$;
revoke all on function runtut_private.hospitalops_pic_claim_review(uuid,uuid,boolean) from public,anon,authenticated;
grant execute on function runtut_private.hospitalops_pic_claim_review(uuid,uuid,boolean) to authenticated;
create function public.hospitalops_pic_claim_review(target_workspace uuid,target_claim uuid,approve boolean) returns text language sql volatile security invoker set search_path='' as $$ select runtut_private.hospitalops_pic_claim_review(target_workspace,target_claim,approve); $$;
revoke all on function public.hospitalops_pic_claim_review(uuid,uuid,boolean) from public,anon,authenticated;
grant execute on function public.hospitalops_pic_claim_review(uuid,uuid,boolean) to authenticated;
create function runtut_private.hospitalops_pic_claim_inbox(target_workspace uuid) returns jsonb language plpgsql volatile security definer set search_path='' as $$
begin
 if not exists(select 1 from public.hospitalops_workspace_members m where m.workspace_id=target_workspace and m.user_id=auth.uid() and m.role='owner')
 then raise insufficient_privilege using message='Manager access required'; end if;
 return coalesce((select jsonb_agg(to_jsonb(q)) from (
 select c.id,v.registration,coalesce(m.display_name,'Staf') requester_name,c.requested_at
 from public.hospitalops_pic_claims c
 join public.hospitalops_patient_visits v on v.workspace_id=c.workspace_id and v.id=c.visit_id
 left join public.hospitalops_workspace_members m on m.workspace_id=c.workspace_id and m.user_id=c.requester_id
 where c.workspace_id=target_workspace and c.status='pending' order by c.requested_at,c.id limit 100
 ) q),'[]'::jsonb);
end;$$;
revoke all on function runtut_private.hospitalops_pic_claim_inbox(uuid) from public,anon,authenticated;
grant execute on function runtut_private.hospitalops_pic_claim_inbox(uuid) to authenticated;
create function public.hospitalops_pic_claim_inbox(target_workspace uuid) returns jsonb language sql volatile security invoker set search_path='' as $$ select runtut_private.hospitalops_pic_claim_inbox(target_workspace); $$;
revoke all on function public.hospitalops_pic_claim_inbox(uuid) from public,anon,authenticated;
grant execute on function public.hospitalops_pic_claim_inbox(uuid) to authenticated;
create function runtut_private.hospitalops_pic_members(target_workspace uuid) returns jsonb language plpgsql volatile security definer set search_path='' as $$
begin
 if not exists(select 1 from public.hospitalops_workspace_members m where m.workspace_id=target_workspace and m.user_id=auth.uid() and m.role='owner')
 then raise insufficient_privilege using message='Manager access required'; end if;
 return coalesce((select jsonb_agg(jsonb_build_object('id',m.user_id,'name',m.display_name) order by m.display_name,m.user_id)
 from public.hospitalops_workspace_members m where m.workspace_id=target_workspace and m.display_name is not null),'[]'::jsonb);
end;$$;
revoke all on function runtut_private.hospitalops_pic_members(uuid) from public,anon,authenticated;
grant execute on function runtut_private.hospitalops_pic_members(uuid) to authenticated;
create function public.hospitalops_pic_members(target_workspace uuid) returns jsonb language sql volatile security invoker set search_path='' as $$ select runtut_private.hospitalops_pic_members(target_workspace); $$;
revoke all on function public.hospitalops_pic_members(uuid) from public,anon,authenticated;
grant execute on function public.hospitalops_pic_members(uuid) to authenticated;
create function runtut_private.hospitalops_staff_visit_catalog(target_workspace uuid,target_visit_id bigint) returns jsonb language plpgsql volatile security definer set search_path='' as $$
declare v public.hospitalops_patient_visits;
begin
 select * into v from public.hospitalops_patient_visits where id=target_visit_id and workspace_id=target_workspace;
 if not found or auth.uid() is null or (runtut_private.visit_pic(target_workspace,v.payer_name,v.ucc_affiliate_id,v.pic_user_id,v.pic_override)->>'user_id') is distinct from auth.uid()::text
 then raise insufficient_privilege using message='Current PIC access required'; end if;
 return jsonb_build_object('procedures',coalesce((select jsonb_agg(jsonb_build_object('id',p.id,'procedure_name',p.procedure_name,'care_category',p.care_category) order by p.name_key)
 from public.hospitalops_procedure_references p where p.workspace_id=target_workspace),'[]'::jsonb),
 'affiliates',coalesce((select jsonb_agg(jsonb_build_object('id',a.id,'affiliate_name',a.affiliate_name) order by a.name_key)
 from public.hospitalops_ucc_affiliates a where a.workspace_id=target_workspace),'[]'::jsonb));
end;$$;
revoke all on function runtut_private.hospitalops_staff_visit_catalog(uuid,bigint) from public,anon,authenticated;
grant execute on function runtut_private.hospitalops_staff_visit_catalog(uuid,bigint) to authenticated;
create function public.hospitalops_staff_visit_catalog(target_workspace uuid,target_visit_id bigint) returns jsonb language sql volatile security invoker set search_path='' as $$ select runtut_private.hospitalops_staff_visit_catalog(target_workspace,target_visit_id); $$;
revoke all on function public.hospitalops_staff_visit_catalog(uuid,bigint) from public,anon,authenticated;
grant execute on function public.hospitalops_staff_visit_catalog(uuid,bigint) to authenticated;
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

  select to_jsonb(v) || jsonb_build_object('id', v.id::text, 'payer_type', ref.payer_type, 'ucc_affiliate_name', ucc.affiliate_name, 'pic_assignment', runtut_private.visit_pic(v.workspace_id,v.payer_name,v.ucc_affiliate_id,v.pic_user_id,v.pic_override),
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
CREATE OR REPLACE FUNCTION runtut_private.hospitalops_patient_visit_update_account(target_workspace uuid, target_visit_id bigint, expected_revision integer, new_unit text, new_payer_name text, new_admitted_on date, new_discharged_on date, new_procedure_ids uuid[], new_pic_override text, new_ucc_referred boolean, new_ucc_affiliate_id uuid, new_pic_user_id uuid)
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
  editable_fields text[] := array['unit','payer_name','admitted_on','discharged_on','revision','procedure_ids','pic_override','ucc_referred','ucc_affiliate_id','pic_user_id'];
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
  update public.hospitalops_patient_visits v
  set unit=nullif(btrim(new_unit),''),
      payer_name=nullif(btrim(new_payer_name),''),
      payer_group=case when lower(v.payer_name) is distinct from lower(nullif(btrim(new_payer_name),''))
                        then null else v.payer_group end,
      admitted_on=new_admitted_on, discharged_on=new_discharged_on, procedure_ids=new_procedure_ids, pic_user_id=new_pic_user_id, pic_override=case when new_pic_user_id is null then nullif(btrim(new_pic_override),'') end, ucc_referred=new_ucc_referred, ucc_affiliate_id=new_ucc_affiliate_id, revision=v.revision+1
  where v.workspace_id=target_workspace and v.id=target_visit_id returning v.* into updated_visit;
  insert into runtut_private.patient_edit_log (workspace_id,visit_id,actor_id,previous_fields,updated_fields)
  select target_workspace,target_visit_id,actor,
    (select jsonb_object_agg(key,value) from jsonb_each(to_jsonb(prior_visit)) where key=any(editable_fields || array['payer_group'])),
    (select jsonb_object_agg(key,value) from jsonb_each(to_jsonb(updated_visit)) where key=any(editable_fields || array['payer_group']));
  return to_jsonb(updated_visit) || jsonb_build_object('id',updated_visit.id::text, 'procedures', runtut_private.visit_procedures(target_workspace,updated_visit.procedure_ids), 'ucc_affiliate_name',(select a.affiliate_name from public.hospitalops_ucc_affiliates a where a.workspace_id=target_workspace and a.id=updated_visit.ucc_affiliate_id), 'pic_assignment',runtut_private.visit_pic(target_workspace,updated_visit.payer_name,updated_visit.ucc_affiliate_id,updated_visit.pic_user_id,updated_visit.pic_override),
    'can_edit_attribution',(runtut_private.visit_pic(target_workspace,updated_visit.payer_name,updated_visit.ucc_affiliate_id,updated_visit.pic_user_id,updated_visit.pic_override)->>'user_id')=actor::text,
    'my_pic_claim',(select c.status from public.hospitalops_pic_claims c where c.visit_id=target_visit_id and c.workspace_id=target_workspace and c.requester_id=actor order by c.requested_at desc,c.id desc limit 1), 'pic_utama',runtut_private.visit_default_pic(target_workspace,updated_visit.payer_name), 'sample_referral_match',runtut_private.referral_sample_match(target_workspace,updated_visit.payer_name,updated_visit.revenue), 'payer_type',
    (select ref.payer_type from public.hospitalops_payer_references ref where ref.workspace_id=target_workspace
      and ref.payer_key=runtut_private.payer_reference_key(updated_visit.payer_name)));
end;
$function$;
revoke all on function runtut_private.hospitalops_patient_visit_update_account(uuid,bigint,integer,text,text,date,date,uuid[],text,boolean,uuid,uuid) from public,anon,authenticated;
grant execute on function runtut_private.hospitalops_patient_visit_update_account(uuid,bigint,integer,text,text,date,date,uuid[],text,boolean,uuid,uuid) to authenticated;
create function public.hospitalops_patient_visit_update_account(target_workspace uuid,target_visit_id bigint,expected_revision integer,new_unit text,new_payer_name text,new_admitted_on date,new_discharged_on date,new_procedure_ids uuid[],new_pic_override text,new_ucc_referred boolean,new_ucc_affiliate_id uuid,new_pic_user_id uuid) returns jsonb language sql volatile security invoker set search_path='' as $$
select runtut_private.hospitalops_patient_visit_update_account(target_workspace,target_visit_id,expected_revision,new_unit,new_payer_name,new_admitted_on,new_discharged_on,new_procedure_ids,new_pic_override,new_ucc_referred,new_ucc_affiliate_id,new_pic_user_id);
$$;
revoke all on function public.hospitalops_patient_visit_update_account(uuid,bigint,integer,text,text,date,date,uuid[],text,boolean,uuid,uuid) from public,anon,authenticated;
grant execute on function public.hospitalops_patient_visit_update_account(uuid,bigint,integer,text,text,date,date,uuid[],text,boolean,uuid,uuid) to authenticated;
notify pgrst,'reload schema';
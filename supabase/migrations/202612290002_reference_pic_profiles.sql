alter table public.hospitalops_payer_type_pic_references add column pic_profile_id uuid,
  add foreign key (workspace_id,pic_profile_id) references runtut_private.team_pic_profiles(workspace_id,id);
alter table public.hospitalops_ucc_affiliates add column pic_profile_id uuid,
  add foreign key (workspace_id,pic_profile_id) references runtut_private.team_pic_profiles(workspace_id,id);
alter table runtut_private.touchpoint_references alter column pic_user_id drop not null, add column pic_profile_id uuid,
  add foreign key (workspace_id,pic_profile_id) references runtut_private.team_pic_profiles(workspace_id,id),
  add check (pic_user_id is not null or pic_profile_id is not null);
alter table public.hospitalops_patient_visits add column pic_profile_id uuid,
  add foreign key (workspace_id,pic_profile_id) references runtut_private.team_pic_profiles(workspace_id,id);
create index hospitalops_visits_pic_profile on public.hospitalops_patient_visits(workspace_id,pic_profile_id)
  where pic_profile_id is not null;

-- The reference RPCs accept a workspace account ID or a team profile ID.
create function runtut_private.resolve_reference_pic(w uuid, choice uuid)
returns table(profile_id uuid,user_id uuid,display_name text)
language plpgsql set search_path='' as $$
begin
  if choice is null then return query select null::uuid,null::uuid,null::text; return; end if;
  return query select p.id,p.user_id,p.display_name from runtut_private.team_pic_profiles p
    where p.workspace_id=w and (p.id=choice or p.user_id=choice)
    order by (p.id=choice) desc limit 1 for share;
  if found then return; end if;
  return query select null::uuid,m.user_id,m.display_name from public.hospitalops_workspace_members m
    where m.workspace_id=w and m.user_id=choice and m.display_name is not null;
  if not found then raise invalid_parameter_value using message='Pilih profil atau akun PIC di workspace ini.'; end if;
end;
$$;
revoke all on function runtut_private.resolve_reference_pic(uuid,uuid) from public, anon, authenticated;

create function runtut_private.reference_pic_profiles(w uuid, staff_only boolean) returns jsonb
language sql stable set search_path='' as $$
  select coalesce(jsonb_agg(jsonb_build_object('id',p.id,'name',p.display_name,'user_id',p.user_id)
    order by p.display_name,p.id),'[]'::jsonb)
  from runtut_private.team_pic_profiles p left join public.hospitalops_workspace_members m
    on m.workspace_id=p.workspace_id and m.user_id=p.user_id
  where p.workspace_id=w and (not staff_only or m.role is distinct from 'owner');
$$;
revoke all on function runtut_private.reference_pic_profiles(uuid,boolean) from public, anon, authenticated;

create function public.runtut_reference_pic_profiles(w uuid) returns jsonb
language plpgsql stable security definer set search_path='' as $$
begin
  if not exists(select 1 from public.hospitalops_workspace_members m
    where m.workspace_id=w and m.user_id=auth.uid() and m.role='owner')
    or not (runtut_private.rbac_allowed(w,'references') or runtut_private.rbac_allowed(w,'visits')) then
    raise insufficient_privilege;
  end if;
  return runtut_private.reference_pic_profiles(w,false);
end;
$$;
revoke all on function public.runtut_reference_pic_profiles(uuid) from public, anon;
grant execute on function public.runtut_reference_pic_profiles(uuid) to authenticated;

CREATE OR REPLACE FUNCTION runtut_private.hospitalops_save_payer_pic_account(w uuid, payer_key text, payer_name text, payer_type text, change_pic boolean, pic_account uuid)
 RETURNS text
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare assigned_name text; result text; resolved record;
begin
  perform runtut_private.rbac_require(w,'references');
 if not exists(select 1 from public.hospitalops_workspace_members m where m.workspace_id=w and m.user_id=auth.uid() and m.role='owner')
 then raise insufficient_privilege using message='Manager access required'; end if;
 if change_pic and pic_account is not null then
   select * into resolved from runtut_private.resolve_reference_pic(w,pic_account);
   assigned_name:=left(resolved.display_name,120);
 end if;
 result:=public.hospitalops_save_payer_reference(w,payer_key,payer_name,payer_type,change_pic,assigned_name);
 if change_pic then
  if pic_account is null then select * into resolved from runtut_private.resolve_reference_pic(w,null); end if;
  update public.hospitalops_payer_type_pic_references p set pic_user_id=resolved.user_id,pic_profile_id=resolved.profile_id
  where p.workspace_id=w and p.name_key=runtut_private.payer_reference_key($4);
 end if;
 return result;
end;
$function$;

CREATE OR REPLACE FUNCTION runtut_private.hospitalops_save_ucc_pic_account(w uuid, affiliate uuid, affiliate_name text, change_pic boolean, pic_account uuid)
 RETURNS uuid
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare assigned_name text; result uuid; resolved record;
begin
  perform runtut_private.rbac_require(w,'references');
 if not exists(select 1 from public.hospitalops_workspace_members m where m.workspace_id=w and m.user_id=auth.uid() and m.role='owner')
 then raise insufficient_privilege using message='Manager access required'; end if;
 if change_pic then
   select * into resolved from runtut_private.resolve_reference_pic(w,pic_account);
   assigned_name:=left(resolved.display_name,120);
 elsif not change_pic and affiliate is not null then
   select a.pic_name into assigned_name from public.hospitalops_ucc_affiliates a where a.workspace_id=w and a.id=affiliate for update;
 end if;
 result:=runtut_private.hospitalops_save_ucc_affiliate(w,affiliate,affiliate_name,assigned_name);
 if change_pic then update public.hospitalops_ucc_affiliates a set pic_user_id=resolved.user_id,pic_profile_id=resolved.profile_id where a.workspace_id=w and a.id=result; end if;
 return result;
end;
$function$;

CREATE OR REPLACE FUNCTION public.hospitalops_touchpoint_references(w uuid, action text, ref uuid DEFAULT NULL::uuid, ref_kind text DEFAULT NULL::text, ref_name text DEFAULT NULL::text, ref_spend numeric DEFAULT NULL::numeric, pic uuid DEFAULT NULL::uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare manager boolean; saved uuid; slug text; resolved record;
begin
  if action <> 'list' then
  perform runtut_private.rbac_require(w,'references');
  end if;
 select m.role='owner' into manager from public.hospitalops_workspace_members m where m.workspace_id=w and m.user_id=auth.uid();
 if not found then raise insufficient_privilege; end if;
 if action='list' then
  return jsonb_build_object('items',coalesce((select jsonb_agg(
   runtut_private.visit_touchpoint(w,t.id) || case when manager then jsonb_build_object('spend',t.spend,'pic_user_id',t.pic_user_id,'pic_profile_id',t.pic_profile_id) else '{}'::jsonb end
   order by t.kind,t.name,t.id) from runtut_private.touchpoint_references t where t.workspace_id=w),'[]'::jsonb),
   'staff',case when manager then coalesce((select jsonb_agg(jsonb_build_object('id',m.user_id,'name',m.display_name) order by m.display_name,m.user_id)
    from public.hospitalops_workspace_members m where m.workspace_id=w and m.role<>'owner' and m.display_name is not null),'[]'::jsonb) else '[]'::jsonb end,
   'profiles',case when manager then runtut_private.reference_pic_profiles(w,true) else '[]'::jsonb end);
 end if;
 if action is distinct from 'save' or not manager then raise insufficient_privilege; end if;
 select * into resolved from runtut_private.resolve_reference_pic(w,pic);
 if ref_kind is null or ref_kind not in ('campaign','event') or coalesce(length(btrim(ref_name)),0) not between 1 and 160
  or ref_spend is null or ref_spend<0 or ref_spend>=100000000000000 or ref_spend<>round(ref_spend,2)
  or pic is null or exists(select 1 from public.hospitalops_workspace_members m
    where m.workspace_id=w and m.user_id=resolved.user_id and m.role='owner')
 then raise invalid_parameter_value; end if;
 if ref is null then
  slug := btrim(left(regexp_replace(upper(btrim(ref_name)), '[^A-Z0-9]+', '-', 'g'),36),'-');
  insert into runtut_private.touchpoint_references(workspace_id,kind,name,code,spend,pic_user_id,pic_profile_id)
  values(w,ref_kind,btrim(ref_name),(case ref_kind when 'campaign' then 'CMP-' else 'EVT-' end)||
    coalesce(nullif(slug,''),'REF')||'-'||nextval('runtut_private.touchpoint_code_seq'),ref_spend,resolved.user_id,resolved.profile_id) returning id into saved;
 else
  update runtut_private.touchpoint_references t set name=btrim(ref_name),spend=ref_spend,pic_user_id=resolved.user_id,pic_profile_id=resolved.profile_id
  where t.workspace_id=w and t.id=ref and t.kind=ref_kind returning id into saved;
  if not found then raise sqlstate 'PT404'; end if;
 end if;
 return to_jsonb(saved);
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
  new_profile_id uuid;
  resolved record;
  prior_visit public.hospitalops_patient_visits;
  updated_visit public.hospitalops_patient_visits;
  editable_fields text[] := array['unit','payer_name','admitted_on','discharged_on','revision','procedure_ids','pic_override','ucc_referred','ucc_affiliate_id','pic_user_id','pic_profile_id','touchpoint_id'];
begin
  perform runtut_private.rbac_require(target_workspace,'visits');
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
    new_profile_id:=prior_visit.pic_profile_id;
  elsif new_pic_user_id is not null then
    select * into resolved from runtut_private.resolve_reference_pic(target_workspace,new_pic_user_id);
    new_pic_user_id:=resolved.user_id;
    new_profile_id:=resolved.profile_id;
    if new_profile_id is not null then new_pic_override:=left(resolved.display_name,120); end if;
  end if;
  if keep_touchpoint then new_touchpoint_id:=prior_visit.touchpoint_id; end if;
  update public.hospitalops_patient_visits v
  set unit=nullif(btrim(new_unit),''),
      payer_name=nullif(btrim(new_payer_name),''),
      payer_group=case when lower(v.payer_name) is distinct from lower(nullif(btrim(new_payer_name),''))
                        then null else v.payer_group end,
      admitted_on=new_admitted_on, discharged_on=new_discharged_on, procedure_ids=new_procedure_ids, pic_user_id=new_pic_user_id, pic_profile_id=new_profile_id, pic_override=case when new_pic_user_id is null then nullif(btrim(new_pic_override),'') end, ucc_referred=new_ucc_referred, ucc_affiliate_id=new_ucc_affiliate_id, touchpoint_id=new_touchpoint_id, revision=v.revision+1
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

CREATE OR REPLACE FUNCTION runtut_private.hospitalops_pic_claim_review(target_workspace uuid, target_claim uuid, approve boolean)
 RETURNS text
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare actor uuid:=auth.uid(); v public.hospitalops_patient_visits; c public.hospitalops_pic_claims; choice text; new_profile_id uuid;
begin
  perform runtut_private.rbac_require(target_workspace,'approvals');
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
   select p.id into new_profile_id from runtut_private.team_pic_profiles p
    where p.workspace_id=target_workspace and p.user_id=c.requester_id;
   update public.hospitalops_patient_visits set pic_user_id=c.requester_id,pic_profile_id=new_profile_id,pic_override=null,revision=revision+1
    where workspace_id=target_workspace and id=c.visit_id;
   insert into runtut_private.patient_edit_log(workspace_id,visit_id,actor_id,previous_fields,updated_fields)
    values(target_workspace,c.visit_id,actor,jsonb_build_object('pic_user_id',v.pic_user_id,'pic_override',v.pic_override,'pic_profile_id',v.pic_profile_id),
           jsonb_build_object('pic_user_id',c.requester_id,'pic_override',null,'pic_profile_id',new_profile_id,'claim_id',c.id));
   update public.hospitalops_pic_claims set status='rejected',reviewed_at=now(),reviewer_id=actor
    where workspace_id=target_workspace and visit_id=c.visit_id and id<>c.id and status='pending';
 end if;
 update public.hospitalops_pic_claims set status=choice,reviewed_at=now(),reviewer_id=actor where id=c.id;
 return choice;
end;$function$;

CREATE OR REPLACE FUNCTION public.hospitalops_save_payer_reference(target_workspace uuid, current_payer_key text, new_payer_name text, new_payer_type text, change_pic boolean, new_pic_name text)
 RETURNS text
 LANGUAGE plpgsql
 SET search_path TO ''
AS $function$
declare result text; chosen_type text := btrim(new_payer_type);
begin
  perform runtut_private.rbac_require(target_workspace,'references');
 if (select auth.uid()) is null or not exists (
   select 1 from public.hospitalops_workspace_members m
   where m.workspace_id=target_workspace and m.user_id=(select auth.uid()) and m.role='owner'
 ) then raise insufficient_privilege using message='Workspace manager access required'; end if;
 if coalesce(length(chosen_type),0) not between 1 and 120 or change_pic is null
    or (change_pic and length(btrim(new_pic_name))>120) then
   raise invalid_parameter_value using message='Invalid payer reference';
 end if;
 if current_payer_key is null then
   insert into public.hospitalops_payer_references(workspace_id,payer_name,payer_type)
   values(target_workspace,btrim(new_payer_name),chosen_type) returning payer_key into result;
 else
   update public.hospitalops_payer_references
   set payer_type=chosen_type
   where workspace_id=target_workspace and payer_key=current_payer_key returning payer_key into result;
   if not found then raise sqlstate 'PT404' using message='Payer reference not found'; end if;
 end if;
 if change_pic then
   insert into public.hospitalops_payer_type_pic_references(workspace_id,payer_type,pic_name)
   values(target_workspace,chosen_type,nullif(btrim(new_pic_name),''))
   on conflict(workspace_id,name_key) do update set pic_name=excluded.pic_name,pic_profile_id=null;
 end if;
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
  perform runtut_private.rbac_require(target_workspace,'visits');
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
      admitted_on=new_admitted_on, discharged_on=new_discharged_on, procedure_ids=new_procedure_ids, pic_profile_id=case when nullif(btrim(new_pic_override),'') is not distinct from v.pic_override then v.pic_profile_id end, pic_override=nullif(btrim(new_pic_override),''), revision=v.revision+1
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

CREATE OR REPLACE FUNCTION runtut_private.hospitalops_patient_visit_update_with_ucc(target_workspace uuid, target_visit_id bigint, expected_revision integer, new_unit text, new_payer_name text, new_admitted_on date, new_discharged_on date, new_procedure_ids uuid[], new_pic_override text, new_ucc_referred boolean, new_ucc_affiliate_id uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  actor uuid := auth.uid();
  prior_visit public.hospitalops_patient_visits;
  updated_visit public.hospitalops_patient_visits;
  editable_fields text[] := array['unit','payer_name','admitted_on','discharged_on','revision','procedure_ids','pic_override','ucc_referred','ucc_affiliate_id'];
begin
  perform runtut_private.rbac_require(target_workspace,'visits');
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
  update public.hospitalops_patient_visits v
  set unit=nullif(btrim(new_unit),''),
      payer_name=nullif(btrim(new_payer_name),''),
      payer_group=case when lower(v.payer_name) is distinct from lower(nullif(btrim(new_payer_name),''))
                        then null else v.payer_group end,
      admitted_on=new_admitted_on, discharged_on=new_discharged_on, procedure_ids=new_procedure_ids, pic_profile_id=case when nullif(btrim(new_pic_override),'') is not distinct from v.pic_override then v.pic_profile_id end, pic_override=nullif(btrim(new_pic_override),''), ucc_referred=new_ucc_referred, ucc_affiliate_id=new_ucc_affiliate_id, revision=v.revision+1
  where v.workspace_id=target_workspace and v.id=target_visit_id returning v.* into updated_visit;
  insert into runtut_private.patient_edit_log (workspace_id,visit_id,actor_id,previous_fields,updated_fields)
  select target_workspace,target_visit_id,actor,
    (select jsonb_object_agg(key,value) from jsonb_each(to_jsonb(prior_visit)) where key=any(editable_fields || array['payer_group'])),
    (select jsonb_object_agg(key,value) from jsonb_each(to_jsonb(updated_visit)) where key=any(editable_fields || array['payer_group']));
  return to_jsonb(updated_visit) || jsonb_build_object('id',updated_visit.id::text, 'procedures', runtut_private.visit_procedures(target_workspace,updated_visit.procedure_ids), 'ucc_affiliate_name',(select a.affiliate_name from public.hospitalops_ucc_affiliates a where a.workspace_id=target_workspace and a.id=updated_visit.ucc_affiliate_id), 'pic_utama',runtut_private.visit_default_pic(target_workspace,updated_visit.payer_name), 'sample_referral_match',runtut_private.referral_sample_match(target_workspace,updated_visit.payer_name,updated_visit.revenue), 'payer_type',
    (select ref.payer_type from public.hospitalops_payer_references ref where ref.workspace_id=target_workspace
      and ref.payer_key=runtut_private.payer_reference_key(updated_visit.payer_name)));
end;
$function$;

create or replace function runtut_private.link_team_pic_profile(w uuid, profile uuid, account uuid) returns void
language plpgsql security definer set search_path='' as $$
begin
  update runtut_private.team_pic_profiles set user_id=account
  where workspace_id=w and id=profile and user_id is null;
  if not found then raise sqlstate 'PT409' using message='Profil sudah terhubung.'; end if;
  update public.runtut_plan_targets set pic_id=account where workspace_id=w and pic_profile_id=profile;
  update public.hospitalops_payer_type_pic_references set pic_user_id=account where workspace_id=w and pic_profile_id=profile;
  update public.hospitalops_ucc_affiliates set pic_user_id=account where workspace_id=w and pic_profile_id=profile;
  update runtut_private.touchpoint_references set pic_user_id=account where workspace_id=w and pic_profile_id=profile;

  with previous as materialized (
    select v.id,v.pic_user_id,v.pic_override,v.pic_profile_id from public.hospitalops_patient_visits v
    where v.workspace_id=w and v.pic_profile_id=profile for update
  ), changed as (
    update public.hospitalops_patient_visits v set pic_user_id=account,pic_override=null,revision=v.revision+1
    from previous p where v.workspace_id=w and v.id=p.id
    returning v.id,v.pic_user_id,v.pic_profile_id,p.pic_user_id as old_user,p.pic_override as old_override
  )
  insert into runtut_private.patient_edit_log(workspace_id,visit_id,actor_id,previous_fields,updated_fields)
    select w,id,coalesce(auth.uid(),account),
      jsonb_build_object('pic_user_id',old_user,'pic_override',old_override,'pic_profile_id',pic_profile_id),
      jsonb_build_object('pic_user_id',pic_user_id,'pic_override',null,'pic_profile_id',pic_profile_id)
    from changed;
end;
$$;


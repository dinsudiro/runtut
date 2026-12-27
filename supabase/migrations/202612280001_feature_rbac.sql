create table public.runtut_account_roles (
  workspace_id uuid not null,
  user_id uuid not null,
  account_role text not null check (account_role in ('director','manager','coordinator','staff')),
  primary key (workspace_id,user_id),
  foreign key (workspace_id,user_id) references public.hospitalops_workspace_members(workspace_id,user_id) on delete cascade
);

create table public.runtut_feature_rules (
  workspace_id uuid not null references public.hospitalops_workspaces(id) on delete cascade,
  account_role text not null check (account_role in ('director','manager','coordinator','staff')),
  feature text not null check (feature in ('plan','visits','import','approvals','crm','references')),
  allowed boolean not null,
  primary key (workspace_id,account_role,feature)
);

alter table public.runtut_account_roles enable row level security;
alter table public.runtut_feature_rules enable row level security;
revoke all on public.runtut_account_roles, public.runtut_feature_rules from public, anon, authenticated;
grant select, insert, update on public.runtut_account_roles, public.runtut_feature_rules to authenticated;

create policy account_roles_owner on public.runtut_account_roles for all to authenticated
using (exists(select 1 from public.hospitalops_workspace_members m where m.workspace_id=runtut_account_roles.workspace_id and m.user_id=(select auth.uid()) and m.role='owner'))
with check (exists(select 1 from public.hospitalops_workspace_members m where m.workspace_id=runtut_account_roles.workspace_id and m.user_id=(select auth.uid()) and m.role='owner'));
create policy feature_rules_owner on public.runtut_feature_rules for all to authenticated
using (exists(select 1 from public.hospitalops_workspace_members m where m.workspace_id=runtut_feature_rules.workspace_id and m.user_id=(select auth.uid()) and m.role='owner'))
with check (exists(select 1 from public.hospitalops_workspace_members m where m.workspace_id=runtut_feature_rules.workspace_id and m.user_id=(select auth.uid()) and m.role='owner'));

create function runtut_private.rbac_account(w uuid)
returns table(account_role text, owner boolean)
language sql stable security definer set search_path='' as $$
  select coalesce(g.account_role, case when m.role='owner' then 'manager'
    when exists(select 1 from public.runtut_plan_coordinators c where c.workspace_id=m.workspace_id and c.user_id=m.user_id) then 'coordinator'
    else 'staff' end), m.role='owner'
  from public.hospitalops_workspace_members m
  left join public.runtut_account_roles g on g.workspace_id=m.workspace_id and g.user_id=m.user_id
  where m.workspace_id=w and m.user_id=auth.uid();
$$;
revoke all on function runtut_private.rbac_account(uuid) from public, anon;
grant execute on function runtut_private.rbac_account(uuid) to authenticated;

create function runtut_private.rbac_allowed(w uuid, f text) returns boolean
language sql stable security definer set search_path='' as $$
  select coalesce((
    select case
      when f not in ('plan','visits','import','approvals','crm','references') then false
      when f in ('import','references') and not a.owner then false
      else coalesce(r.allowed, f not in ('import','references') or a.account_role in ('director','manager'))
    end
    from runtut_private.rbac_account(w) a
    left join public.runtut_feature_rules r on r.workspace_id=w and r.account_role=a.account_role and r.feature=f
  ),false);
$$;
revoke all on function runtut_private.rbac_allowed(uuid,text) from public, anon;
grant execute on function runtut_private.rbac_allowed(uuid,text) to authenticated;

create function runtut_private.rbac_require(w uuid, f text) returns void
language plpgsql stable security invoker set search_path='' as $$
begin
  if not runtut_private.rbac_allowed(w,f) then
    raise insufficient_privilege using message='Akses fitur dibatasi oleh RBAC Runtut';
  end if;
end;
$$;
revoke all on function runtut_private.rbac_require(uuid,text) from public, anon;
grant execute on function runtut_private.rbac_require(uuid,text) to authenticated;

create function public.runtut_feature_access(w uuid) returns jsonb
language sql stable security invoker set search_path='' as $$
  select jsonb_build_object('role',a.account_role,'admin',a.owner,'features',
    (select jsonb_object_agg(f,runtut_private.rbac_allowed(w,f)) from
      unnest(array['plan','visits','import','approvals','crm','references']) f))
  from runtut_private.rbac_account(w) a;
$$;
revoke all on function public.runtut_feature_access(uuid) from public, anon;
grant execute on function public.runtut_feature_access(uuid) to authenticated;

-- Guard the existing implementation as well as its API wrapper. Preserve its
-- signature, permissions, default parameters, and per-record checks.
do $guard$
declare item record; definition text; opening text; guard text; patched text;
begin
  for item in select p.oid,n.nspname,p.proname, mappings.feature,mappings.arg
    from (values
      ('runtut_private','hospitalops_patient_cursor_page','visits','target_workspace'),
      ('runtut_private','hospitalops_patient_search_page','visits','target_workspace'),
      ('runtut_private','hospitalops_patient_search_page_v2','visits','target_workspace'),
      ('runtut_private','hospitalops_patient_visit_detail','visits','target_workspace'),
      ('runtut_private','hospitalops_patient_visit_update','visits','target_workspace'),
      ('runtut_private','hospitalops_patient_visit_update_v2','visits','target_workspace'),
      ('runtut_private','hospitalops_patient_visit_update_v3','visits','target_workspace'),
      ('runtut_private','hospitalops_patient_visit_update_with_pic','visits','target_workspace'),
      ('runtut_private','hospitalops_patient_visit_update_with_ucc','visits','target_workspace'),
      ('runtut_private','hospitalops_patient_visit_update_touchpoint','visits','target_workspace'),
      ('runtut_private','hospitalops_staff_visit_catalog','visits','target_workspace'),
      ('runtut_private','hospitalops_patient_import','import','target_workspace'),
      ('runtut_private','hospitalops_patient_import_v2','import','target_workspace'),
      ('runtut_private','hospitalops_pic_claim_request','visits','target_workspace'),
      ('runtut_private','hospitalops_pic_claim_review','approvals','target_workspace'),
      ('runtut_private','hospitalops_pic_claim_inbox','approvals','target_workspace'),
      ('public','hospitalops_approval_requests','approvals','w'),
      ('public','hospitalops_submit_visit_ucc','visits','w'),
      ('public','hospitalops_payer_crm','crm','w'),
      ('runtut_private','hospitalops_save_payer_pic_account','references','w'),
      ('public','hospitalops_save_payer_reference','references','target_workspace'),
      ('runtut_private','hospitalops_save_ucc_affiliate','references','target_workspace'),
      ('runtut_private','hospitalops_save_ucc_pic_account','references','w'),
      ('public','hospitalops_touchpoint_references','references','w'),
      ('public','runtut_plan_record','plan','p_workspace'),
      ('runtut_private','runtut_plan_simrs_actual','plan','p_workspace')
    ) mappings(ns,fn,feature,arg)
    join pg_namespace n on n.nspname=mappings.ns
    join pg_proc p on p.pronamespace=n.oid and p.proname=mappings.fn
    join pg_language l on l.oid=p.prolang and l.lanname='plpgsql'
  loop
    definition := pg_get_functiondef(item.oid);
    opening := substring(definition from E'\\n[ \\t]*[Bb][Ee][Gg][Ii][Nn][ \\t]*\\n');
    if opening is null then raise exception 'RBAC hook missing for %.%',item.nspname,item.proname; end if;
    guard := format('  perform runtut_private.rbac_require(%I,%L);',item.arg,item.feature);
    if item.proname='hospitalops_touchpoint_references' then
      guard := '  if action <> ''list'' then' || chr(10) || guard || chr(10) || '  end if;';
    elsif item.proname='hospitalops_approval_requests' then
      guard := '  if action = ''submit'' then perform runtut_private.rbac_require(w,''visits''); else' || chr(10) || guard || chr(10) || '  end if;';
    end if;
    patched := overlay(definition placing opening || guard || chr(10)
      from strpos(definition,opening) for length(opening));
    execute patched;
  end loop;
end $guard$;

create policy rbac_plan_targets on public.runtut_plan_targets as restrictive for all to authenticated
using (runtut_private.rbac_allowed(workspace_id,'plan')) with check (runtut_private.rbac_allowed(workspace_id,'plan'));
create policy rbac_plan_actuals on public.runtut_plan_actuals as restrictive for all to authenticated
using (runtut_private.rbac_allowed(workspace_id,'plan')) with check (runtut_private.rbac_allowed(workspace_id,'plan'));
create policy rbac_plan_coordinators on public.runtut_plan_coordinators as restrictive for all to authenticated
using (runtut_private.rbac_allowed(workspace_id,'plan')) with check (runtut_private.rbac_allowed(workspace_id,'plan'));
create policy rbac_plan_mappings on public.runtut_plan_simrs_rules as restrictive for all to authenticated
using (runtut_private.rbac_allowed(workspace_id,'plan')) with check (runtut_private.rbac_allowed(workspace_id,'plan'));
create policy rbac_visit_rows on public.hospitalops_patient_visits as restrictive for all to authenticated
using (runtut_private.rbac_allowed(workspace_id,'visits')) with check (runtut_private.rbac_allowed(workspace_id,'visits'));
create policy rbac_claim_rows on public.hospitalops_pic_claims as restrictive for all to authenticated
using (runtut_private.rbac_allowed(workspace_id,'approvals')) with check (runtut_private.rbac_allowed(workspace_id,'approvals'));

-- Reference catalogs can also be read by existing clinical workflows.
-- Restrict catalog mutations without changing those existing read conditions.
do $policies$
declare tbl text;
begin
  foreach tbl in array array['hospitalops_payer_references','hospitalops_payer_type_pic_references',
    'hospitalops_procedure_references','hospitalops_referral_sample_references','hospitalops_ucc_affiliates']
  loop
    execute format('create policy rbac_reference_insert on public.%I as restrictive for insert to authenticated with check(runtut_private.rbac_allowed(workspace_id,''references''))',tbl);
    execute format('create policy rbac_reference_update on public.%I as restrictive for update to authenticated using(runtut_private.rbac_allowed(workspace_id,''references'')) with check(runtut_private.rbac_allowed(workspace_id,''references''))',tbl);
    execute format('create policy rbac_reference_delete on public.%I as restrictive for delete to authenticated using(runtut_private.rbac_allowed(workspace_id,''references''))',tbl);
  end loop;
end $policies$;

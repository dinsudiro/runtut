-- Tim anggota. Peran menentukan boleh melakukan apa, tim menentukan menu yang tampil dan bisa diubah.
-- Akun tanpa tim, direktur, manager, dan pemilik workspace tetap memakai izin perannya saja.
create table runtut_private.teams (
  workspace_id uuid not null references public.hospitalops_workspaces(id) on delete cascade,
  id uuid not null default gen_random_uuid(),
  name text not null check (length(btrim(name)) between 1 and 60),
  -- Menu yang tidak tercatat di sini dianggap bisa diubah.
  levels jsonb not null default '{}'::jsonb check (jsonb_typeof(levels)='object'),
  plan_unit text check (length(plan_unit)<=160),
  visit_units text[] not null default '{}',
  revision integer not null default 0,
  primary key (workspace_id,id)
);
create unique index teams_name on runtut_private.teams(workspace_id,lower(btrim(name)));

create table runtut_private.team_members (
  workspace_id uuid not null,
  team_id uuid not null,
  person uuid not null,
  user_id uuid,
  profile_id uuid,
  primary key (workspace_id,team_id,person),
  check (person=coalesce(profile_id,user_id)),
  foreign key (workspace_id,team_id) references runtut_private.teams(workspace_id,id) on delete cascade,
  foreign key (workspace_id,user_id) references public.hospitalops_workspace_members(workspace_id,user_id) on delete cascade,
  foreign key (workspace_id,profile_id) references runtut_private.team_pic_profiles(workspace_id,id) on delete cascade
);
create index team_members_user on runtut_private.team_members(workspace_id,user_id);
create index team_members_profile on runtut_private.team_members(workspace_id,profile_id);
alter table runtut_private.teams enable row level security;
alter table runtut_private.team_members enable row level security;
revoke all on runtut_private.teams, runtut_private.team_members from public, anon, authenticated;

create function runtut_private.team_menus() returns text[] language sql immutable set search_path='' as $$
  select array['task','event','campaign','pipeline','ucc','content','contribution','approvals','plan','visits','crm','leads'];
$$;

-- Tim milik akun yang sedang masuk. Dicatat lewat akun atau lewat profil yang sudah terhubung.
create function runtut_private.my_teams(w uuid) returns setof uuid language sql stable set search_path='' as $$
  select distinct m.team_id from runtut_private.team_members m
  where m.workspace_id=w and (m.user_id=auth.uid() or m.profile_id in (
    select p.id from runtut_private.team_pic_profiles p where p.workspace_id=w and p.user_id=auth.uid()));
$$;

-- 0 tidak tampil, 1 lihat saja, 2 bisa ubah. Kalau ada di beberapa tim, yang berlaku akses terluas.
create function runtut_private.team_level(w uuid, menu text) returns integer language sql stable set search_path='' as $$
  select case when runtut_private.work_manager(w) then 2 else coalesce((
    select max(case coalesce(t.levels->>menu,'edit') when 'edit' then 2 when 'view' then 1 else 0 end)
    from runtut_private.teams t where t.workspace_id=w and t.id in (select runtut_private.my_teams(w))),2) end;
$$;

-- Izin peran yang lama, tidak berubah.
create function runtut_private.role_allowed(w uuid, f text) returns boolean language sql stable set search_path='' as $$
  select coalesce((
    select case
      when f not in ('plan','visits','import','approvals','crm','references','space') then false
      when f in ('import','references') and not a.owner then false
      else coalesce(r.allowed, f not in ('import','references') or a.account_role in ('director','manager'))
    end
    from runtut_private.rbac_account(w) a
    left join public.runtut_feature_rules r on r.workspace_id=w and r.account_role=a.account_role and r.feature=f
  ),false);
$$;

create or replace function runtut_private.rbac_allowed(w uuid, f text) returns boolean
language sql stable security definer set search_path='' as $$
  select runtut_private.role_allowed(w,f) and case
    when f in ('import','references') then true
    when f='space' then (select bool_or(runtut_private.team_level(w,m)>0) from unnest(array['task','event','campaign','pipeline','ucc','content','contribution']) m)
    else runtut_private.team_level(w,f)>0 end;
$$;

create function runtut_private.menu_level(w uuid, menu text) returns integer
language sql stable security definer set search_path='' as $$
  select case when not menu=any(runtut_private.team_menus()) then 0
    when runtut_private.role_allowed(w,case when menu in ('approvals','plan','visits','crm') then menu when menu='leads' then 'crm' else 'space' end)
      then runtut_private.team_level(w,menu) else 0 end;
$$;
revoke all on function runtut_private.menu_level(uuid,text) from public, anon;
grant execute on function runtut_private.menu_level(uuid,text) to authenticated;

create function runtut_private.menu_require(w uuid, menu text, writing boolean) returns void
language plpgsql stable set search_path='' as $$
declare level integer := runtut_private.menu_level(w,menu);
begin
  if level=0 then raise insufficient_privilege using message='Menu ini tidak dibuka untuk tim ini.'; end if;
  if writing and level<2 then raise insufficient_privilege using message='Tim ini hanya bisa melihat menu ini.'; end if;
end;
$$;

-- Koordinator melihat pekerjaan staf dan koordinator yang satu tim dengannya.
create function runtut_private.work_leads(w uuid, account uuid, profile uuid) returns boolean language sql stable set search_path='' as $$
  select exists(select 1 from runtut_private.rbac_account(w) a where a.account_role='coordinator')
    and exists(select 1 from runtut_private.team_members m where m.workspace_id=w and m.team_id in (select runtut_private.my_teams(w))
      and (m.user_id=account or m.profile_id=profile
        or m.profile_id in (select p.id from runtut_private.team_pic_profiles p where p.workspace_id=w and p.user_id=account)
        or m.user_id in (select p.user_id from runtut_private.team_pic_profiles p where p.workspace_id=w and p.id=profile)))
    -- Pekerjaan direktur dan manager tidak ikut, walau mereka dimasukkan ke tim.
    and not exists(select 1 from (select coalesce(account,(select p.user_id from runtut_private.team_pic_profiles p where p.workspace_id=w and p.id=profile)) as id) t
      join public.hospitalops_workspace_members o on o.workspace_id=w and o.user_id=t.id
      left join public.runtut_account_roles g on g.workspace_id=w and g.user_id=t.id
      where o.role='owner' or g.account_role in ('director','manager'))
    and not exists(select 1 from runtut_private.team_pic_profiles p where p.workspace_id=w and p.id=profile and p.user_id is null and p.account_role in ('director','manager'));
$$;

do $grants$
declare fn text;
begin
  foreach fn in array array['team_menus()','my_teams(uuid)','team_level(uuid,text)','role_allowed(uuid,text)','menu_require(uuid,text,boolean)','work_leads(uuid,uuid,uuid)'] loop
    execute 'revoke all on function runtut_private.'||fn||' from public, anon, authenticated';
  end loop;
end $grants$;

-- Menu dan filter awal untuk tampilan.
create function runtut_private.menu_access(w uuid) returns jsonb language sql stable security definer set search_path='' as $$
  with mine as (select t.* from runtut_private.teams t where t.workspace_id=w and not runtut_private.work_manager(w) and t.id in (select runtut_private.my_teams(w)))
  select jsonb_build_object(
    'menus',(select jsonb_object_agg(m,runtut_private.menu_level(w,m)) from unnest(runtut_private.team_menus()) m),
    'teams',coalesce((select jsonb_agg(name order by name) from mine),'[]'::jsonb),
    -- Filter awal hanya dipakai kalau semua tim orang itu punya filter.
    'plan_unit',(select min(plan_unit) from mine having count(*)=count(plan_unit) and count(distinct plan_unit)=1),
    'visit_units',case when exists(select 1 from mine where cardinality(visit_units)=0) then '[]'::jsonb
      else coalesce((select jsonb_agg(distinct u) from mine cross join lateral unnest(visit_units) u),'[]'::jsonb) end);
$$;
revoke all on function runtut_private.menu_access(uuid) from public, anon;
grant execute on function runtut_private.menu_access(uuid) to authenticated;

create or replace function public.runtut_feature_access(w uuid) returns jsonb
language sql stable set search_path='' as $$
  select jsonb_build_object('role',a.account_role,'admin',a.owner,'features',
    (select jsonb_object_agg(f,runtut_private.rbac_allowed(w,f)) from
      unnest(array['plan','visits','import','approvals','crm','references','space']) f))||runtut_private.menu_access(w)
  from runtut_private.rbac_account(w) a;
$$;

-- Pengaturan tim, hanya untuk pengelola anggota.
create function public.runtut_teams(w uuid, action text, payload jsonb default '{}'::jsonb) returns jsonb
language plpgsql security definer set search_path='' as $$
declare team uuid := nullif(payload->>'id','')::uuid; person record; wanted uuid[]; units text[]; chosen uuid;
begin
  if not exists(select 1 from public.hospitalops_workspace_members m where m.workspace_id=w and m.user_id=auth.uid() and m.role='owner') then
    raise insufficient_privilege using message='Tim hanya bisa diatur pengelola anggota.';
  end if;

  if action='list' then
    return jsonb_build_object(
      'teams',coalesce((select jsonb_agg(jsonb_build_object('id',t.id,'name',t.name,'plan_unit',t.plan_unit,'visit_units',to_jsonb(t.visit_units),'revision',t.revision,
          'levels',(select jsonb_object_agg(m,coalesce(t.levels->>m,'edit')) from unnest(runtut_private.team_menus()) m),
          'members',(select count(*) from runtut_private.team_members m where m.workspace_id=w and m.team_id=t.id)) order by t.name,t.id)
        from runtut_private.teams t where t.workspace_id=w),'[]'::jsonb),
      'people',(select coalesce(jsonb_agg(p.x||jsonb_build_object('teams',coalesce((select jsonb_agg(distinct m.team_id) from runtut_private.team_members m
            where m.workspace_id=w and (m.person=(p.x->>'id')::uuid or m.user_id=(select q.user_id from runtut_private.team_pic_profiles q where q.workspace_id=w and q.id=(p.x->>'id')::uuid))),'[]'::jsonb),
          'role',coalesce((select g.account_role from public.runtut_account_roles g where g.workspace_id=w and g.user_id=coalesce(f.user_id,(p.x->>'id')::uuid)),
            (select 'manager' from public.hospitalops_workspace_members o where o.workspace_id=w and o.user_id=coalesce(f.user_id,(p.x->>'id')::uuid) and o.role='owner'),f.account_role,'staff')) order by p.n),'[]'::jsonb)
        from jsonb_array_elements(runtut_private.work_people(w)) with ordinality p(x,n)
        left join runtut_private.team_pic_profiles f on f.workspace_id=w and f.id=(p.x->>'id')::uuid),
      'plan_units',coalesce((select jsonb_agg(distinct t.unit) from public.runtut_plan_targets t where t.workspace_id=w and t.unit is not null),'[]'::jsonb),
      'visit_units',coalesce((select jsonb_agg(u.label order by u.label) from (select min(v.unit) as label from public.hospitalops_patient_visits v
        where v.workspace_id=w and nullif(btrim(v.unit),'') is not null group by lower(v.unit)) u),'[]'::jsonb));

  elsif action='save' then
    if coalesce(length(btrim(payload->>'name')),0) not between 1 and 60 then raise invalid_parameter_value using message='Isi nama tim.'; end if;
    if exists(select 1 from runtut_private.teams t where t.workspace_id=w and lower(btrim(t.name))=lower(btrim(payload->>'name')) and t.id is distinct from team) then
      raise invalid_parameter_value using message='Nama tim ini sudah dipakai.';
    end if;
    if jsonb_typeof(payload->'levels') is distinct from 'object' or exists(select 1 from jsonb_each_text(payload->'levels') l
      where not l.key=any(runtut_private.team_menus()) or l.value is null or l.value not in ('none','view','edit')) then
      raise invalid_parameter_value using message='Pilihan menu tidak dikenali.';
    end if;
    select coalesce(array_agg(distinct x order by x),'{}') into units from jsonb_array_elements_text(coalesce(payload->'visit_units','[]'::jsonb)) x;
    if cardinality(units)>30 or exists(select 1 from unnest(units) x where x is null or length(x) not between 1 and 120 or strpos(x,'|')>0) then
      raise invalid_parameter_value using message='Pilihan unit layanan tidak dikenali.';
    end if;
    if team is null then
      insert into runtut_private.teams(workspace_id,name,levels,plan_unit,visit_units)
        values(w,btrim(payload->>'name'),payload->'levels',nullif(payload->>'plan_unit',''),units) returning id into team;
    else
      update runtut_private.teams set name=btrim(payload->>'name'),levels=payload->'levels',plan_unit=nullif(payload->>'plan_unit',''),visit_units=units,revision=revision+1
        where workspace_id=w and id=team and revision=(payload->>'revision')::integer;
      if not found then raise sqlstate 'PT409' using message='Tim sudah diubah orang lain. Muat ulang lalu coba lagi.'; end if;
    end if;
    return to_jsonb(team);

  elsif action='delete' then
    -- Menghapus tim yang masih berisi akan membuka semua menu bagi anggotanya.
    perform 1 from runtut_private.teams t where t.workspace_id=w and t.id=team for update;
    if exists(select 1 from runtut_private.team_members m where m.workspace_id=w and m.team_id=team) then
      raise invalid_parameter_value using message='Pindahkan dulu anggota tim ini sebelum dihapus.';
    end if;
    delete from runtut_private.teams where workspace_id=w and id=team;
    return 'true'::jsonb;

  elsif action='members' then
    chosen := (payload->>'person')::uuid;
    select * into person from runtut_private.work_person(w,chosen);
    select coalesce(array_agg(distinct x::uuid),'{}') into wanted from jsonb_array_elements_text(payload->'teams') x;
    if exists(select 1 from unnest(wanted) x where not exists(select 1 from runtut_private.teams t where t.workspace_id=w and t.id=x)) then
      raise sqlstate 'PT404' using message='Tim tidak ditemukan.';
    end if;
    delete from runtut_private.team_members m where m.workspace_id=w and (m.profile_id=person.profile_id or m.user_id=person.user_id);
    insert into runtut_private.team_members(workspace_id,team_id,person,user_id,profile_id)
      select w,x,coalesce(person.profile_id,person.user_id),person.user_id,person.profile_id from unnest(wanted) x;
    return 'true'::jsonb;
  end if;
  raise invalid_parameter_value;
end;
$$;
revoke all on function public.runtut_teams(uuid,text,jsonb) from public, anon;
grant execute on function public.runtut_teams(uuid,text,jsonb) to authenticated;

-- Aktual target: tim yang hanya melihat tidak bisa mencatat.
create policy team_plan_actuals_insert on public.runtut_plan_actuals as restrictive for insert to authenticated
  with check (runtut_private.menu_level(workspace_id,'plan')=2);
create policy team_plan_actuals_update on public.runtut_plan_actuals as restrictive for update to authenticated
  using (runtut_private.menu_level(workspace_id,'plan')=2) with check (runtut_private.menu_level(workspace_id,'plan')=2);

-- Izin Target diperiksa sekali per workspace, bukan per baris, supaya ratusan target tetap cepat dibuka.
do $plan$
declare item record; gate constant text := 'workspace_id in (select m.workspace_id from public.hospitalops_workspace_members m where m.user_id=(select auth.uid()) and runtut_private.rbac_allowed(m.workspace_id,''plan''))';
begin
  for item in select * from (values ('rbac_plan_targets','runtut_plan_targets'),('rbac_plan_actuals','runtut_plan_actuals'),
    ('rbac_plan_coordinators','runtut_plan_coordinators'),('rbac_plan_mappings','runtut_plan_simrs_rules')) x(policy,tbl) loop
    execute format('alter policy %I on public.%I using (%s) with check (%s)',item.policy,item.tbl,gate,gate);
  end loop;
end $plan$;

-- Tambahkan batas menu ke fungsi yang sudah ada tanpa mengubah isi lainnya.
do $patch$
declare item record; definition text; space_gate constant text := 'perform runtut_private.rbac_require(w,''space'');';
begin
  for item in select * from (values
    ('public','runtut_work_tasks',space_gate,space_gate||$a$ perform runtut_private.menu_require(w,'task',action<>'list');$a$),
    ('public','runtut_work_tasks',$a$'for_me',x.for_me,'can_edit'$a$,$a$'for_me',x.for_me,'can_status',x.for_me or t.creator_id=actor or (manager and not x.personal),'can_edit'$a$),
    ('public','runtut_work_tasks',$a$(t.creator_id=actor or x.for_me or (manager and not x.personal))
          -- Tugas$a$,$a$(t.creator_id=actor or x.for_me or ((manager or runtut_private.work_leads(w,t.assignee_id,t.assignee_profile_id)) and not x.personal))
          -- Tugas$a$),
    ('public','runtut_work_plans',space_gate,space_gate||$a$
  perform runtut_private.menu_require(w,case coalesce((select t.kind from runtut_private.touchpoint_references t where t.workspace_id=w and t.id=plan),plan_kind)
    when 'campaign' then 'campaign' else 'event' end,action<>'list');$a$),
    ('public','runtut_content_plans',space_gate,space_gate||$a$ perform runtut_private.menu_require(w,'content',action<>'list');$a$),
    ('public','runtut_my_ucc',space_gate,space_gate||$a$ perform runtut_private.menu_require(w,'ucc',action<>'list');$a$),
    ('public','runtut_partner_deals',space_gate,space_gate||$a$ perform runtut_private.menu_require(w,'pipeline',action not in ('list','payers','partners'));$a$),
    ('public','runtut_partner_deals',$a$'id',d.id,'name',d.name,'partner_type'$a$,$a$'id',d.id,'can_edit',manager or d.created_by=actor or runtut_private.work_is_me(w,d.pic_user_id,d.pic_profile_id),'name',d.name,'partner_type'$a$),
    ('public','runtut_partner_deals',$a$(manager or d.created_by=actor or runtut_private.work_is_me(w,d.pic_user_id,d.pic_profile_id))),'[]'$a$,
      $a$(manager or d.created_by=actor or runtut_private.work_is_me(w,d.pic_user_id,d.pic_profile_id) or runtut_private.work_leads(w,d.pic_user_id,d.pic_profile_id))),'[]'$a$),
    ('public','runtut_contribution',space_gate,space_gate||$a$ perform runtut_private.menu_require(w,'contribution',false);$a$),
    ('public','runtut_contribution',$a$'all') else me end;$a$,$a$'all')
    -- Koordinator bisa memilih anggota timnya, hanya angkanya. Nama pasien tetap untuk PIC dan manager.
    when action='summary' and exists(select 1 from jsonb_array_elements(runtut_private.work_people(w)) p
      where p->>'id'=payload->>'person' and runtut_private.work_leads(w,(p->>'id')::uuid,(p->>'id')::uuid)) then payload->>'person'
    else me end;$a$),
    ('public','runtut_contribution',$a$'manager',manager,'me',me$a$,$a$'manager',manager,'can_open',manager or who=me,'me',me$a$),
    ('public','runtut_contribution',$a$group by 1) q),'[]'::jsonb) else '[]'::jsonb end) into result;$a$,$a$group by 1) q),'[]'::jsonb)
        else (select coalesce(jsonb_agg(p),'[]'::jsonb) from jsonb_array_elements(runtut_private.work_people(w)) p
          where runtut_private.work_leads(w,(p->>'id')::uuid,(p->>'id')::uuid) or (p->>'me')::boolean) end) into result;$a$),
    ('public','runtut_partner_crm',$a$perform runtut_private.rbac_require(w,'crm');$a$,$a$perform runtut_private.rbac_require(w,'crm'); perform runtut_private.menu_require(w,'crm',action not in ('by_payer','detail'));$a$),
    ('public','hospitalops_payer_crm',$a$perform runtut_private.rbac_require(w,'crm');$a$,$a$perform runtut_private.rbac_require(w,'crm'); perform runtut_private.menu_require(w,'crm',action not in ('list','detail'));$a$),
    ('public','runtut_campaign_leads',$a$perform runtut_private.rbac_require(w,'crm');$a$,$a$perform runtut_private.menu_require(w,'leads',action<>'list');$a$),
    ('public','hospitalops_approval_requests',$a$perform runtut_private.rbac_require(w,'visits');$a$,$a$perform runtut_private.rbac_require(w,'visits'); perform runtut_private.menu_require(w,'visits',true);$a$),
    ('public','hospitalops_approval_requests',$a$perform runtut_private.rbac_require(w,'approvals');$a$,$a$perform runtut_private.rbac_require(w,'approvals'); perform runtut_private.menu_require(w,'approvals',action='review');$a$),
    ('public','hospitalops_submit_visit_ucc',$a$perform runtut_private.rbac_require(w,'visits');$a$,$a$perform runtut_private.rbac_require(w,'visits'); perform runtut_private.menu_require(w,'visits',true);$a$),
    ('runtut_private','hospitalops_pic_claim_review',$a$perform runtut_private.rbac_require(target_workspace,'approvals');$a$,
      $a$perform runtut_private.rbac_require(target_workspace,'approvals'); perform runtut_private.menu_require(target_workspace,'approvals',true);$a$),
    ('runtut_private','hospitalops_pic_claim_request',$a$perform runtut_private.rbac_require(target_workspace,'visits');$a$,
      $a$perform runtut_private.rbac_require(target_workspace,'visits'); perform runtut_private.menu_require(target_workspace,'visits',true);$a$),
    ('runtut_private','hospitalops_patient_visit_update',$a$perform runtut_private.rbac_require(target_workspace,'visits');$a$,
      $a$perform runtut_private.rbac_require(target_workspace,'visits'); perform runtut_private.menu_require(target_workspace,'visits',true);$a$),
    ('runtut_private','hospitalops_patient_visit_update_v2',$a$perform runtut_private.rbac_require(target_workspace,'visits');$a$,
      $a$perform runtut_private.rbac_require(target_workspace,'visits'); perform runtut_private.menu_require(target_workspace,'visits',true);$a$),
    ('runtut_private','hospitalops_patient_visit_update_v3',$a$perform runtut_private.rbac_require(target_workspace,'visits');$a$,
      $a$perform runtut_private.rbac_require(target_workspace,'visits'); perform runtut_private.menu_require(target_workspace,'visits',true);$a$),
    ('runtut_private','hospitalops_patient_visit_update_with_pic',$a$perform runtut_private.rbac_require(target_workspace,'visits');$a$,
      $a$perform runtut_private.rbac_require(target_workspace,'visits'); perform runtut_private.menu_require(target_workspace,'visits',true);$a$),
    ('runtut_private','hospitalops_patient_visit_update_with_ucc',$a$perform runtut_private.rbac_require(target_workspace,'visits');$a$,
      $a$perform runtut_private.rbac_require(target_workspace,'visits'); perform runtut_private.menu_require(target_workspace,'visits',true);$a$),
    ('runtut_private','hospitalops_patient_visit_update_touchpoint',$a$perform runtut_private.rbac_require(target_workspace,'visits');$a$,
      $a$perform runtut_private.rbac_require(target_workspace,'visits'); perform runtut_private.menu_require(target_workspace,'visits',true);$a$),
    -- Filter awal tim bisa berisi beberapa unit layanan, dipisah tanda |.
    ('runtut_private','hospitalops_patient_search_page_v2','lower(v.unit) = unit_filter','lower(v.unit) = any(string_to_array(unit_filter,''|''))'),
    ('runtut_private','hospitalops_patient_search_page_v2','length(unit_filter) > 120','length(unit_filter) > 4000')
  ) x(ns,fn,before,after)
  loop
    select pg_get_functiondef(p.oid) into strict definition from pg_proc p join pg_namespace n on n.oid=p.pronamespace where n.nspname=item.ns and p.proname=item.fn;
    if (length(definition)-length(replace(definition,item.before,'')))/length(item.before)<>1 then
      raise exception 'Bagian yang diganti tidak cocok di %.%: %',item.ns,item.fn,left(item.before,60);
    end if;
    execute replace(definition,item.before,item.after);
  end loop;
end $patch$;

-- Setelan awal. Belum ada anggota yang dimasukkan, jadi tampilan tiap akun belum berubah.
insert into runtut_private.teams(workspace_id,name,levels,plan_unit,visit_units)
select w.id,x.name,x.levels::jsonb,
  (select min(t.unit) from public.runtut_plan_targets t where t.workspace_id=w.id and t.unit=x.plan_unit),
  coalesce((select array_agg(distinct v.unit) from public.hospitalops_patient_visits v where v.workspace_id=w.id and v.unit=any(x.units)),'{}')
from public.hospitalops_workspaces w cross join (values
  ('Marcomm','{"task":"edit","event":"edit","campaign":"edit","pipeline":"none","ucc":"none","content":"edit","contribution":"edit","approvals":"edit","plan":"edit","visits":"view","crm":"none","leads":"edit"}',null,'{}'::text[]),
  ('Sales','{"task":"edit","event":"edit","campaign":"view","pipeline":"edit","ucc":"edit","content":"view","contribution":"edit","approvals":"edit","plan":"edit","visits":"edit","crm":"edit","leads":"edit"}',null,'{}'),
  ('MCU & Vaksin','{"task":"edit","event":"edit","campaign":"view","pipeline":"edit","ucc":"none","content":"view","contribution":"edit","approvals":"edit","plan":"edit","visits":"edit","crm":"edit","leads":"edit"}','MCU & Vaksin',array['MEDICAL CHECK UP','POLIKLINIK VAKSIN'])
) x(name,levels,plan_unit,units);

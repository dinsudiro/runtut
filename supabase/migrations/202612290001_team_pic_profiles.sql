create table runtut_private.team_pic_profiles (
  workspace_id uuid not null references public.hospitalops_workspaces(id) on delete cascade,
  id uuid not null default gen_random_uuid(),
  display_name text not null check (length(btrim(display_name)) between 1 and 160),
  account_role text not null check (account_role in ('director','manager','coordinator','staff')),
  user_id uuid,
  primary key (workspace_id,id),
  unique (workspace_id,user_id),
  foreign key (workspace_id,user_id) references public.hospitalops_workspace_members(workspace_id,user_id) on delete set null (user_id)
);
revoke all on runtut_private.team_pic_profiles from public, anon, authenticated;

alter table runtut_private.team_member_invites add column profile_id uuid,
  add foreign key (workspace_id,profile_id) references runtut_private.team_pic_profiles(workspace_id,id) on delete cascade,
  add unique (workspace_id,profile_id);

alter table public.runtut_plan_targets add column pic_profile_id uuid,
  add foreign key (workspace_id,pic_profile_id) references runtut_private.team_pic_profiles(workspace_id,id);
create index runtut_plan_targets_profile on public.runtut_plan_targets(workspace_id,pic_profile_id)
  where pic_profile_id is not null;

create function runtut_private.resolve_plan_pic_profile() returns trigger
language plpgsql security definer set search_path='' as $$
begin
  if new.pic_profile_id is not null then
    select p.user_id into new.pic_id from runtut_private.team_pic_profiles p
    where p.workspace_id=new.workspace_id and p.id=new.pic_profile_id for share;
  end if;
  return new;
end;
$$;
revoke all on function runtut_private.resolve_plan_pic_profile() from public, anon, authenticated;
create trigger resolve_plan_pic_profile
  before insert or update of pic_profile_id on public.runtut_plan_targets
  for each row execute function runtut_private.resolve_plan_pic_profile();

-- Owners can record realisasi for a profile before its user account is connected.
create policy runtut_profile_actual_insert on public.runtut_plan_actuals for insert to authenticated
with check (exists (
  select 1 from public.runtut_plan_targets t join public.hospitalops_workspace_members m using(workspace_id)
  where t.workspace_id=runtut_plan_actuals.workspace_id and t.key=runtut_plan_actuals.target_key
  and t.active and t.pic_profile_id is not null and m.user_id=(select auth.uid()) and m.role='owner'
  and (t.measure is distinct from '%' or runtut_plan_actuals.volume <= 1)
));
create policy runtut_profile_actual_update on public.runtut_plan_actuals for update to authenticated
using (exists (
  select 1 from public.runtut_plan_targets t join public.hospitalops_workspace_members m using(workspace_id)
  where t.workspace_id=runtut_plan_actuals.workspace_id and t.key=runtut_plan_actuals.target_key
  and t.active and t.pic_profile_id is not null and m.user_id=(select auth.uid()) and m.role='owner'
))
with check (exists (
  select 1 from public.runtut_plan_targets t join public.hospitalops_workspace_members m using(workspace_id)
  where t.workspace_id=runtut_plan_actuals.workspace_id and t.key=runtut_plan_actuals.target_key
  and t.active and t.pic_profile_id is not null and m.user_id=(select auth.uid()) and m.role='owner'
  and (t.measure is distinct from '%' or runtut_plan_actuals.volume <= 1)
));

create function runtut_private.link_team_pic_profile(w uuid, profile uuid, account uuid) returns void
language plpgsql security definer set search_path='' as $$
begin
  update runtut_private.team_pic_profiles set user_id=account
  where workspace_id=w and id=profile and user_id is null;
  if not found then raise sqlstate 'PT409' using message='Profil sudah terhubung.'; end if;
  update public.runtut_plan_targets set pic_id=account
  where workspace_id=w and pic_profile_id=profile;
end;
$$;
revoke all on function runtut_private.link_team_pic_profile(uuid,uuid,uuid) from public, anon, authenticated;

create function public.runtut_save_team_profile(w uuid, profile uuid, member_name text, member_role text, member_email text)
returns uuid language plpgsql security definer set search_path='' as $$
declare
  item runtut_private.team_pic_profiles;
  email_key text := nullif(lower(btrim(member_email)),'');
  account uuid;
begin
  if not exists(select 1 from public.hospitalops_workspace_members m
    where m.workspace_id=w and m.user_id=auth.uid() and m.role='owner') then raise insufficient_privilege; end if;

  if profile is null then
    insert into runtut_private.team_pic_profiles(workspace_id,display_name,account_role)
    values(w,btrim(member_name),member_role) returning * into item;
  else
    select * into item from runtut_private.team_pic_profiles p
    where p.workspace_id=w and p.id=profile and p.user_id is null;
    if not found or email_key is null then raise invalid_parameter_value; end if;
  end if;

  if email_key is not null then
    if length(email_key)>254 or email_key !~ '^[^[:space:]@]+@[^[:space:]@]+\.[^[:space:]@]+$' then
      raise invalid_parameter_value using message='Alamat email tidak valid.';
    end if;
    -- Serialize email claims and edits for this workspace.
    perform pg_advisory_xact_lock(hashtextextended(w::text, 945724));
    if not exists(select 1 from runtut_private.team_pic_profiles p where p.workspace_id=w and p.id=item.id and p.user_id is null) then
      raise sqlstate 'PT409' using message='Profil sudah terhubung.';
    end if;
    if exists(select 1 from runtut_private.team_member_invites i
      where i.workspace_id=w and i.email=email_key and i.profile_id is distinct from item.id) then
      raise sqlstate 'PT409' using message='Email sudah dipakai pada undangan lain.';
    end if;
    select m.user_id into account from public.hospitalops_workspace_members m
      join auth.users u on u.id=m.user_id
      where m.workspace_id=w and u.email_confirmed_at is not null and lower(u.email)=email_key;
    if account is not null and exists(select 1 from runtut_private.team_pic_profiles p
      where p.workspace_id=w and p.user_id=account and p.id<>item.id) then
      raise sqlstate 'PT409' using message='Email sudah terhubung dengan profil anggota lain.';
    end if;
    delete from runtut_private.team_member_invites i where i.workspace_id=w and i.profile_id=item.id;
    if account is not null then
      perform runtut_private.link_team_pic_profile(w,item.id,account);
    else
      insert into runtut_private.team_member_invites(workspace_id,email,display_name,account_role,profile_id)
      values(w,email_key,item.display_name,item.account_role,item.id);
    end if;
  end if;
  return item.id;
end;
$$;

create function public.runtut_team_profiles(w uuid) returns jsonb
language plpgsql stable security definer set search_path='' as $$
begin
  if not exists(select 1 from public.hospitalops_workspace_members m
    where m.workspace_id=w and m.user_id=auth.uid() and m.role='owner') then raise insufficient_privilege; end if;
  return coalesce((select jsonb_agg(jsonb_build_object('id',p.id,'name',p.display_name,
      'role',coalesce(r.account_role,p.account_role),'user_id',p.user_id,'email',coalesce(u.email,i.email)) order by p.display_name,p.id)
    from runtut_private.team_pic_profiles p
    left join runtut_private.team_member_invites i on i.workspace_id=p.workspace_id and i.profile_id=p.id
    left join auth.users u on u.id=p.user_id
    left join public.runtut_account_roles r on r.workspace_id=p.workspace_id and r.user_id=p.user_id
    where p.workspace_id=w),'[]'::jsonb);
end;
$$;

create function public.runtut_plan_pic_profiles(w uuid) returns jsonb
language plpgsql stable security definer set search_path='' as $$
begin
  perform runtut_private.rbac_require(w,'plan');
  return coalesce((select jsonb_agg(jsonb_build_object('id',p.id,'name',p.display_name,'user_id',p.user_id) order by p.display_name,p.id)
    from runtut_private.team_pic_profiles p
    where p.workspace_id=w and (p.user_id=auth.uid() or exists(
      select 1 from public.hospitalops_workspace_members m where m.workspace_id=w and m.user_id=auth.uid() and m.role='owner'
    ))),'[]'::jsonb);
end;
$$;
revoke all on function public.runtut_save_team_profile(uuid,uuid,text,text,text),
  public.runtut_team_profiles(uuid), public.runtut_plan_pic_profiles(uuid) from public, anon;
grant execute on function public.runtut_save_team_profile(uuid,uuid,text,text,text),
  public.runtut_team_profiles(uuid), public.runtut_plan_pic_profiles(uuid) to authenticated;

create or replace function runtut_private.claim_team_membership() returns void
language plpgsql security definer set search_path='' as $$
declare actor uuid := auth.uid(); email_key text; w uuid; invite runtut_private.team_member_invites;
begin
  select lower(u.email) into email_key from auth.users u where u.id=actor and u.email_confirmed_at is not null;
  if email_key is null then return; end if;
  for w in select i.workspace_id from runtut_private.team_member_invites i where i.email=email_key order by i.workspace_id loop
    perform pg_advisory_xact_lock(hashtextextended(w::text, 945724));
    delete from runtut_private.team_member_invites i where i.workspace_id=w and i.email=email_key returning i.* into invite;
    if not found then continue; end if;
    insert into public.hospitalops_workspace_members(workspace_id,user_id,role,display_name)
    values(w,actor,'member',invite.display_name) on conflict(workspace_id,user_id) do nothing;
    if found then
      insert into public.runtut_account_roles(workspace_id,user_id,account_role)
      values(w,actor,invite.account_role) on conflict(workspace_id,user_id) do nothing;
    end if;
    if invite.profile_id is not null then
      perform runtut_private.link_team_pic_profile(w,invite.profile_id,actor);
    end if;
  end loop;
end;
$$;

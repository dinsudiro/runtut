create table runtut_private.team_member_invites (
  workspace_id uuid not null references public.hospitalops_workspaces(id) on delete cascade,
  email text not null check (email = lower(btrim(email)) and length(email) between 3 and 254),
  display_name text not null check (length(btrim(display_name)) between 1 and 160),
  account_role text not null check (account_role in ('director','manager','coordinator','staff')),
  created_at timestamptz not null default now(),
  primary key (workspace_id,email)
);
revoke all on runtut_private.team_member_invites from public, anon, authenticated;

create function runtut_private.invite_team_member(w uuid, member_email text, member_name text, member_role text)
returns boolean language plpgsql security definer set search_path='' as $$
declare
  normalized_email text := lower(btrim(member_email));
  normalized_name text := btrim(member_name);
begin
  if not exists(select 1 from public.hospitalops_workspace_members m
    where m.workspace_id=w and m.user_id=auth.uid() and m.role='owner') then
    raise insufficient_privilege;
  end if;
  if normalized_email is null or length(normalized_email) > 254
    or normalized_email !~ '^[^[:space:]@]+@[^[:space:]@]+\.[^[:space:]@]+$'
    or normalized_name is null or length(normalized_name) not between 1 and 160
    or member_role is null or member_role not in ('director','manager','coordinator','staff') then
    raise invalid_parameter_value using message='Nama, email, atau jenis akun tidak valid';
  end if;
  if exists(select 1 from public.hospitalops_workspace_members m join auth.users u on u.id=m.user_id
    where m.workspace_id=w and lower(u.email)=normalized_email and u.email_confirmed_at is not null) then
    return false;
  end if;
  insert into runtut_private.team_member_invites(workspace_id,email,display_name,account_role)
  values(w,normalized_email,normalized_name,member_role)
  on conflict(workspace_id,email) do update set display_name=excluded.display_name,account_role=excluded.account_role;
  return true;
end;
$$;
revoke all on function runtut_private.invite_team_member(uuid,text,text,text) from public, anon;
grant execute on function runtut_private.invite_team_member(uuid,text,text,text) to authenticated;

create function public.runtut_invite_team_member(w uuid, member_email text, member_name text, member_role text)
returns boolean language sql security invoker set search_path='' as $$
  select runtut_private.invite_team_member(w,member_email,member_name,member_role);
$$;
revoke all on function public.runtut_invite_team_member(uuid,text,text,text) from public, anon;
grant execute on function public.runtut_invite_team_member(uuid,text,text,text) to authenticated;

create function runtut_private.pending_team_members(w uuid) returns jsonb
language plpgsql stable security definer set search_path='' as $$
begin
  if not exists(select 1 from public.hospitalops_workspace_members m
    where m.workspace_id=w and m.user_id=auth.uid() and m.role='owner') then
    raise insufficient_privilege;
  end if;
  return coalesce((select jsonb_agg(jsonb_build_object('email',p.email,'name',p.display_name,'role',p.account_role)
    order by p.created_at desc,p.email) from runtut_private.team_member_invites p where p.workspace_id=w),'[]'::jsonb);
end;
$$;
revoke all on function runtut_private.pending_team_members(uuid) from public, anon;
grant execute on function runtut_private.pending_team_members(uuid) to authenticated;

create function public.runtut_pending_team_members(w uuid) returns jsonb
language sql stable security invoker set search_path='' as $$
  select runtut_private.pending_team_members(w);
$$;
revoke all on function public.runtut_pending_team_members(uuid) from public, anon;
grant execute on function public.runtut_pending_team_members(uuid) to authenticated;

create function runtut_private.claim_team_membership() returns void
language plpgsql security definer set search_path='' as $$
declare
  actor uuid := auth.uid();
begin
  if actor is null then return; end if;
  with claimed as (
    delete from runtut_private.team_member_invites i using auth.users u
    where u.id=actor and u.email_confirmed_at is not null and lower(u.email)=i.email
    returning i.workspace_id, i.display_name, i.account_role
  ), added as (
    insert into public.hospitalops_workspace_members(workspace_id,user_id,role,display_name)
    select c.workspace_id,actor,'member',c.display_name from claimed c
    on conflict(workspace_id,user_id) do nothing returning workspace_id
  )
  insert into public.runtut_account_roles(workspace_id,user_id,account_role)
  select c.workspace_id,actor,c.account_role from claimed c join added a using(workspace_id)
  on conflict(workspace_id,user_id) do nothing;
end;
$$;
revoke all on function runtut_private.claim_team_membership() from public, anon;
grant execute on function runtut_private.claim_team_membership() to authenticated;

create function public.runtut_claim_team_membership() returns void
language sql security invoker set search_path='' as $$
  select runtut_private.claim_team_membership();
$$;
revoke all on function public.runtut_claim_team_membership() from public, anon;
grant execute on function public.runtut_claim_team_membership() to authenticated;

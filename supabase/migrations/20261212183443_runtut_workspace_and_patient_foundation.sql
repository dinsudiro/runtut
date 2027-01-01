create schema runtut_private;
revoke all on schema runtut_private from public, anon, authenticated;

create table public.hospitalops_workspaces (
  id uuid primary key default gen_random_uuid(),
  name text not null check (length(btrim(name)) > 0),
  created_at timestamptz not null default now()
);

create table public.hospitalops_workspace_members (
  workspace_id uuid not null references public.hospitalops_workspaces(id) on delete cascade,
  user_id uuid not null references auth.users(id) on delete cascade,
  role text not null check (role in ('owner', 'member')),
  primary key (workspace_id, user_id)
);

create index hospitalops_members_by_user
  on public.hospitalops_workspace_members (user_id, workspace_id);

create table public.hospitalops_patient_visits (
  id bigint generated always as identity primary key,
  workspace_id uuid not null references public.hospitalops_workspaces(id),
  patient_name text not null check (length(btrim(patient_name)) > 0),
  mrn text,
  registration text,
  admitted_on date,
  discharged_on date,
  unit text,
  payer_name text,
  payer_group text,
  revenue numeric(18, 2),
  created_at timestamptz not null default now()
);

create index hospitalops_visits_by_workspace_id
  on public.hospitalops_patient_visits (workspace_id, id desc);
create index hospitalops_visits_by_discharge
  on public.hospitalops_patient_visits (workspace_id, discharged_on desc nulls last, id desc);

create table runtut_private.patient_access_log (
  id bigint generated always as identity primary key,
  workspace_id uuid not null,
  actor_id uuid not null,
  action text not null check (action in ('list', 'detail')),
  visit_id bigint,
  accessed_at timestamptz not null default now(),
  check ((action = 'detail') = (visit_id is not null))
);

alter table public.hospitalops_workspaces enable row level security;
alter table public.hospitalops_workspace_members enable row level security;
alter table public.hospitalops_patient_visits enable row level security;
alter table runtut_private.patient_access_log enable row level security;

revoke all on public.hospitalops_workspaces, public.hospitalops_workspace_members,
  public.hospitalops_patient_visits, runtut_private.patient_access_log
  from public, anon, authenticated;
grant select on public.hospitalops_workspaces, public.hospitalops_workspace_members to authenticated;

create policy read_own_memberships on public.hospitalops_workspace_members
  for select to authenticated using (user_id = (select auth.uid()));

create policy read_member_workspaces on public.hospitalops_workspaces
  for select to authenticated using (
    exists (
      select 1 from public.hospitalops_workspace_members m
      where m.workspace_id = hospitalops_workspaces.id
        and m.user_id = (select auth.uid())
    )
  );
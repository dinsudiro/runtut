create table public.runtut_plan_coordinators (
  workspace_id uuid not null references public.hospitalops_workspaces(id) on delete cascade,
  unit text not null check (unit in ('Marketing','Media','MCU & Vaksin')),
  user_id uuid not null,
  primary key (workspace_id, unit),
  foreign key (workspace_id, user_id) references public.hospitalops_workspace_members(workspace_id, user_id) on delete cascade
);

create table public.runtut_plan_targets (
  workspace_id uuid not null references public.hospitalops_workspaces(id) on delete cascade,
  key text not null check (length(key) between 1 and 800),
  period date not null check (extract(day from period) = 1),
  kind text not null check (kind in ('service','program','kpi')),
  unit text not null check (unit in ('Marketing','Media','MCU & Vaksin')),
  title text not null check (length(title) between 1 and 350),
  suggested_pic text,
  pic_id uuid,
  active boolean not null default false,
  rs_volume numeric check (rs_volume >= 0),
  rs_revenue numeric check (rs_revenue >= 0),
  volume numeric check (volume >= 0),
  revenue numeric check (revenue >= 0),
  budget numeric check (budget >= 0),
  measure text,
  payer text,
  indicator text,
  source text,
  finance_source text,
  related text,
  support text,
  actual_finance numeric check (actual_finance >= 0),
  primary key (workspace_id, key),
  foreign key (workspace_id, pic_id)
    references public.hospitalops_workspace_members(workspace_id, user_id) on delete set null (pic_id),
  check (kind <> 'service' or (
    rs_volume is not null and rs_revenue is not null and
    volume is not null and revenue is not null and volume <= rs_volume and revenue <= rs_revenue
  )),
  check (measure is distinct from '%' or volume <= 1)
);
create index runtut_plan_targets_period on public.runtut_plan_targets (workspace_id, period, kind);
create index runtut_plan_targets_pic on public.runtut_plan_targets (workspace_id, pic_id);

create table public.runtut_plan_actuals (
  workspace_id uuid not null,
  target_key text not null,
  volume numeric not null check (volume >= 0),
  evidence text not null check (length(btrim(evidence)) between 1 and 500),
  revision integer not null default 1 check (revision > 0),
  updated_at timestamptz not null default now(),
  primary key (workspace_id, target_key),
  foreign key (workspace_id, target_key)
    references public.runtut_plan_targets(workspace_id, key) on delete cascade
);

alter table public.runtut_plan_targets enable row level security;
alter table public.runtut_plan_coordinators enable row level security;
alter table public.runtut_plan_actuals enable row level security;
revoke all on public.runtut_plan_targets, public.runtut_plan_coordinators, public.runtut_plan_actuals from anon, authenticated, public;
grant select, insert, update on public.runtut_plan_targets, public.runtut_plan_coordinators to authenticated;
grant select on public.runtut_plan_actuals to authenticated;
grant insert (workspace_id, target_key, volume, evidence), update (volume, evidence, revision, updated_at)
  on public.runtut_plan_actuals to authenticated;

create policy runtut_plan_coordinator_read on public.runtut_plan_coordinators for select to authenticated
using (exists (select 1 from public.hospitalops_workspace_members m
  where m.workspace_id = runtut_plan_coordinators.workspace_id and m.user_id = (select auth.uid())
    and (m.role = 'owner' or m.user_id = runtut_plan_coordinators.user_id)));
create policy runtut_plan_coordinator_manage on public.runtut_plan_coordinators for all to authenticated
using (exists (select 1 from public.hospitalops_workspace_members m
  where m.workspace_id = runtut_plan_coordinators.workspace_id and m.user_id = (select auth.uid()) and m.role = 'owner'))
with check (exists (select 1 from public.hospitalops_workspace_members m
  where m.workspace_id = runtut_plan_coordinators.workspace_id and m.user_id = (select auth.uid()) and m.role = 'owner'));

create policy runtut_plan_read on public.runtut_plan_targets for select to authenticated
using (exists (select 1 from public.hospitalops_workspace_members m
  where m.workspace_id = runtut_plan_targets.workspace_id and m.user_id = (select auth.uid())
    and (m.role = 'owner' or (runtut_plan_targets.active and runtut_plan_targets.pic_id is not null
      and (runtut_plan_targets.pic_id = m.user_id or exists (
        select 1 from public.runtut_plan_coordinators c where c.workspace_id = m.workspace_id
          and c.unit = runtut_plan_targets.unit and c.user_id = m.user_id))))));
create policy runtut_plan_manage on public.runtut_plan_targets for all to authenticated
using (exists (select 1 from public.hospitalops_workspace_members m
  where m.workspace_id = runtut_plan_targets.workspace_id and m.user_id = (select auth.uid()) and m.role = 'owner'))
with check (exists (select 1 from public.hospitalops_workspace_members m
  where m.workspace_id = runtut_plan_targets.workspace_id and m.user_id = (select auth.uid()) and m.role = 'owner'));

create policy runtut_actual_read on public.runtut_plan_actuals for select to authenticated
using (exists (select 1 from public.runtut_plan_targets t
  join public.hospitalops_workspace_members m on m.workspace_id = t.workspace_id
  where t.workspace_id = runtut_plan_actuals.workspace_id and t.key = runtut_plan_actuals.target_key
    and m.user_id = (select auth.uid())
    and (m.role = 'owner' or (t.active and t.pic_id is not null and
      (t.pic_id = m.user_id or exists (select 1 from public.runtut_plan_coordinators c
        where c.workspace_id = m.workspace_id and c.unit = t.unit and c.user_id = m.user_id))))));

create policy runtut_actual_insert on public.runtut_plan_actuals for insert to authenticated
with check (exists (select 1 from public.runtut_plan_targets t
  join public.hospitalops_workspace_members m on m.workspace_id = t.workspace_id
  where t.workspace_id = runtut_plan_actuals.workspace_id and t.key = runtut_plan_actuals.target_key
    and t.active and t.pic_id is not null and m.user_id = (select auth.uid())
    and (m.role = 'owner' or (t.kind <> 'service' and t.pic_id = m.user_id))
    and (t.measure is distinct from '%' or runtut_plan_actuals.volume <= 1)));

create policy runtut_actual_update on public.runtut_plan_actuals for update to authenticated
using (exists (select 1 from public.runtut_plan_targets t
  join public.hospitalops_workspace_members m on m.workspace_id = t.workspace_id
  where t.workspace_id = runtut_plan_actuals.workspace_id and t.key = runtut_plan_actuals.target_key
    and t.active and t.pic_id is not null and m.user_id = (select auth.uid())
    and (m.role = 'owner' or (t.kind <> 'service' and t.pic_id = m.user_id))))
with check (exists (select 1 from public.runtut_plan_targets t
  join public.hospitalops_workspace_members m on m.workspace_id = t.workspace_id
  where t.workspace_id = runtut_plan_actuals.workspace_id and t.key = runtut_plan_actuals.target_key
    and t.active and t.pic_id is not null and m.user_id = (select auth.uid())
    and (m.role = 'owner' or (t.kind <> 'service' and t.pic_id = m.user_id))
    and (t.measure is distinct from '%' or runtut_plan_actuals.volume <= 1)));

-- Both figures for a manager's entry are saved in the same transaction.
create function public.runtut_plan_record(
  p_workspace uuid, p_key text, p_volume numeric, p_evidence text,
  p_finance numeric, p_revision integer
) returns void language plpgsql security invoker set search_path = '' as $$
begin
  if p_revision = 0 then
    insert into public.runtut_plan_actuals (workspace_id, target_key, volume, evidence)
    values (p_workspace, p_key, p_volume, p_evidence);
  else
    update public.runtut_plan_actuals
    set volume = p_volume, evidence = p_evidence, revision = revision + 1, updated_at = now()
    where workspace_id = p_workspace and target_key = p_key and revision = p_revision;
    if not found then raise exception 'Aktual berubah atau akses tidak tersedia.' using errcode = '40001'; end if;
  end if;
  if p_finance is not null then
    update public.runtut_plan_targets set actual_finance = p_finance
    where workspace_id = p_workspace and key = p_key and kind in ('service','program');
    if not found then raise exception 'Akses realisasi keuangan tidak tersedia.' using errcode = '42501'; end if;
  end if;
end;
$$;
revoke all on function public.runtut_plan_record(uuid,text,numeric,text,numeric,integer) from public, anon;
grant execute on function public.runtut_plan_record(uuid,text,numeric,text,numeric,integer) to authenticated;

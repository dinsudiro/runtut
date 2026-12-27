create table if not exists runtut_private.plan_workspace_owner_invites (
  workspace_id uuid not null references public.hospitalops_workspaces(id) on delete cascade,
  email text not null check (email = lower(btrim(email))),
  primary key (workspace_id, email)
);
revoke all on runtut_private.plan_workspace_owner_invites from public, anon, authenticated;

create function runtut_private.runtut_claim_workspace_owner() returns void
language plpgsql security definer set search_path = '' as $$
begin
  if auth.uid() is null then return; end if;
  with claimed as (
    delete from runtut_private.plan_workspace_owner_invites i
    using auth.users u
    where u.id = auth.uid() and u.email_confirmed_at is not null
      and lower(u.email) = i.email
    returning i.workspace_id
  )
  insert into public.hospitalops_workspace_members (workspace_id, user_id, role)
  select workspace_id, auth.uid(), 'owner' from claimed
  on conflict (workspace_id, user_id) do update set role = 'owner';
end;
$$;
revoke all on function runtut_private.runtut_claim_workspace_owner() from public, anon;
grant execute on function runtut_private.runtut_claim_workspace_owner() to authenticated;

create function public.runtut_claim_workspace_owner() returns void
language sql security invoker set search_path = '' as $$
  select runtut_private.runtut_claim_workspace_owner();
$$;
revoke all on function public.runtut_claim_workspace_owner() from public, anon;
grant execute on function public.runtut_claim_workspace_owner() to authenticated;

create table public.runtut_plan_simrs_rules (
  workspace_id uuid not null references public.hospitalops_workspaces(id) on delete cascade,
  line integer not null check (line between 21 and 41 and line <> 36),
  simrs_unit text not null check (length(simrs_unit) between 1 and 120 and simrs_unit = lower(btrim(simrs_unit))),
  payer_type text not null check (length(payer_type) between 1 and 120 and payer_type = lower(btrim(payer_type))),
  procedure_id text not null default '' check (length(procedure_id) <= 120),
  primary key (workspace_id, simrs_unit, payer_type, procedure_id)
);
alter table public.runtut_plan_simrs_rules enable row level security;
revoke all on public.runtut_plan_simrs_rules from public, anon, authenticated;
grant select, insert, update, delete on public.runtut_plan_simrs_rules to authenticated;
create policy runtut_simrs_rules_owner on public.runtut_plan_simrs_rules for all to authenticated
using (exists (select 1 from public.hospitalops_workspace_members m
  where m.workspace_id = runtut_plan_simrs_rules.workspace_id and m.user_id = (select auth.uid()) and m.role = 'owner'))
with check (exists (select 1 from public.hospitalops_workspace_members m
  where m.workspace_id = runtut_plan_simrs_rules.workspace_id and m.user_id = (select auth.uid()) and m.role = 'owner'));

create function runtut_private.runtut_plan_simrs_actual(p_workspace uuid, p_period date) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare
  actor uuid := auth.uid();
  manager boolean;
  result jsonb;
begin
  select m.role = 'owner' into manager from public.hospitalops_workspace_members m
  where m.workspace_id = p_workspace and m.user_id = actor;
  if manager is null then raise insufficient_privilege; end if;
  if p_period is null or extract(day from p_period) <> 1 or p_period not between date '2000-01-01' and date '2100-12-01'
    then raise exception 'Periode tidak valid' using errcode='22023'; end if;

  with plan as materialized (
    select t.key, t.pic_id, (t.key::jsonb->>2)::integer line
    from public.runtut_plan_targets t
    where t.workspace_id = p_workspace and t.period = p_period and t.kind = 'service'
      and t.key ~ '^\["[0-9-]+","service","(2[1-9]|3[0-5789]|4[01])"\]$'
      and (manager or (t.active and t.pic_id is not null and (t.pic_id = actor or exists (
        select 1 from public.runtut_plan_coordinators c where c.workspace_id = p_workspace and c.unit=t.unit and c.user_id=actor
      ))))
  ), visits as materialized (
    select v.id, v.payer_name, v.ucc_affiliate_id, v.pic_user_id, v.pic_override, v.revenue, matched.line
    from public.hospitalops_patient_visits v
    join public.hospitalops_payer_references ref
      on ref.workspace_id = p_workspace and ref.payer_key = runtut_private.payer_reference_key(v.payer_name)
    join lateral (
      select min(r.line) as line
      from public.runtut_plan_simrs_rules r
      where r.workspace_id=p_workspace and r.simrs_unit=lower(btrim(v.unit)) and r.payer_type=lower(btrim(ref.payer_type))
        and (r.procedure_id='' or exists(select 1 from unnest(v.procedure_ids) as proc(id) where proc.id::text=r.procedure_id))
      group by (r.procedure_id <> '')
      having count(distinct r.line) = 1
        or (r.procedure_id <> '')
      order by (r.procedure_id <> '') desc
      limit 1
    ) matched on matched.line is not null
    where v.workspace_id=p_workspace and v.discharged_on>=p_period
      and v.discharged_on < p_period + interval '1 month'
      and not exists (
        select 1 from public.runtut_plan_simrs_rules r
        where r.workspace_id=p_workspace and r.simrs_unit=lower(btrim(v.unit)) and r.payer_type=lower(btrim(ref.payer_type))
          and r.procedure_id <> '' and r.line <> matched.line
          and exists(select 1 from unnest(v.procedure_ids) as proc(id) where proc.id::text=r.procedure_id)
      )
  ), attributed as materialized (
    select v.line, v.revenue, runtut_private.visit_pic(p_workspace,v.payer_name,v.ucc_affiliate_id,v.pic_user_id,v.pic_override)->>'user_id' as owner_id
    from visits v where v.line in (select line from plan)
  ), totals as (
    select t.key,
      exists(select 1 from public.runtut_plan_simrs_rules r where r.workspace_id=p_workspace and r.line=t.line) as mapped,
      case when manager then count(a.line) end as rs_volume,
      case when manager then coalesce(sum(nullif(a.revenue,0)),0) end as rs_revenue,
      case when t.pic_id is not null then count(a.line) filter (where a.owner_id=t.pic_id::text) end as volume,
      case when t.pic_id is not null then coalesce(sum(nullif(a.revenue,0)) filter (where a.owner_id=t.pic_id::text),0) end as revenue
    from plan t left join attributed a on a.line=t.line
    group by t.key,t.line,t.pic_id
  )
  select coalesce(jsonb_object_agg(key,to_jsonb(totals)-'key'),'{}'::jsonb) into result from totals;
  return result;
end;
$$;
revoke all on function runtut_private.runtut_plan_simrs_actual(uuid,date) from public, anon;
grant execute on function runtut_private.runtut_plan_simrs_actual(uuid,date) to authenticated;
create function public.runtut_plan_simrs_actual(p_workspace uuid, p_period date) returns jsonb
language sql stable security invoker set search_path = '' as $$
  select runtut_private.runtut_plan_simrs_actual(p_workspace,p_period);
$$;
revoke all on function public.runtut_plan_simrs_actual(uuid,date) from public, anon;
grant execute on function public.runtut_plan_simrs_actual(uuid,date) to authenticated;

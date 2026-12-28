create table public.runtut_saved_analytics (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null,
  user_id uuid not null default auth.uid(),
  name text not null check (length(btrim(name)) between 1 and 100),
  metric text not null check (metric in ('volume','revenue')),
  grouping text not null check (grouping in ('month','unit','service')),
  chart text not null check (chart in ('table','bar','line')),
  start_month date not null check (extract(day from start_month)=1),
  end_month date not null check (extract(day from end_month)=1),
  unit text not null default '' check (unit in ('','Marketing','Media','MCU & Vaksin')),
  check (end_month between start_month and (start_month + interval '11 months')::date),
  check (chart <> 'line' or grouping = 'month'),
  foreign key (workspace_id,user_id) references public.hospitalops_workspace_members(workspace_id,user_id) on delete cascade
);
create index runtut_saved_analytics_owner on public.runtut_saved_analytics(workspace_id,user_id);
alter table public.runtut_saved_analytics enable row level security;
revoke all on public.runtut_saved_analytics from public, anon, authenticated;
grant select, insert, update, delete on public.runtut_saved_analytics to authenticated;

create function runtut_private.analytics_manager(w uuid) returns boolean
language sql stable security invoker set search_path='' as $$
  select w='4731e646-f571-4b2b-a8be-744ebd93cb25'::uuid
    and runtut_private.rbac_allowed(w,'plan')
    and exists(select 1 from runtut_private.rbac_account(w) a where a.account_role='manager');
$$;
revoke all on function runtut_private.analytics_manager(uuid) from public, anon;
grant execute on function runtut_private.analytics_manager(uuid) to authenticated;

create policy owner_manager_saved_analytics on public.runtut_saved_analytics for all to authenticated
using (user_id=(select auth.uid()) and runtut_private.analytics_manager(workspace_id))
with check (user_id=(select auth.uid()) and runtut_private.analytics_manager(workspace_id));

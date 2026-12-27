create function runtut_private.rbac_accounts(w uuid) returns jsonb
language plpgsql stable security definer set search_path='' as $$
begin
  if not exists (select 1 from public.hospitalops_workspace_members m
    where m.workspace_id=w and m.user_id=auth.uid() and m.role='owner') then
    raise insufficient_privilege;
  end if;
  return coalesce((
    select jsonb_agg(to_jsonb(a) order by a.name,a.id)
    from (
      select m.user_id as id, coalesce(nullif(btrim(m.display_name),''),'Akun '||right(m.user_id::text,8)) name,
        coalesce(g.account_role,case when m.role='owner' then 'manager'
          when exists(select 1 from public.runtut_plan_coordinators c where c.workspace_id=w and c.user_id=m.user_id) then 'coordinator'
          else 'staff' end) account_role
      from public.hospitalops_workspace_members m
      left join public.runtut_account_roles g on g.workspace_id=m.workspace_id and g.user_id=m.user_id
      where m.workspace_id=w
    ) a
  ),'[]'::jsonb);
end;
$$;
revoke all on function runtut_private.rbac_accounts(uuid) from public, anon;
grant execute on function runtut_private.rbac_accounts(uuid) to authenticated;

create function public.runtut_rbac_accounts(w uuid) returns jsonb
language sql stable security invoker set search_path='' as $$
  select runtut_private.rbac_accounts(w);
$$;
revoke all on function public.runtut_rbac_accounts(uuid) from public, anon;
grant execute on function public.runtut_rbac_accounts(uuid) to authenticated;

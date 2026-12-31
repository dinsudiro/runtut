create function public.runtut_workspace_bootstrap() returns jsonb
language plpgsql security invoker set search_path='' as $$
declare
  memberships jsonb;
  first_workspace uuid;
begin
  perform public.runtut_claim_workspace_owner();
  perform public.runtut_claim_team_membership();

  select coalesce(jsonb_agg(jsonb_build_object(
    'role', m.role,
    'hospitalops_workspaces', jsonb_build_object('id', w.id, 'name', w.name)
  ) order by w.id), '[]'::jsonb)
  into memberships
  from public.hospitalops_workspace_members m
  join public.hospitalops_workspaces w on w.id=m.workspace_id
  where m.user_id=auth.uid() and w.name<>'Runtut Demo Sintetis';

  first_workspace := (memberships->0->'hospitalops_workspaces'->>'id')::uuid;
  return jsonb_build_object(
    'memberships', memberships,
    'initial_access', case when first_workspace is not null then public.runtut_feature_access(first_workspace) end
  );
end;
$$;

revoke all on function public.runtut_workspace_bootstrap() from public, anon;
grant execute on function public.runtut_workspace_bootstrap() to authenticated;

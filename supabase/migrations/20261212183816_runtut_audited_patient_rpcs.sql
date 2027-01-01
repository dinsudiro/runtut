grant usage on schema runtut_private to authenticated;

create function runtut_private.hospitalops_patient_cursor_page(target_workspace uuid, before_id bigint default null, page_size integer default 25)
returns jsonb language plpgsql volatile security definer
set search_path = '' as $$
declare
  actor uuid := auth.uid();
  result jsonb;
begin
  if actor is null or not exists (
    select 1 from public.hospitalops_workspace_members m
    where m.user_id = actor and m.workspace_id = target_workspace
  ) then
    raise insufficient_privilege using message = 'Workspace access denied';
  end if;

  if page_size is null or page_size not between 1 and 100
     or (before_id is not null and before_id < 1) then
    raise exception 'Invalid pagination arguments' using errcode = '22023';
  end if;

  with hits as materialized (
    select v.id, v.patient_name, v.mrn, v.registration, v.admitted_on,
      v.discharged_on, v.unit, v.payer_name, v.payer_group, v.revenue
    from public.hospitalops_patient_visits v
    where v.workspace_id = target_workspace and v.id < coalesce(before_id, 9223372036854775807)
    order by v.id desc
    limit page_size + 1
  ), page as (
    select * from hits order by id desc limit page_size
  )
  select jsonb_build_object(
    'rows', coalesce(jsonb_agg(to_jsonb(page) || jsonb_build_object('id', page.id::text)
      order by page.id desc), '[]'::jsonb),
    'more', (select count(*) > page_size from hits),
    'next_cursor', case when (select count(*) > page_size from hits) then min(page.id)::text end
  ) into result from page;

  insert into runtut_private.patient_access_log (workspace_id, actor_id, action)
  values (target_workspace, actor, 'list');
  return result;
end;
$$;

revoke all on function runtut_private.hospitalops_patient_cursor_page(uuid, bigint, integer) from public, anon, authenticated;
grant execute on function runtut_private.hospitalops_patient_cursor_page(uuid, bigint, integer) to authenticated;

create function public.hospitalops_patient_cursor_page(target_workspace uuid, before_id bigint default null, page_size integer default 25)
returns jsonb language sql volatile security invoker
set search_path = '' as $$
  select runtut_private.hospitalops_patient_cursor_page(target_workspace, before_id, page_size);
$$;

revoke all on function public.hospitalops_patient_cursor_page(uuid, bigint, integer) from public, anon, authenticated;
grant execute on function public.hospitalops_patient_cursor_page(uuid, bigint, integer) to authenticated;

create function runtut_private.hospitalops_patient_visit_detail(target_workspace uuid, target_visit_id bigint)
returns jsonb language plpgsql volatile security definer
set search_path = '' as $$
declare
  actor uuid := auth.uid();
  result jsonb;
begin
  if actor is null or not exists (
    select 1 from public.hospitalops_workspace_members m
    where m.user_id = actor and m.workspace_id = target_workspace
  ) then
    raise insufficient_privilege using message = 'Workspace access denied';
  end if;

  select to_jsonb(v) || jsonb_build_object('id', v.id::text) into result
  from public.hospitalops_patient_visits v
  where v.workspace_id = target_workspace and v.id = target_visit_id;

  if not found then
    raise sqlstate 'PT404' using message = 'Visit not found';
  end if;

  insert into runtut_private.patient_access_log (workspace_id, actor_id, action, visit_id)
  values (target_workspace, actor, 'detail', target_visit_id);
  return result;
end;
$$;

revoke all on function runtut_private.hospitalops_patient_visit_detail(uuid, bigint) from public, anon, authenticated;
grant execute on function runtut_private.hospitalops_patient_visit_detail(uuid, bigint) to authenticated;

create function public.hospitalops_patient_visit_detail(target_workspace uuid, target_visit_id bigint)
returns jsonb language sql volatile security invoker
set search_path = '' as $$
  select runtut_private.hospitalops_patient_visit_detail(target_workspace, target_visit_id);
$$;

revoke all on function public.hospitalops_patient_visit_detail(uuid, bigint) from public, anon, authenticated;
grant execute on function public.hospitalops_patient_visit_detail(uuid, bigint) to authenticated;
notify pgrst, 'reload schema';
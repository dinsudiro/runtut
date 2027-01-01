alter table public.hospitalops_patient_visits add column revision integer not null default 0;
create table runtut_private.patient_edit_log (
  id bigint generated always as identity primary key,
  workspace_id uuid not null, visit_id bigint not null, actor_id uuid not null,
  changed_at timestamptz not null default now(),
  previous_fields jsonb not null, updated_fields jsonb not null
);
alter table runtut_private.patient_edit_log enable row level security;
revoke all on runtut_private.patient_edit_log from public, anon, authenticated;

create function runtut_private.hospitalops_patient_visit_update(
  target_workspace uuid, target_visit_id bigint, expected_revision integer,
  new_unit text, new_payer_name text, new_admitted_on date, new_discharged_on date
) returns jsonb language plpgsql volatile security definer set search_path='' as $$
declare
  actor uuid := auth.uid();
  prior_visit public.hospitalops_patient_visits;
  updated_visit public.hospitalops_patient_visits;
  editable_fields text[] := array['unit','payer_name','admitted_on','discharged_on','revision'];
begin
  if actor is null or not exists (
    select 1 from public.hospitalops_workspace_members m
    where m.user_id=actor and m.workspace_id=target_workspace and m.role='owner'
  ) then
    raise insufficient_privilege using message='Workspace manager access required';
  end if;
  if expected_revision is null or expected_revision < 0 or length(new_unit)>120 or length(new_payer_name)>120
    or new_discharged_on < new_admitted_on then
    raise exception 'Invalid visit values' using errcode='22023';
  end if;
  select v.* into prior_visit from public.hospitalops_patient_visits v
  where v.workspace_id=target_workspace and v.id=target_visit_id for update;
  if not found then raise sqlstate 'PT404' using message='Visit not found'; end if;
  if prior_visit.revision <> expected_revision then
    raise sqlstate 'PT409' using message='Visit has changed';
  end if;
  update public.hospitalops_patient_visits v
  set unit=nullif(btrim(new_unit),''),
      payer_name=nullif(btrim(new_payer_name),''),
      payer_group=case when lower(v.payer_name) is distinct from lower(nullif(btrim(new_payer_name),''))
                        then null else v.payer_group end,
      admitted_on=new_admitted_on, discharged_on=new_discharged_on, revision=v.revision+1
  where v.workspace_id=target_workspace and v.id=target_visit_id returning v.* into updated_visit;
  insert into runtut_private.patient_edit_log (workspace_id,visit_id,actor_id,previous_fields,updated_fields)
  select target_workspace,target_visit_id,actor,
    (select jsonb_object_agg(key,value) from jsonb_each(to_jsonb(prior_visit)) where key=any(editable_fields || array['payer_group'])),
    (select jsonb_object_agg(key,value) from jsonb_each(to_jsonb(updated_visit)) where key=any(editable_fields || array['payer_group']));
  return to_jsonb(updated_visit) || jsonb_build_object('id',updated_visit.id::text);
end;
$$;
revoke all on function runtut_private.hospitalops_patient_visit_update(uuid,bigint,integer,text,text,date,date) from public,anon,authenticated;
grant execute on function runtut_private.hospitalops_patient_visit_update(uuid,bigint,integer,text,text,date,date) to authenticated;

create function public.hospitalops_patient_visit_update(
  target_workspace uuid, target_visit_id bigint, expected_revision integer,
  new_unit text, new_payer_name text, new_admitted_on date, new_discharged_on date
) returns jsonb language sql volatile security invoker set search_path='' as $$
  select runtut_private.hospitalops_patient_visit_update(
    target_workspace,target_visit_id,expected_revision,new_unit,new_payer_name,new_admitted_on,new_discharged_on);
$$;
revoke all on function public.hospitalops_patient_visit_update(uuid,bigint,integer,text,text,date,date) from public,anon,authenticated;
grant execute on function public.hospitalops_patient_visit_update(uuid,bigint,integer,text,text,date,date) to authenticated;
notify pgrst,'reload schema';
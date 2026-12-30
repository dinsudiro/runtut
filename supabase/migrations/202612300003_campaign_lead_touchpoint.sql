alter table public.hospitalops_patient_visits add column touchpoint_version bigint not null default 0;
alter table runtut_private.campaign_leads add column previous_touchpoint_id uuid, add column linked_touchpoint_version bigint;

create function runtut_private.bump_visit_touchpoint_version() returns trigger
language plpgsql set search_path='' as $$
begin
  if new.touchpoint_id is distinct from old.touchpoint_id then
    new.touchpoint_version:=old.touchpoint_version+1;
  end if;
  return new;
end;
$$;
revoke all on function runtut_private.bump_visit_touchpoint_version() from public,anon,authenticated;
create trigger bump_visit_touchpoint_version before update of touchpoint_id on public.hospitalops_patient_visits
for each row execute function runtut_private.bump_visit_touchpoint_version();

create or replace function public.runtut_campaign_leads(w uuid, action text, payload jsonb default '{}'::jsonb) returns jsonb
language plpgsql security definer set search_path='' as $$
declare actor uuid:=auth.uid(); lead uuid; visit bigint; existing runtut_private.campaign_leads; c uuid; due timestamptz;
  current_visit public.hospitalops_patient_visits; next_touchpoint uuid;
  old_label text; new_label text;
begin
  perform runtut_private.rbac_require(w,'crm');
  if action='list' then
    return jsonb_build_object(
      'campaigns',coalesce((select jsonb_agg(jsonb_build_object('id',id,'code',code,'name',name) order by code)
        from runtut_private.touchpoint_references where workspace_id=w and kind='campaign'),'[]'::jsonb),
      'profiles',runtut_private.reference_pic_profiles(w,false),
      'leads',coalesce((select jsonb_agg(to_jsonb(l)-'workspace_id'-'previous_touchpoint_id'-'linked_touchpoint_version' || jsonb_build_object(
        'status',case when l.visit_id is null then l.stage else 'Terkonversi' end,
        'revenue',v.revenue,'registration',v.registration) order by l.created_at desc,l.id)
        from runtut_private.campaign_leads l left join public.hospitalops_patient_visits v
        on v.workspace_id=l.workspace_id and v.id=l.visit_id and runtut_private.rbac_allowed(w,'visits')
        where l.workspace_id=w),'[]'::jsonb),
      'followups',coalesce((select jsonb_agg(to_jsonb(f)-'workspace_id' || jsonb_build_object('actor',m.display_name) order by f.created_at desc,f.id)
        from runtut_private.campaign_lead_followups f left join public.hospitalops_workspace_members m
        on m.workspace_id=f.workspace_id and m.user_id=f.actor_id where f.workspace_id=w),'[]'::jsonb));
  end if;
  lead:=(payload->>'id')::uuid;
  if lead is not null then
    select * into existing from runtut_private.campaign_leads where workspace_id=w and id=lead for update;
    if not found then raise sqlstate 'PT404' using message='Lead tidak ditemukan.'; end if;
  end if;
  if action='save' then
    c:=(payload->>'campaign_id')::uuid;
    if not exists(select 1 from runtut_private.touchpoint_references where workspace_id=w and id=c and kind='campaign')
      then raise invalid_parameter_value using message='Pilih campaign dari Setup Referensi.'; end if;
    if lead is null then
      insert into runtut_private.campaign_leads(workspace_id,campaign_id,name,phone,service,interest,pic_id)
        values(w,c,btrim(payload->>'name'),btrim(payload->>'phone'),btrim(payload->>'service'),payload->>'interest',nullif(payload->>'pic_id','')::uuid)
        returning id into lead;
    else
      update runtut_private.campaign_leads set campaign_id=c,name=btrim(payload->>'name'),phone=btrim(payload->>'phone'),
        service=btrim(payload->>'service'),interest=payload->>'interest',pic_id=nullif(payload->>'pic_id','')::uuid,
        stage=coalesce(payload->>'stage',stage) where workspace_id=w and id=lead;
    end if;
  elsif action='followup' and lead is not null then
    due:=nullif(payload->>'due_at','')::timestamptz;
    update runtut_private.campaign_lead_followups set done_at=now()
      where workspace_id=w and lead_id=lead and due_at is not null and done_at is null;
    insert into runtut_private.campaign_lead_followups(workspace_id,lead_id,actor_id,channel,outcome,note,next_action,due_at)
      values(w,lead,actor,payload->>'channel',payload->>'outcome',payload->>'note',nullif(btrim(payload->>'next_action'),''),due);
    update runtut_private.campaign_leads set stage='Dalam Follow-up' where workspace_id=w and id=lead and stage='Baru';
  elsif action in ('link','unlink') and lead is not null then
    perform runtut_private.rbac_require(w,'visits');
    if action='link' then
      visit:=(payload->>'visit_id')::bigint;
      if visit is null then raise invalid_parameter_value; end if;
      if existing.visit_id=visit and existing.linked_touchpoint_version is not null then return to_jsonb(lead); end if;
    end if;

    if existing.visit_id is not null and existing.visit_id is distinct from visit then
      select * into strict current_visit from public.hospitalops_patient_visits
        where workspace_id=w and id=existing.visit_id for update;
      next_touchpoint:=current_visit.touchpoint_id;
      if existing.linked_touchpoint_version=current_visit.touchpoint_version then
        next_touchpoint:=existing.previous_touchpoint_id;
      end if;
      if next_touchpoint is distinct from current_visit.touchpoint_id then
        update public.hospitalops_patient_visits set touchpoint_id=next_touchpoint,revision=revision+1
          where workspace_id=w and id=current_visit.id;
      end if;
      insert into runtut_private.patient_edit_log(workspace_id,visit_id,actor_id,previous_fields,updated_fields)
        values(w,current_visit.id,actor,jsonb_build_object('touchpoint_id',current_visit.touchpoint_id),
          jsonb_build_object('touchpoint_id',next_touchpoint,'campaign_lead_id',lead,'campaign_lead_action','unlink'));
    end if;

    if visit is not null then
      select * into current_visit from public.hospitalops_patient_visits where workspace_id=w and id=visit for update;
      if not found then raise sqlstate 'PT404' using message='Kunjungan tidak ditemukan.'; end if;
      if exists(select 1 from runtut_private.campaign_leads where workspace_id=w and visit_id=visit and id<>lead) then
        raise sqlstate 'PT409' using message='Kunjungan sudah tertaut ke lead lain.';
      end if;
      if current_visit.touchpoint_id is not null and current_visit.touchpoint_id<>existing.campaign_id
        and ((payload->>'confirm_touchpoint_id') is distinct from current_visit.touchpoint_id::text
          or (payload->>'confirm_touchpoint_version') is distinct from current_visit.touchpoint_version::text) then
        select name into old_label from runtut_private.touchpoint_references where workspace_id=w and id=current_visit.touchpoint_id;
        select name into new_label from runtut_private.touchpoint_references where workspace_id=w and id=existing.campaign_id;
        raise sqlstate 'PT412' using message='Touch Point kunjungan sudah terisi.', detail=jsonb_build_object(
          'id',current_visit.touchpoint_id,'version',current_visit.touchpoint_version,'previous',old_label,'next',new_label)::text;
      end if;
      if current_visit.touchpoint_id is distinct from existing.campaign_id then
        update public.hospitalops_patient_visits set touchpoint_id=existing.campaign_id,revision=revision+1
          where workspace_id=w and id=visit;
      end if;
      update runtut_private.campaign_leads set visit_id=visit,previous_touchpoint_id=current_visit.touchpoint_id,
        linked_touchpoint_version=(select touchpoint_version from public.hospitalops_patient_visits where workspace_id=w and id=visit)
        where workspace_id=w and id=lead;
      insert into runtut_private.patient_edit_log(workspace_id,visit_id,actor_id,previous_fields,updated_fields)
        values(w,visit,actor,jsonb_build_object('touchpoint_id',current_visit.touchpoint_id),
          jsonb_build_object('touchpoint_id',existing.campaign_id,'campaign_lead_id',lead,'campaign_lead_action','link'));
    else
      update runtut_private.campaign_leads set visit_id=null,previous_touchpoint_id=null,linked_touchpoint_version=null where workspace_id=w and id=lead;
    end if;
  else
    raise invalid_parameter_value;
  end if;
  return to_jsonb(lead);
end;
$$;

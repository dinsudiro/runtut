create table runtut_private.campaign_leads (
  workspace_id uuid not null references public.hospitalops_workspaces(id) on delete cascade,
  id uuid not null default gen_random_uuid(),
  campaign_id uuid not null,
  name text not null check (length(btrim(name)) between 1 and 160),
  phone text not null check (length(btrim(phone)) between 1 and 40),
  service text not null check (length(btrim(service)) between 1 and 160),
  interest text not null check (interest in ('Hot','Warm','Cold')),
  stage text not null default 'Baru' check (stage in ('Baru','Dalam Follow-up','Ditutup')),
  pic_id uuid,
  visit_id bigint references public.hospitalops_patient_visits(id),
  created_at timestamptz not null default now(),
  primary key (workspace_id,id),
  unique (workspace_id,visit_id),
  foreign key (workspace_id,campaign_id) references runtut_private.touchpoint_references(workspace_id,id),
  foreign key (workspace_id,pic_id) references runtut_private.team_pic_profiles(workspace_id,id)
);
create table runtut_private.campaign_lead_followups (
  workspace_id uuid not null,
  id uuid not null default gen_random_uuid(),
  lead_id uuid not null,
  actor_id uuid not null,
  channel text not null check (channel in ('WhatsApp','Telepon','Tatap muka','Lainnya')),
  outcome text not null check (length(btrim(outcome)) between 1 and 160),
  note text check (length(note)<=2000),
  next_action text check (length(next_action)<=300),
  due_at timestamptz,
  done_at timestamptz,
  created_at timestamptz not null default now(),
  primary key (workspace_id,id),
  foreign key (workspace_id,lead_id) references runtut_private.campaign_leads(workspace_id,id) on delete cascade,
  check ((due_at is null) = (nullif(btrim(next_action),'') is null))
);
create index campaign_followups_lead on runtut_private.campaign_lead_followups(workspace_id,lead_id,created_at);
revoke all on runtut_private.campaign_leads,runtut_private.campaign_lead_followups from public,anon,authenticated;

create function public.runtut_campaign_leads(w uuid, action text, payload jsonb default '{}'::jsonb) returns jsonb
language plpgsql security definer set search_path='' as $$
declare actor uuid:=auth.uid(); lead uuid; visit bigint; existing runtut_private.campaign_leads; c uuid; due timestamptz;
begin
  perform runtut_private.rbac_require(w,'crm');
  if action='list' then
    return jsonb_build_object(
      'campaigns',coalesce((select jsonb_agg(jsonb_build_object('id',id,'code',code,'name',name) order by code)
        from runtut_private.touchpoint_references where workspace_id=w and kind='campaign'),'[]'::jsonb),
      'profiles',runtut_private.reference_pic_profiles(w,false),
      'leads',coalesce((select jsonb_agg(to_jsonb(l)-'workspace_id' || jsonb_build_object(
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
      if not exists(select 1 from public.hospitalops_patient_visits where workspace_id=w and id=visit)
        then raise sqlstate 'PT404' using message='Kunjungan tidak ditemukan.'; end if;
    end if;
    begin
      update runtut_private.campaign_leads set visit_id=visit where workspace_id=w and id=lead;
    exception when unique_violation then
      raise sqlstate 'PT409' using message='Kunjungan sudah tertaut ke lead lain.';
    end;
  else
    raise invalid_parameter_value;
  end if;
  return to_jsonb(lead);
end;
$$;
revoke all on function public.runtut_campaign_leads(uuid,text,jsonb) from public,anon;
grant execute on function public.runtut_campaign_leads(uuid,text,jsonb) to authenticated;

-- Ruang Kerja tahap 1: rencana Event dan Campaign, serta Tugas Saya.

-- Izin fitur baru: space (Ruang Kerja). Terbuka untuk semua role kecuali dimatikan di Kelola Anggota Tim.
alter table public.runtut_feature_rules drop constraint runtut_feature_rules_feature_check,
  add constraint runtut_feature_rules_feature_check
    check (feature in ('plan','visits','import','approvals','crm','references','space'));

create or replace function runtut_private.rbac_allowed(w uuid, f text) returns boolean
language sql stable security definer set search_path='' as $$
  select coalesce((
    select case
      when f not in ('plan','visits','import','approvals','crm','references','space') then false
      when f in ('import','references') and not a.owner then false
      else coalesce(r.allowed, f not in ('import','references') or a.account_role in ('director','manager'))
    end
    from runtut_private.rbac_account(w) a
    left join public.runtut_feature_rules r on r.workspace_id=w and r.account_role=a.account_role and r.feature=f
  ),false);
$$;

create or replace function public.runtut_feature_access(w uuid) returns jsonb
language sql stable security invoker set search_path='' as $$
  select jsonb_build_object('role',a.account_role,'admin',a.owner,'features',
    (select jsonb_object_agg(f,runtut_private.rbac_allowed(w,f)) from
      unnest(array['plan','visits','import','approvals','crm','references','space']) f))
  from runtut_private.rbac_account(w) a;
$$;

-- Event dan Campaign tetap di tabel yang sama, jadi kode dan kaitan ke lead dan kunjungan tidak berubah.
-- Data lama dan penyimpanan lewat layar lama berstatus disetujui. spend adalah realisasi biaya.
alter table runtut_private.touchpoint_references
  add column status text not null default 'disetujui'
    check (status in ('diajukan','disetujui','ditolak','selesai','dibatalkan')),
  add column starts_on date,
  add column ends_on date,
  add column budget numeric(16,2) check (budget>=0 and budget<>'NaN'::numeric),
  add column place text check (length(place)<=160),
  add column note text check (length(note)<=2000),
  add column review_note text check (length(review_note)<=500),
  add column created_by uuid,
  add column reviewed_by uuid,
  add column reviewed_at timestamptz,
  add column revision integer not null default 0,
  add check (ends_on is null or (starts_on is not null and ends_on>=starts_on));
comment on column runtut_private.touchpoint_references.place is 'Lokasi untuk event, kanal untuk campaign';

create table runtut_private.work_tasks (
  workspace_id uuid not null references public.hospitalops_workspaces(id) on delete cascade,
  id uuid not null default gen_random_uuid(),
  title text not null check (length(btrim(title)) between 1 and 200),
  note text check (length(note)<=2000),
  due_on date,
  priority text not null default 'Sedang' check (priority in ('Rendah','Sedang','Tinggi')),
  status text not null default 'Belum mulai' check (status in ('Belum mulai','Dikerjakan','Selesai')),
  creator_id uuid not null,
  assignee_id uuid,
  assignee_profile_id uuid,
  touchpoint_id uuid,
  done_at timestamptz,
  created_at timestamptz not null default now(),
  revision integer not null default 0,
  primary key (workspace_id,id),
  check (assignee_id is not null or assignee_profile_id is not null),
  check ((status='Selesai') = (done_at is not null)),
  foreign key (workspace_id,assignee_profile_id) references runtut_private.team_pic_profiles(workspace_id,id),
  foreign key (workspace_id,touchpoint_id) references runtut_private.touchpoint_references(workspace_id,id)
);
create index work_tasks_creator on runtut_private.work_tasks(workspace_id,creator_id);
create index work_tasks_assignee on runtut_private.work_tasks(workspace_id,assignee_id);
create index work_tasks_profile on runtut_private.work_tasks(workspace_id,assignee_profile_id);
create index work_tasks_touchpoint on runtut_private.work_tasks(workspace_id,touchpoint_id);
alter table runtut_private.work_tasks enable row level security;
revoke all on runtut_private.work_tasks from public, anon, authenticated;

create function runtut_private.work_manager(w uuid) returns boolean
language sql stable set search_path='' as $$
  select coalesce((select a.owner or a.account_role in ('director','manager') from runtut_private.rbac_account(w) a),false);
$$;

-- Profil tim bisa dipilih sebelum anggotanya punya akun. Setelah akun terhubung, kepemilikan mengikuti profil.
create function runtut_private.work_is_me(w uuid, account uuid, profile uuid) returns boolean
language sql stable set search_path='' as $$
  select coalesce(account=auth.uid(),false) or exists(select 1 from runtut_private.team_pic_profiles p
    where p.workspace_id=w and p.id=profile and p.user_id=auth.uid());
$$;

create function runtut_private.work_person(w uuid, choice uuid)
returns table(profile_id uuid, user_id uuid) language plpgsql stable set search_path='' as $$
begin
  return query select p.id,p.user_id from runtut_private.team_pic_profiles p
    where p.workspace_id=w and (p.id=choice or p.user_id=choice) order by (p.id=choice) desc limit 1;
  if found then return; end if;
  return query select null::uuid,m.user_id from public.hospitalops_workspace_members m where m.workspace_id=w and m.user_id=choice;
  if not found then raise invalid_parameter_value using message='Pilih anggota di workspace ini.'; end if;
end;
$$;

create function runtut_private.work_person_name(w uuid, account uuid, profile uuid) returns text
language sql stable set search_path='' as $$
  select coalesce(
    (select p.display_name from runtut_private.team_pic_profiles p where p.workspace_id=w and p.id=profile),
    (select p.display_name from runtut_private.team_pic_profiles p where p.workspace_id=w and p.user_id=account),
    (select coalesce(nullif(btrim(m.display_name),''),case when m.role='owner' then 'Manager' else 'Akun '||right(m.user_id::text,8) end)
      from public.hospitalops_workspace_members m where m.workspace_id=w and m.user_id=account),
    'Anggota tidak tersedia');
$$;

create function runtut_private.work_people(w uuid) returns jsonb
language sql stable set search_path='' as $$
  select coalesce(jsonb_agg(jsonb_build_object('id',x.id,'name',x.name,'me',x.me) order by x.me desc,x.name,x.id),'[]'::jsonb)
  from (
    select p.id,p.display_name as name,coalesce(p.user_id=auth.uid(),false) as me
      from runtut_private.team_pic_profiles p where p.workspace_id=w
    union all
    select m.user_id,runtut_private.work_person_name(w,m.user_id,null),m.user_id=auth.uid()
      from public.hospitalops_workspace_members m where m.workspace_id=w
        and not exists(select 1 from runtut_private.team_pic_profiles p where p.workspace_id=w and p.user_id=m.user_id)
  ) x;
$$;

-- Event dan Campaign: anggota mengajukan, manager menyetujui, lalu PIC menutup dengan realisasi biaya.
create function public.runtut_work_plans(w uuid, action text, payload jsonb default '{}'::jsonb) returns jsonb
language plpgsql security definer set search_path='' as $$
declare
  actor uuid := auth.uid(); manager boolean; item runtut_private.touchpoint_references; person record;
  plan uuid := nullif(payload->>'id','')::uuid; plan_kind text := payload->>'kind'; mine boolean; slug text; amount numeric;
begin
  perform runtut_private.rbac_require(w,'space');
  manager := runtut_private.work_manager(w);

  if action='list' then
    if plan_kind is null or plan_kind not in ('event','campaign') then raise invalid_parameter_value; end if;
    return jsonb_build_object('manager',manager,
      'people',case when manager then runtut_private.work_people(w) else '[]'::jsonb end,
      'items',coalesce((select jsonb_agg(jsonb_build_object(
          'id',t.id,'kind',t.kind,'name',t.name,'code',t.code,'status',t.status,'starts_on',t.starts_on,'ends_on',t.ends_on,
          'place',t.place,'note',t.note,'revision',t.revision,'mine',o.mine,
          'pic',coalesce(t.pic_profile_id,t.pic_user_id),'pic_name',runtut_private.work_person_name(w,t.pic_user_id,t.pic_profile_id),
          'creator_name',case when t.created_by is not null then runtut_private.work_person_name(w,t.created_by,null) end
        ) || case when manager or o.mine then jsonb_build_object('budget',t.budget,
          'spend',case when t.status in ('diajukan','ditolak') then null else t.spend end,'review_note',t.review_note) else '{}'::jsonb end
        order by t.starts_on desc nulls last,t.name,t.id)
        from runtut_private.touchpoint_references t
        cross join lateral (select coalesce(t.created_by=actor,false) or runtut_private.work_is_me(w,t.pic_user_id,t.pic_profile_id) as mine) o
        where t.workspace_id=w and t.kind=plan_kind
          -- Usulan yang belum disetujui hanya untuk pengusul, PIC, dan manager.
          and (manager or o.mine or t.status in ('disetujui','selesai'))),'[]'::jsonb));
  end if;

  if plan is not null then
    select * into item from runtut_private.touchpoint_references where workspace_id=w and id=plan for update;
    if not found then raise sqlstate 'PT404' using message='Rencana tidak ditemukan.'; end if;
    mine := coalesce(item.created_by=actor,false) or runtut_private.work_is_me(w,item.pic_user_id,item.pic_profile_id);
    if not (manager or mine) then raise insufficient_privilege using message='Rencana ini bukan milikmu.'; end if;
    if (payload->>'revision')::integer is distinct from item.revision then
      raise sqlstate 'PT409' using message='Rencana sudah diubah orang lain. Muat ulang lalu coba lagi.';
    end if;
  elsif action<>'save' then raise invalid_parameter_value; end if;

  if action='save' then
    if item.id is not null and not manager and item.status not in ('diajukan','ditolak') then
      raise insufficient_privilege using message='Rencana yang sudah disetujui hanya bisa diubah manager.';
    end if;
    if item.status='dibatalkan' then raise invalid_parameter_value using message='Rencana sudah dibatalkan.'; end if;
    plan_kind := coalesce(item.kind,plan_kind);
    amount := nullif(payload->>'budget','')::numeric;
    if plan_kind is null or plan_kind not in ('event','campaign') or coalesce(length(btrim(payload->>'name')),0) not between 1 and 160
      or nullif(payload->>'starts_on','') is null or amount is null or amount<0 or amount>=100000000000000 or amount<>round(amount,2) then
      raise invalid_parameter_value using message='Lengkapi nama, tanggal mulai, dan anggaran.';
    end if;
    if nullif(payload->>'ends_on','')::date < (payload->>'starts_on')::date then
      raise invalid_parameter_value using message='Tanggal selesai harus sama dengan atau setelah tanggal mulai.';
    end if;
    -- Anggota mengusulkan untuk dirinya sendiri. Hanya manager yang bisa memilih PIC lain.
    if manager then
      select * into person from runtut_private.work_person(w,coalesce(nullif(payload->>'pic','')::uuid,actor));
    elsif item.id is not null then
      select item.pic_profile_id as profile_id,item.pic_user_id as user_id into person;
    else
      select * into person from runtut_private.work_person(w,actor);
    end if;
    if item.id is null then
      slug := btrim(left(regexp_replace(upper(btrim(payload->>'name')),'[^A-Z0-9]+','-','g'),36),'-');
      insert into runtut_private.touchpoint_references(workspace_id,kind,name,code,spend,pic_user_id,pic_profile_id,
        status,starts_on,ends_on,budget,place,note,created_by,reviewed_by,reviewed_at)
      values(w,plan_kind,btrim(payload->>'name'),(case plan_kind when 'campaign' then 'CMP-' else 'EVT-' end)||
        coalesce(nullif(slug,''),'REF')||'-'||nextval('runtut_private.touchpoint_code_seq'),0,person.user_id,person.profile_id,
        case when manager then 'disetujui' else 'diajukan' end,(payload->>'starts_on')::date,nullif(payload->>'ends_on','')::date,amount,
        nullif(btrim(payload->>'place'),''),nullif(btrim(payload->>'note'),''),actor,
        case when manager then actor end,case when manager then now() end) returning id into plan;
    else
      update runtut_private.touchpoint_references set name=btrim(payload->>'name'),starts_on=(payload->>'starts_on')::date,
        ends_on=nullif(payload->>'ends_on','')::date,budget=amount,place=nullif(btrim(payload->>'place'),''),note=nullif(btrim(payload->>'note'),''),
        pic_user_id=person.user_id,pic_profile_id=person.profile_id,revision=revision+1,
        status=case when manager then status else 'diajukan' end,review_note=case when manager then review_note end
      where workspace_id=w and id=plan;
    end if;

  elsif action='review' then
    if not manager then raise insufficient_privilege; end if;
    if item.status<>'diajukan' then raise sqlstate 'PT409' using message='Rencana ini sudah diputuskan.'; end if;
    if payload->>'decision' is null or payload->>'decision' not in ('disetujui','ditolak') then raise invalid_parameter_value; end if;
    if payload->>'decision'='ditolak' and nullif(btrim(payload->>'review_note'),'') is null then
      raise invalid_parameter_value using message='Isi alasan penolakan.';
    end if;
    update runtut_private.touchpoint_references set status=payload->>'decision',review_note=nullif(btrim(payload->>'review_note'),''),
      reviewed_by=actor,reviewed_at=now(),revision=revision+1 where workspace_id=w and id=plan;

  elsif action='finish' then
    if item.status not in ('disetujui','selesai') then raise invalid_parameter_value using message='Rencana belum disetujui.'; end if;
    amount := nullif(payload->>'spend','')::numeric;
    if amount is null or amount<0 or amount>=100000000000000 or amount<>round(amount,2) then
      raise invalid_parameter_value using message='Isi realisasi biaya.';
    end if;
    update runtut_private.touchpoint_references set status='selesai',spend=amount,revision=revision+1 where workspace_id=w and id=plan;

  elsif action='cancel' then
    if item.status in ('selesai','dibatalkan') or (not manager and item.status='disetujui') then
      raise invalid_parameter_value using message='Rencana ini tidak bisa dibatalkan.';
    end if;
    if exists(select 1 from public.hospitalops_patient_visits v where v.workspace_id=w and v.touchpoint_id=plan)
      or exists(select 1 from runtut_private.campaign_leads l where l.workspace_id=w and (l.campaign_id=plan or l.previous_touchpoint_id=plan)) then
      raise invalid_parameter_value using message='Rencana sudah dipakai di lead atau kunjungan. Tandai selesai saja.';
    end if;
    update runtut_private.touchpoint_references set status='dibatalkan',revision=revision+1 where workspace_id=w and id=plan;
  else raise invalid_parameter_value;
  end if;
  return to_jsonb(plan);
end;
$$;

-- Tugas: catatan pribadi hanya terlihat pemiliknya. Tugas dari manager terlihat oleh manager dan penerimanya.
create function public.runtut_work_tasks(w uuid, action text, payload jsonb default '{}'::jsonb) returns jsonb
language plpgsql security definer set search_path='' as $$
declare
  actor uuid := auth.uid(); manager boolean; item runtut_private.work_tasks; person record;
  task uuid := nullif(payload->>'id','')::uuid; for_me boolean; personal boolean; link uuid := nullif(payload->>'touchpoint_id','')::uuid;
begin
  perform runtut_private.rbac_require(w,'space');
  manager := runtut_private.work_manager(w);

  if action='list' then
    return jsonb_build_object('manager',manager,
      'people',case when manager then runtut_private.work_people(w) else '[]'::jsonb end,
      'plans',coalesce((select jsonb_agg(jsonb_build_object('id',t.id,'name',t.name,'kind',t.kind) order by t.kind,t.name,t.id)
        from runtut_private.touchpoint_references t where t.workspace_id=w and t.status in ('disetujui','selesai')),'[]'::jsonb),
      'items',coalesce((select jsonb_agg(jsonb_build_object(
          'id',t.id,'title',t.title,'note',t.note,'due_on',t.due_on,'priority',t.priority,'status',t.status,'revision',t.revision,
          'for_me',x.for_me,'can_edit',t.creator_id=actor or (manager and not x.personal),
          'assignee',coalesce(t.assignee_profile_id,t.assignee_id),'assignee_name',runtut_private.work_person_name(w,t.assignee_id,t.assignee_profile_id),
          'creator_name',case when x.personal then null else runtut_private.work_person_name(w,t.creator_id,null) end,
          'touchpoint_id',t.touchpoint_id,'touchpoint_name',(select r.name from runtut_private.touchpoint_references r where r.workspace_id=w and r.id=t.touchpoint_id))
        order by t.due_on nulls last,t.created_at,t.id)
        from runtut_private.work_tasks t
        cross join lateral (select runtut_private.work_is_me(w,t.assignee_id,t.assignee_profile_id) as for_me,
          t.creator_id is not distinct from coalesce((select p.user_id from runtut_private.team_pic_profiles p
            where p.workspace_id=w and p.id=t.assignee_profile_id),t.assignee_id) as personal) x
        where t.workspace_id=w and (t.creator_id=actor or x.for_me or (manager and not x.personal))
          -- Tugas selesai dibawa 90 hari saja supaya daftar tetap ringan.
          and (t.done_at is null or t.done_at>now()-interval '90 days')),'[]'::jsonb));
  end if;

  if task is not null then
    select * into item from runtut_private.work_tasks where workspace_id=w and id=task for update;
    if found then
      for_me := runtut_private.work_is_me(w,item.assignee_id,item.assignee_profile_id);
      personal := item.creator_id is not distinct from coalesce((select p.user_id from runtut_private.team_pic_profiles p
        where p.workspace_id=w and p.id=item.assignee_profile_id),item.assignee_id);
    end if;
    -- Tugas pribadi orang lain diperlakukan sama seperti tugas yang tidak ada.
    if item.id is null or not (item.creator_id=actor or for_me or (manager and not personal)) then
      raise sqlstate 'PT404' using message='Tugas tidak ditemukan.';
    end if;
    if (payload->>'revision')::integer is distinct from item.revision then
      raise sqlstate 'PT409' using message='Tugas sudah diubah orang lain. Muat ulang lalu coba lagi.';
    end if;
  elsif action<>'save' then raise invalid_parameter_value; end if;

  if action='save' then
    if item.id is not null and not (item.creator_id=actor or (manager and not personal)) then
      raise insufficient_privilege using message='Isi tugas hanya bisa diubah oleh pemberi tugas.';
    end if;
    if coalesce(length(btrim(payload->>'title')),0) not between 1 and 200 then
      raise invalid_parameter_value using message='Isi judul tugas.';
    end if;
    if link is not null and link is distinct from item.touchpoint_id and not exists(select 1 from runtut_private.touchpoint_references t
      where t.workspace_id=w and t.id=link and t.status in ('disetujui','selesai')) then
      raise invalid_parameter_value using message='Pilih event atau campaign yang sudah disetujui.';
    end if;
    if manager then
      select * into person from runtut_private.work_person(w,coalesce(nullif(payload->>'assignee','')::uuid,actor));
    elsif item.id is not null then
      select item.assignee_profile_id as profile_id,item.assignee_id as user_id into person;
    else
      select * into person from runtut_private.work_person(w,actor);
    end if;
    if item.id is null then
      insert into runtut_private.work_tasks(workspace_id,title,note,due_on,priority,creator_id,assignee_id,assignee_profile_id,touchpoint_id)
      values(w,btrim(payload->>'title'),nullif(btrim(payload->>'note'),''),nullif(payload->>'due_on','')::date,coalesce(payload->>'priority','Sedang'),
        actor,person.user_id,person.profile_id,link) returning id into task;
    else
      update runtut_private.work_tasks set title=btrim(payload->>'title'),note=nullif(btrim(payload->>'note'),''),
        due_on=nullif(payload->>'due_on','')::date,priority=coalesce(payload->>'priority',priority),assignee_id=person.user_id,
        assignee_profile_id=person.profile_id,touchpoint_id=link,revision=revision+1 where workspace_id=w and id=task;
    end if;
  elsif action='status' then
    update runtut_private.work_tasks set status=payload->>'status',revision=revision+1,
      done_at=case when payload->>'status'='Selesai' then coalesce(done_at,now()) end where workspace_id=w and id=task;
  elsif action='delete' then
    if not (item.creator_id=actor or (manager and not personal)) then
      raise insufficient_privilege using message='Tugas hanya bisa dihapus oleh pemberi tugas.';
    end if;
    delete from runtut_private.work_tasks where workspace_id=w and id=task;
  else raise invalid_parameter_value;
  end if;
  return to_jsonb(task);
end;
$$;

revoke all on function runtut_private.work_manager(uuid), runtut_private.work_is_me(uuid,uuid,uuid), runtut_private.work_person(uuid,uuid),
  runtut_private.work_person_name(uuid,uuid,uuid), runtut_private.work_people(uuid) from public, anon, authenticated;
revoke all on function public.runtut_work_plans(uuid,text,jsonb), public.runtut_work_tasks(uuid,text,jsonb) from public, anon;
grant execute on function public.runtut_work_plans(uuid,text,jsonb), public.runtut_work_tasks(uuid,text,jsonb) to authenticated;

-- Hanya rencana yang sudah disetujui yang bisa ditautkan ke kunjungan, dari layar mana pun.
create function runtut_private.require_approved_touchpoint() returns trigger
language plpgsql security definer set search_path='' as $$
begin
  perform 1 from runtut_private.touchpoint_references t
    where t.workspace_id=new.workspace_id and t.id=new.touchpoint_id and t.status in ('disetujui','selesai') for share;
  if not found then raise invalid_parameter_value using message='Event atau campaign belum disetujui.'; end if;
  return new;
end;
$$;
revoke all on function runtut_private.require_approved_touchpoint() from public, anon, authenticated;
create trigger require_approved_touchpoint before insert or update of touchpoint_id on public.hospitalops_patient_visits
  for each row when (new.touchpoint_id is not null) execute function runtut_private.require_approved_touchpoint();

-- Daftar pilihan yang sudah ada tidak menampilkan usulan. Sisa isi fungsinya dipertahankan.
do $patch$
declare change record; definition text; patched text;
begin
  for change in select * from (values
    ('public.hospitalops_touchpoint_references'::regproc,
      'from runtut_private.touchpoint_references t where t.workspace_id=w),', 'from runtut_private.touchpoint_references t where t.workspace_id=w and t.status in (''disetujui'',''selesai'')),'),
    ('public.runtut_campaign_leads'::regproc,
      'where workspace_id=w and kind=''campaign'')', 'where workspace_id=w and kind=''campaign'' and status in (''disetujui'',''selesai''))'),
    ('public.runtut_campaign_leads'::regproc,
      'where workspace_id=w and id=c and kind=''campaign'')', 'where workspace_id=w and id=c and kind=''campaign'' and status in (''disetujui'',''selesai'') for share)'),
    ('public.runtut_campaign_leads'::regproc,
      'Pilih campaign dari Setup Referensi.', 'Pilih campaign yang sudah disetujui.'),
    ('runtut_private.analytics_sources'::regproc,
      '''references'', '''', '''', ''[["name", "Campaign / event"', '''references'', '''', ''s.status in (''''disetujui'''',''''selesai'''')'', ''[["name", "Campaign / event"')
  ) changes(target,old_text,new_text) loop
    definition := pg_get_functiondef(change.target);
    patched := replace(definition,change.old_text,change.new_text);
    if length(definition)-length(replace(definition,change.old_text,'')) <> length(change.old_text) then
      raise exception 'Bagian yang diubah di % tidak ditemukan tepat satu kali',change.target;
    end if;
    execute patched;
  end loop;
end $patch$;

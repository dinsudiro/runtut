-- Mitra asal pasien, terpisah dari penjamin pembayaran. Sumbernya kolom Group di ekspor SIMRS (opsional) atau dipilih manual.

create table runtut_private.partners (
  workspace_id uuid not null references public.hospitalops_workspaces(id) on delete cascade,
  id uuid not null default gen_random_uuid(),
  name text not null check (length(btrim(name)) between 1 and 200),
  name_key text not null generated always as (runtut_private.payer_reference_key(name)) stored,
  partner_type text check (length(partner_type)<=120),
  contact text check (length(contact)<=160),
  channel text check (length(channel)<=160),
  note text check (length(note)<=2000),
  pic_user_id uuid,
  pic_profile_id uuid,
  created_by uuid not null,
  created_at timestamptz not null default now(),
  revision integer not null default 0,
  primary key (workspace_id,id),
  unique (workspace_id,name_key),
  foreign key (workspace_id,pic_profile_id) references runtut_private.team_pic_profiles(workspace_id,id)
);
create index partners_profile on runtut_private.partners(workspace_id,pic_profile_id);

-- Keputusan untuk tiap nama Group: ditautkan ke mitra, atau diabaikan. Nama tanpa baris di sini berarti belum dikenali.
create table runtut_private.partner_groups (
  workspace_id uuid not null,
  group_key text not null,
  group_name text not null,
  partner_id uuid,
  ignored boolean not null default false,
  decided_by uuid not null,
  decided_at timestamptz not null default now(),
  primary key (workspace_id,group_key),
  check (ignored=(partner_id is null)),
  foreign key (workspace_id,partner_id) references runtut_private.partners(workspace_id,id) on delete cascade
);
create index partner_groups_partner on runtut_private.partner_groups(workspace_id,partner_id);

alter table runtut_private.partners enable row level security;
alter table runtut_private.partner_groups enable row level security;
revoke all on runtut_private.partners, runtut_private.partner_groups from public, anon, authenticated;

alter table public.hospitalops_patient_visits add column partner_id uuid,
  add constraint hospitalops_visits_partner foreign key (workspace_id,partner_id)
    references runtut_private.partners(workspace_id,id) on delete set null (partner_id);
create index hospitalops_visits_partner_idx on public.hospitalops_patient_visits(workspace_id,partner_id) where partner_id is not null;
create index hospitalops_visits_group_idx on public.hospitalops_patient_visits(workspace_id,runtut_private.payer_reference_key(payer_group)) where payer_group is not null;

-- Isi kolom Group yang tidak bermakna ("-", "none") dianggap kosong supaya impor tidak pernah gagal karenanya.
create function runtut_private.simrs_group(value text) returns text
language sql immutable set search_path='' as $$
  select case when value ~ '[[:alnum:]]' and lower(btrim(value)) not in ('none','null','n/a')
    then left(btrim(regexp_replace(value,'[[:space:]]+',' ','g')),200) end;
$$;

-- Hanya untuk usulan: "PT Bank CIMB Niaga Tbk" mirip "PT BANK CIMB NIAGA". Penautan tetap keputusan manager.
create function runtut_private.partner_similar_key(value text) returns text
language sql immutable set search_path='' as $$
  select regexp_replace(regexp_replace(lower(value),'\y(pt|cv|ud|tbk|persero)\y','','g'),'[^a-z0-9]','','g');
$$;

-- Urutan PIC: manual, Teman UCC, mitra asal, lalu tipe penjamin.
create function runtut_private.visit_pic(w uuid, payer text, affiliate uuid, manual uuid, legacy text, partner uuid) returns jsonb
language sql stable set search_path='' as $$
 with candidates as (
   select manual id,legacy label,'kunjungan' source,0 priority
    where manual is not null or nullif(btrim(legacy),'') is not null
   union all
   select a.pic_user_id,a.pic_name,'teman_ucc',1 from public.hospitalops_ucc_affiliates a
    where a.workspace_id=w and a.id=affiliate and (a.pic_user_id is not null or a.pic_name is not null)
   union all
   select coalesce(r.user_id,a.pic_user_id),runtut_private.work_person_name(w,a.pic_user_id,a.pic_profile_id),'mitra',2 from runtut_private.partners a
    left join runtut_private.team_pic_profiles r on r.workspace_id=w and r.id=a.pic_profile_id
    where a.workspace_id=w and a.id=partner and (a.pic_user_id is not null or a.pic_profile_id is not null)
   union all
   select t.pic_user_id,t.pic_name,'tipe_penjamin',3 from public.hospitalops_payer_references p
    join public.hospitalops_payer_type_pic_references t on t.workspace_id=p.workspace_id
     and t.name_key=runtut_private.payer_reference_key(p.payer_type)
    where p.workspace_id=w and p.payer_key=runtut_private.payer_reference_key(payer)
       and (t.pic_user_id is not null or t.pic_name is not null)
 )
 select jsonb_build_object('user_id',c.id,'name',coalesce(m.display_name,c.label),'source',c.source)
 from candidates c left join public.hospitalops_workspace_members m on m.workspace_id=w and m.user_id=c.id
 order by c.priority limit 1;
$$;

-- Menautkan nama Group ke mitra, termasuk kunjungan yang sudah tersimpan. Pilihan manual ke mitra lain tidak ditimpa.
create function runtut_private.partner_link(w uuid, keys text[], partner uuid) returns void
language plpgsql set search_path='' as $$
declare k text; prior uuid; label text;
begin
  if not exists(select 1 from runtut_private.partners a where a.workspace_id=w and a.id=partner) then
    raise sqlstate 'PT404' using message='Mitra tidak ditemukan.'; end if;
  foreach k in array keys loop
    select g.partner_id,g.group_name into prior,label from runtut_private.partner_groups g where g.workspace_id=w and g.group_key=k for update;
    if label is null then
      select min(v.payer_group) into label from public.hospitalops_patient_visits v
        where v.workspace_id=w and v.payer_group is not null and runtut_private.payer_reference_key(v.payer_group)=k;
    end if;
    insert into runtut_private.partner_groups(workspace_id,group_key,group_name,partner_id,decided_by) values(w,k,coalesce(label,k),partner,auth.uid())
      on conflict (workspace_id,group_key) do update set partner_id=excluded.partner_id,ignored=false,decided_by=excluded.decided_by,decided_at=now();
    update public.hospitalops_patient_visits v set partner_id=partner
      where v.workspace_id=w and v.payer_group is not null and runtut_private.payer_reference_key(v.payer_group)=k
        and (v.partner_id is null or v.partner_id=prior);
    prior := null; label := null;
  end loop;
end;
$$;

create function public.runtut_partners(w uuid, action text, payload jsonb default '{}'::jsonb) returns jsonb
language plpgsql security definer set search_path='' as $$
declare
  actor uuid := auth.uid(); manager boolean; partner uuid := nullif(payload->>'id','')::uuid; item runtut_private.partners; person record;
  keys text[]; ids bigint[]; label text; k text; total integer; result jsonb;
begin
  -- Melengkapi Group pada kunjungan lama lewat unggah ulang. Group yang sudah terisi tidak ditimpa.
  if action='fill' then
    perform runtut_private.rbac_require(w,'import');
    if not exists(select 1 from public.hospitalops_workspace_members m where m.workspace_id=w and m.user_id=actor and m.role='owner') then
      raise insufficient_privilege; end if;
    if jsonb_typeof(payload->'items') is distinct from 'array' or jsonb_array_length(payload->'items')>2000 then raise invalid_parameter_value; end if;
    with incoming as (
      select distinct on (lower(btrim(r.registration))) lower(btrim(r.registration)) as registration,runtut_private.simrs_group(r.payer_group) as grp
      from jsonb_to_recordset(payload->'items') r(registration text,payer_group text)
      where nullif(btrim(r.registration),'') is not null and runtut_private.simrs_group(r.payer_group) is not null
      order by lower(btrim(r.registration))
    ), gaps as (
      select v.id,i.grp from incoming i join public.hospitalops_patient_visits v
        on v.workspace_id=w and lower(btrim(v.registration))=i.registration and v.registration is not null and btrim(v.registration)<>''
      where v.payer_group is null
    ), changed as (
      update public.hospitalops_patient_visits v set payer_group=gaps.grp,
        partner_id=coalesce(v.partner_id,(select g.partner_id from runtut_private.partner_groups g
          where g.workspace_id=w and g.group_key=runtut_private.payer_reference_key(gaps.grp)))
      from gaps where v.id=gaps.id and v.workspace_id=w and (payload->>'save')::boolean returning v.id
    )
    select case when (payload->>'save')::boolean then (select count(*) from changed) else (select count(*) from gaps) end into total;
    return to_jsonb(total);
  end if;

  manager := runtut_private.work_manager(w);
  if action in ('options','patients','assign') then
    perform runtut_private.rbac_require(w,'visits');
    if not manager then raise insufficient_privilege using message='Mitra asal hanya bisa diatur manager.'; end if;
  else
    perform runtut_private.rbac_require(w,'crm');
    if action<>'list' and not manager then raise insufficient_privilege using message='Mitra hanya bisa diubah manager.'; end if;
  end if;

  if action='options' then
    return coalesce((select jsonb_agg(jsonb_build_object('id',a.id,'name',a.name) order by a.name,a.id) from runtut_private.partners a where a.workspace_id=w),'[]'::jsonb);
  end if;

  if action='list' then
    with per_payer as (
      select v.partner_id,coalesce(v.payer_name,'Tanpa penjamin') as payer,count(*) as visits,coalesce(sum(v.revenue),0) as revenue,max(v.discharged_on) as last_on
      from public.hospitalops_patient_visits v where v.workspace_id=w and v.partner_id is not null group by 1,2
    ), totals as (
      select t.partner_id,sum(t.visits) as visits,sum(t.revenue) as revenue,max(t.last_on) as last_on,
        jsonb_agg(jsonb_build_object('name',t.payer,'visits',t.visits,'revenue',t.revenue) order by t.revenue desc,t.payer) as payers
      from per_payer t group by 1
    )
    select jsonb_build_object('manager',manager,'can_assign',manager and runtut_private.rbac_allowed(w,'visits'),
      'people',case when manager then runtut_private.work_people(w) else '[]'::jsonb end,
      'types',coalesce((select jsonb_agg(x.payer_type order by x.payer_type) from (
        select distinct p.payer_type from public.hospitalops_payer_references p where p.workspace_id=w) x),'[]'::jsonb),
      'items',coalesce((select jsonb_agg(jsonb_build_object('id',a.id,'name',a.name,'partner_type',a.partner_type,'contact',a.contact,'channel',a.channel,
          'note',a.note,'revision',a.revision,'pic',coalesce(a.pic_profile_id,a.pic_user_id),
          'pic_name',case when coalesce(a.pic_profile_id,a.pic_user_id) is not null then runtut_private.work_person_name(w,a.pic_user_id,a.pic_profile_id) end,
          'visits',coalesce(t.visits,0),'revenue',coalesce(t.revenue,0),'last_on',t.last_on,'payers',coalesce(t.payers,'[]'::jsonb),
          'groups',coalesce((select jsonb_agg(jsonb_build_object('key',g.group_key,'name',g.group_name) order by g.group_name)
            from runtut_private.partner_groups g where g.workspace_id=w and g.partner_id=a.id),'[]'::jsonb)) order by a.name,a.id)
        from runtut_private.partners a left join totals t on t.partner_id=a.id
        where a.workspace_id=w and (manager or runtut_private.work_is_me(w,a.pic_user_id,a.pic_profile_id))),'[]'::jsonb)) into result;
    if manager then
      result := result || jsonb_build_object(
        'unknown',coalesce((select jsonb_agg(jsonb_build_object('key',q.key,'name',q.name,'visits',q.visits,'payers',q.payers,
            'suggest',(select a.id from runtut_private.partners a where a.workspace_id=w
              and runtut_private.partner_similar_key(a.name)=runtut_private.partner_similar_key(q.name) order by a.name limit 1)) order by q.visits desc,q.name)
          from (select runtut_private.payer_reference_key(v.payer_group) as key,min(v.payer_group) as name,count(*) as visits,
              jsonb_agg(distinct v.payer_name) filter (where v.payer_name is not null) as payers
            from public.hospitalops_patient_visits v where v.workspace_id=w and v.payer_group is not null
              and not exists(select 1 from runtut_private.partner_groups g where g.workspace_id=w and g.group_key=runtut_private.payer_reference_key(v.payer_group))
            group by 1) q),'[]'::jsonb),
        'ignored',coalesce((select jsonb_agg(jsonb_build_object('key',g.group_key,'name',g.group_name) order by g.group_name)
          from runtut_private.partner_groups g where g.workspace_id=w and g.ignored),'[]'::jsonb));
    end if;
    return result;
  end if;

  if action='patients' then
    label := nullif(btrim(payload->>'query'),'');
    with found as materialized (
      select v.id,v.patient_name,v.registration,v.payer_name,v.unit,v.discharged_on,v.payer_group
      from public.hospitalops_patient_visits v
      where v.workspace_id=w and v.partner_id is null
        and v.discharged_on>=(payload->>'from')::date and v.discharged_on<=(payload->>'to')::date
    ), matched as materialized (
      select * from found f where (nullif(payload->>'payer','') is null or f.payer_name=payload->>'payer')
        and (nullif(payload->>'unit','') is null or f.unit=payload->>'unit')
        and (label is null or strpos(lower(f.patient_name||' '||coalesce(f.registration,'')||' '||coalesce(f.payer_group,'')),lower(label))>0)
    )
    select jsonb_build_object('total',(select count(*) from matched),
      'rows',coalesce((select jsonb_agg(to_jsonb(q)||jsonb_build_object('id',q.id::text) order by q.discharged_on desc,q.id desc)
        from (select * from matched order by discharged_on desc,id desc limit 100) q),'[]'::jsonb),
      'payers',coalesce((select jsonb_agg(jsonb_build_object('name',x.payer_name,'visits',x.n) order by x.n desc,x.payer_name)
        from (select f.payer_name,count(*) n from found f where f.payer_name is not null group by 1) x),'[]'::jsonb),
      'units',coalesce((select jsonb_agg(x.unit order by x.unit) from (select distinct f.unit from found f where f.unit is not null) x),'[]'::jsonb)) into result;
    insert into runtut_private.patient_access_log(workspace_id,actor_id,action) values(w,actor,'list');
    return result;
  end if;

  if action='assign' then
    select array_agg(distinct x::bigint) into ids from jsonb_array_elements_text(payload->'visits') x;
    if ids is null or cardinality(ids)>200 then raise invalid_parameter_value using message='Pilih 1 sampai 200 pasien.'; end if;
    if partner is not null and not exists(select 1 from runtut_private.partners a where a.workspace_id=w and a.id=partner) then
      raise sqlstate 'PT404' using message='Mitra tidak ditemukan.'; end if;
    perform 1 from public.hospitalops_patient_visits v where v.workspace_id=w and v.id=any(ids) order by v.id for update;
    with prior as (select v.id,v.partner_id from public.hospitalops_patient_visits v where v.workspace_id=w and v.id=any(ids)),
    changed as (
      update public.hospitalops_patient_visits v set partner_id=partner,revision=v.revision+1
        where v.workspace_id=w and v.id=any(ids) and v.partner_id is distinct from partner returning v.id
    ), logged as (
      insert into runtut_private.patient_edit_log(workspace_id,visit_id,actor_id,previous_fields,updated_fields)
        select w,c.id,actor,jsonb_build_object('partner_id',p.partner_id),jsonb_build_object('partner_id',partner) from changed c join prior p on p.id=c.id returning 1
    ) select count(*) into total from logged;
    return to_jsonb(total);
  end if;

  select coalesce(array_agg(distinct runtut_private.payer_reference_key(x)),'{}') into keys
    from jsonb_array_elements_text(case when jsonb_typeof(payload->'groups')='array' then payload->'groups' else '[]'::jsonb end) x;
  if cardinality(keys)>200 then raise invalid_parameter_value using message='Pilih paling banyak 200 nama.'; end if;

  if action='save' then
    label := btrim(regexp_replace(coalesce(payload->>'name',''),'[[:space:]]+',' ','g'));
    if length(label) not between 1 and 200 then raise invalid_parameter_value using message='Isi nama mitra.'; end if;
    select null::uuid as profile_id,null::uuid as user_id into person;
    if nullif(payload->>'pic','') is not null then select * into person from runtut_private.work_person(w,(payload->>'pic')::uuid); end if;
    if partner is null then
      insert into runtut_private.partners(workspace_id,name,partner_type,contact,channel,note,pic_user_id,pic_profile_id,created_by)
        values(w,label,nullif(btrim(payload->>'partner_type'),''),nullif(btrim(payload->>'contact'),''),nullif(btrim(payload->>'channel'),''),
          nullif(btrim(payload->>'note'),''),person.user_id,person.profile_id,actor) returning id into partner;
      -- Nama Group yang sama persis langsung dikenali, termasuk pada impor berikutnya.
      k := runtut_private.payer_reference_key(label);
      if not exists(select 1 from runtut_private.partner_groups g where g.workspace_id=w and g.group_key=k and g.partner_id is not null) then
        keys := array_append(array_remove(keys,k),k);
      end if;
      perform runtut_private.partner_link(w,keys,partner);
      update runtut_private.partner_groups g set group_name=label where g.workspace_id=w and g.partner_id=partner and g.group_name=g.group_key and g.group_key=k;
    else
      select * into item from runtut_private.partners a where a.workspace_id=w and a.id=partner for update;
      if item.id is null then raise sqlstate 'PT404' using message='Mitra tidak ditemukan.'; end if;
      if (payload->>'revision')::integer is distinct from item.revision then
        raise sqlstate 'PT409' using message='Data mitra sudah diubah orang lain. Muat ulang lalu coba lagi.'; end if;
      update runtut_private.partners a set name=label,partner_type=nullif(btrim(payload->>'partner_type'),''),contact=nullif(btrim(payload->>'contact'),''),
        channel=nullif(btrim(payload->>'channel'),''),note=nullif(btrim(payload->>'note'),''),pic_user_id=person.user_id,pic_profile_id=person.profile_id,
        revision=a.revision+1 where a.workspace_id=w and a.id=partner;
    end if;
    return to_jsonb(partner);
  elsif action='delete' then
    delete from runtut_private.partners a where a.workspace_id=w and a.id=partner and a.revision=(payload->>'revision')::integer;
    if not found then raise sqlstate 'PT409' using message='Data mitra sudah berubah. Muat ulang lalu coba lagi.'; end if;
    return 'true'::jsonb;
  end if;

  if cardinality(keys)=0 then raise invalid_parameter_value using message='Pilih nama Group dulu.'; end if;
  if action='create' then
    -- Satu mitra untuk tiap nama Group yang dipilih. Mitra bernama sama dipakai ulang.
    foreach k in array keys loop
      select min(v.payer_group) into label from public.hospitalops_patient_visits v
        where v.workspace_id=w and v.payer_group is not null and runtut_private.payer_reference_key(v.payer_group)=k;
      if label is null then raise sqlstate 'PT409' using message='Daftar Group sudah berubah. Muat ulang lalu coba lagi.'; end if;
      insert into runtut_private.partners(workspace_id,name,created_by) values(w,label,actor) on conflict (workspace_id,name_key) do nothing;
      perform runtut_private.partner_link(w,array[k],(select a.id from runtut_private.partners a where a.workspace_id=w and a.name_key=k));
    end loop;
  elsif action='link' then
    perform runtut_private.partner_link(w,keys,partner);
  elsif action='ignore' then
    insert into runtut_private.partner_groups(workspace_id,group_key,group_name,ignored,decided_by)
      select w,q.key,q.name,true,actor from (select runtut_private.payer_reference_key(v.payer_group) as key,min(v.payer_group) as name
        from public.hospitalops_patient_visits v where v.workspace_id=w and v.payer_group is not null
          and runtut_private.payer_reference_key(v.payer_group)=any(keys) group by 1) q
      on conflict (workspace_id,group_key) do nothing;
  elsif action='unlink' then
    -- Kembali ke daftar belum dikenali. Kunjungan yang ditautkan lewat nama ini ikut dilepas.
    update public.hospitalops_patient_visits v set partner_id=null from runtut_private.partner_groups g
      where g.workspace_id=w and g.group_key=any(keys) and v.workspace_id=w and v.payer_group is not null
        and runtut_private.payer_reference_key(v.payer_group)=g.group_key and v.partner_id=g.partner_id;
    delete from runtut_private.partner_groups g where g.workspace_id=w and g.group_key=any(keys);
  else raise invalid_parameter_value;
  end if;
  return to_jsonb(cardinality(keys));
end;
$$;

revoke all on function runtut_private.simrs_group(text), runtut_private.partner_similar_key(text), runtut_private.partner_link(uuid,text[],uuid),
  runtut_private.visit_pic(uuid,text,uuid,uuid,text,uuid) from public, anon, authenticated;
revoke all on function public.runtut_partners(uuid,text,jsonb) from public, anon;
grant execute on function public.runtut_partners(uuid,text,jsonb) to authenticated;

-- Fungsi yang sudah ada diubah di bagian yang perlu saja. Setiap bagian harus ditemukan tepat satu kali.
do $patch$
declare change record; definition text; target regprocedure;
begin
  for change in select * from (values
    ('runtut_private.hospitalops_patient_import_v2(uuid,jsonb,boolean)', 'payer_name,doctor_name,revenue)', 'payer_name,doctor_name,revenue,payer_group,partner_id)'),
    ('runtut_private.hospitalops_patient_import_v2(uuid,jsonb,boolean)', 'nullif(btrim(r.doctor_name),''''),nullif(r.revenue,0)',
      'nullif(btrim(r.doctor_name),''''),nullif(r.revenue,0),runtut_private.simrs_group(r.payer_group),
    (select g.partner_id from runtut_private.partner_groups g where g.workspace_id=target_workspace and g.group_key=runtut_private.payer_reference_key(runtut_private.simrs_group(r.payer_group)))'),
    ('runtut_private.hospitalops_patient_import_v2(uuid,jsonb,boolean)', 'payer_name text,revenue numeric)
 order by', 'payer_name text,revenue numeric,payer_group text)
 order by'),
    ('runtut_private.hospitalops_patient_visit_detail(uuid,bigint)', '''payer_type'', ref.payer_type,',
      '''payer_type'', ref.payer_type, ''partner_name'', (select a.name from runtut_private.partners a where a.workspace_id=v.workspace_id and a.id=v.partner_id),'),
    ('runtut_private.hospitalops_patient_visit_update_touchpoint(uuid,bigint,integer,text,text,date,date,uuid[],text,boolean,uuid,uuid,uuid,boolean)',
      '''pic_utama'',runtut_private.visit_default_pic(',
      '''partner_name'',(select a.name from runtut_private.partners a where a.workspace_id=target_workspace and a.id=updated_visit.partner_id), ''pic_utama'',runtut_private.visit_default_pic('),
    ('runtut_private.runtut_plan_simrs_actual(uuid,date)', 'v.pic_override, v.revenue, matched.line', 'v.pic_override, v.partner_id, v.revenue, matched.line'),
    ('runtut_private.analytics_sources()', 'u.id=s.ucc_affiliate_id''', 'u.id=s.ucc_affiliate_id left join runtut_private.partners pa on pa.workspace_id=s.workspace_id and pa.id=s.partner_id'''),
    ('runtut_private.analytics_sources()', '["payer_group", "Kelompok penjamin SIMRS", "s.payer_group"]', '["payer_group", "Group SIMRS", "s.payer_group"], ["partner", "Mitra asal", "pa.name"]')
  ) changes(fn,old_text,new_text) loop
    definition := pg_get_functiondef(change.fn::regprocedure);
    if length(definition)-length(replace(definition,change.old_text,'')) <> length(change.old_text) then
      raise exception 'Bagian yang diubah di % tidak ditemukan tepat satu kali',change.fn;
    end if;
    execute replace(definition,change.old_text,change.new_text);
  end loop;

  -- Ganti penjamin tidak lagi menghapus Group, karena Group adalah asal pasien.
  target := 'runtut_private.hospitalops_patient_visit_update_touchpoint(uuid,bigint,integer,text,text,date,date,uuid[],text,boolean,uuid,uuid,uuid,boolean)'::regprocedure;
  definition := pg_get_functiondef(target);
  if regexp_count(definition,'payer_group=case when[^;]*?v\.payer_group end,')<>1 then raise exception 'Bagian payer_group tidak ditemukan'; end if;
  execute regexp_replace(definition,'payer_group=case when[^;]*?v\.payer_group end,','');

  -- Semua penentuan PIC ikut melihat mitra asal.
  for target in select p.oid::regprocedure from pg_proc p where p.pronamespace in ('public'::regnamespace,'runtut_private'::regnamespace) and p.prosrc ~ 'visit_pic\(' loop
    definition := pg_get_functiondef(target);
    execute regexp_replace(definition,'(visit_pic\([^()]*?)(\w+)\.pic_override\)','\1\2.pic_override,\2.partner_id)','g');
    if exists(select 1 from pg_proc p where p.oid=target and regexp_count(p.prosrc,'visit_pic\(')<>regexp_count(p.prosrc,'\.pic_override,\w+\.partner_id\)')) then
      raise exception 'PIC mitra belum terpasang di %',target; end if;
  end loop;
end $patch$;
drop function runtut_private.visit_pic(uuid,text,uuid,uuid,text);

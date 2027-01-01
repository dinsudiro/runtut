-- Closing pipeline tercatat atas nama mitra. Penjamin pembayaran dipilih terpisah dan boleh lebih dari satu.

do $guard$ begin
  if exists(select 1 from runtut_private.partner_deals where stage='Menang') then
    raise exception 'Ada closing lama yang tercatat ke penjamin. Pindahkan dulu sebelum migrasi ini.'; end if;
end $guard$;

create table runtut_private.partner_payers (
  workspace_id uuid not null,
  partner_id uuid not null,
  payer_key text not null,
  payer_name text not null check (length(btrim(payer_name)) between 1 and 250),
  primary key (workspace_id,partner_id,payer_key),
  foreign key (workspace_id,partner_id) references runtut_private.partners(workspace_id,id) on delete cascade
);
create index partner_payers_payer on runtut_private.partner_payers(workspace_id,payer_key);

create table runtut_private.partner_activity (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null,
  partner_id uuid not null,
  actor_id uuid not null,
  kind text not null check (kind in ('Telepon','WhatsApp','Kunjungan','Rapat','Email','Pipeline')),
  occurred_on date not null,
  summary text not null check (length(btrim(summary)) between 1 and 2000),
  follow_up text check (length(btrim(follow_up)) between 1 and 500),
  due_on date,
  completed_at timestamptz,
  created_at timestamptz not null default now(),
  check ((follow_up is null)=(due_on is null)),
  check (completed_at is null or due_on is not null),
  foreign key (workspace_id,partner_id) references runtut_private.partners(workspace_id,id) on delete cascade
);
create index partner_activity_partner on runtut_private.partner_activity(workspace_id,partner_id,occurred_on desc);

create table runtut_private.partner_contracts (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null,
  partner_id uuid not null,
  actor_id uuid not null,
  kind text not null check (kind in ('PKS','MoU','Perpanjangan','Adendum')),
  number text not null check (length(btrim(number)) between 1 and 160),
  starts_on date not null,
  ends_on date not null check (ends_on>=starts_on),
  notes text check (length(notes)<=2000),
  created_at timestamptz not null default now(),
  foreign key (workspace_id,partner_id) references runtut_private.partners(workspace_id,id)
);
create index partner_contracts_partner on runtut_private.partner_contracts(workspace_id,partner_id,ends_on desc);

alter table runtut_private.partner_payers enable row level security;
alter table runtut_private.partner_activity enable row level security;
alter table runtut_private.partner_contracts enable row level security;
revoke all on runtut_private.partner_payers, runtut_private.partner_activity, runtut_private.partner_contracts from public, anon, authenticated;

-- Aturan lama yang memakai kolom penjamin ikut terhapus bersama kolomnya.
alter table runtut_private.partner_deals drop column payer_key, drop column payer_name, drop column payer_type,
  add column partner_id uuid,
  add column partner_name text check (length(btrim(partner_name)) between 1 and 200),
  add column payers text[] not null default '{}' check (cardinality(payers)<=20),
  add constraint partner_deals_partner foreign key (workspace_id,partner_id) references runtut_private.partners(workspace_id,id),
  add constraint partner_deals_win check ((stage='Menang')=(partner_name is not null)),
  add constraint partner_deals_closing check (stage<>'Menang' or (contract_kind is not null and contract_number is not null and contract_starts_on is not null
    and contract_ends_on is not null and contract_ends_on>=contract_starts_on and cardinality(payers)>0)),
  add constraint partner_deals_synced check (synced_at is null or (stage='Menang' and partner_id is not null));
create index partner_deals_partner_idx on runtut_private.partner_deals(workspace_id,partner_id);

create function runtut_private.partner_writable(w uuid, partner uuid) returns boolean
language sql stable set search_path='' as $$
  select runtut_private.rbac_allowed(w,'crm') and exists(select 1 from runtut_private.partners a where a.workspace_id=w and a.id=partner
    and (runtut_private.work_manager(w) or runtut_private.work_is_me(w,a.pic_user_id,a.pic_profile_id)));
$$;

-- Merapikan pilihan penjamin. Nama yang terdaftar memakai ejaan referensi.
create function runtut_private.partner_payer_names(w uuid, names jsonb) returns text[]
language plpgsql stable set search_path='' as $$
declare result text[];
begin
  if jsonb_typeof(names) is distinct from 'array' then return '{}'; end if;
  select coalesce(array_agg(q.name order by q.name),'{}') into result from (
    select distinct on (runtut_private.payer_reference_key(x)) coalesce(p.payer_name,btrim(regexp_replace(x,'[[:space:]]+',' ','g'))) as name
    from jsonb_array_elements_text(names) x
    left join public.hospitalops_payer_references p on p.workspace_id=w and p.payer_key=runtut_private.payer_reference_key(x)
    where nullif(btrim(x),'') is not null order by runtut_private.payer_reference_key(x)) q;
  if cardinality(result)>20 or exists(select 1 from unnest(result) y where length(y)>250) then
    raise invalid_parameter_value using message='Pilih paling banyak 20 penjamin.'; end if;
  return result;
end;
$$;

-- Kontrak, riwayat, dan agenda mitra. Bentuk datanya sama dengan CRM Penjamin.
create function public.runtut_partner_crm(w uuid, action text, payload jsonb default '{}'::jsonb) returns jsonb
language plpgsql security definer set search_path='' as $$
declare actor uuid := auth.uid(); partner uuid; today date := (now() at time zone 'Asia/Jakarta')::date; payer text; paid text[];
begin
  perform runtut_private.rbac_require(w,'crm');
  -- Mitra yang pembayarannya lewat satu penjamin, untuk halaman penjamin.
  if action='by_payer' then
    payer := payload->>'payer';
    if not (runtut_private.work_manager(w) or runtut_private.crm_writable(w,payer)) then raise insufficient_privilege; end if;
    return coalesce((select jsonb_agg(jsonb_build_object('id',a.id,'name',a.name,'visits',coalesce(v.visits,0),'ends_on',k.ends_on,
        'can_open',runtut_private.partner_writable(w,a.id)) order by a.name,a.id)
      from runtut_private.partners a
      left join (select x.partner_id,count(*) as visits from public.hospitalops_patient_visits x
        where x.workspace_id=w and x.partner_id is not null and runtut_private.payer_reference_key(x.payer_name)=payer group by 1) v on v.partner_id=a.id
      left join lateral (select max(c.ends_on) as ends_on from runtut_private.partner_contracts c where c.workspace_id=w and c.partner_id=a.id) k on true
      where a.workspace_id=w and (v.partner_id is not null or exists(select 1 from runtut_private.partner_payers y
        where y.workspace_id=w and y.partner_id=a.id and y.payer_key=payer))),'[]'::jsonb);
  end if;
  partner := (payload->>'partner')::uuid;
  if not runtut_private.partner_writable(w,partner) then raise sqlstate 'PT404' using message='Mitra tidak ditemukan.'; end if;
  if action='detail' then
    return jsonb_build_object(
      'payers',coalesce((select jsonb_agg(y.payer_name order by y.payer_name) from runtut_private.partner_payers y where y.workspace_id=w and y.partner_id=partner),'[]'::jsonb),
      'activity',coalesce((select jsonb_agg(to_jsonb(q) order by q.occurred_on desc,q.created_at desc) from (
        select x.id,x.kind,x.summary,x.occurred_on,x.created_at,runtut_private.work_person_name(w,x.actor_id,null) as actor_name
        from runtut_private.partner_activity x where x.workspace_id=w and x.partner_id=partner order by x.occurred_on desc,x.created_at desc limit 50) q),'[]'::jsonb),
      'followups',coalesce((select jsonb_agg(to_jsonb(q) order by q.completed_at nulls first,q.due_on,q.id) from (
        select x.id,x.follow_up,x.due_on,x.completed_at from runtut_private.partner_activity x where x.workspace_id=w and x.partner_id=partner and x.due_on is not null
        order by x.completed_at nulls first,x.due_on,x.id limit 50) q),'[]'::jsonb),
      'contracts',coalesce((select jsonb_agg(to_jsonb(q) order by q.starts_on desc,q.created_at desc) from (
        select x.id,x.kind,x.number,x.starts_on,x.ends_on,x.notes,x.created_at,
          case when x.starts_on>today then 'Terjadwal' when x.ends_on<today then 'Berakhir' when x.ends_on<=today+30 then 'Segera berakhir' else 'Aktif' end as status
        from runtut_private.partner_contracts x where x.workspace_id=w and x.partner_id=partner order by x.starts_on desc,x.created_at desc limit 50) q),'[]'::jsonb));
  elsif action='activity' then
    if payload->>'kind'='Pipeline' then raise invalid_parameter_value; end if;
    insert into runtut_private.partner_activity(workspace_id,partner_id,actor_id,kind,occurred_on,summary,follow_up,due_on)
      values(w,partner,actor,payload->>'kind',(payload->>'occurred_on')::date,btrim(payload->>'summary'),nullif(btrim(payload->>'follow_up'),''),nullif(payload->>'due_on','')::date);
  elsif action='complete' then
    update runtut_private.partner_activity x set completed_at=now() where x.workspace_id=w and x.partner_id=partner
      and x.id=(payload->>'id')::uuid and x.due_on is not null and x.completed_at is null;
    if not found then raise sqlstate 'PT409' using message='Tindak lanjut ini sudah selesai.'; end if;
  elsif action='contract' then
    insert into runtut_private.partner_contracts(workspace_id,partner_id,actor_id,kind,number,starts_on,ends_on,notes)
      values(w,partner,actor,payload->>'kind',btrim(payload->>'number'),(payload->>'starts_on')::date,(payload->>'ends_on')::date,nullif(btrim(payload->>'notes'),''));
  elsif action='payers' then
    paid := runtut_private.partner_payer_names(w,payload->'payers');
    delete from runtut_private.partner_payers y where y.workspace_id=w and y.partner_id=partner
      and not y.payer_key=any(select runtut_private.payer_reference_key(x) from unnest(paid) x);
    insert into runtut_private.partner_payers(workspace_id,partner_id,payer_key,payer_name)
      select w,partner,runtut_private.payer_reference_key(x),x from unnest(paid) x on conflict do nothing;
  else raise invalid_parameter_value;
  end if;
  return 'true'::jsonb;
end;
$$;

create or replace function public.runtut_partner_deals(w uuid, action text, payload jsonb default '{}'::jsonb) returns jsonb
language plpgsql security definer set search_path='' as $$
declare
  actor uuid := auth.uid(); manager boolean; registrar boolean; item runtut_private.partner_deals; person record;
  deal uuid := nullif(payload->>'id','')::uuid; mine boolean; amount numeric; target text; remark text := nullif(btrim(payload->>'log_note'),'');
  chosen runtut_private.partners; chosen_name text; paid text[]; term text; open_stages constant text[] := array['Prospek','Kualifikasi','Proposal','Negosiasi'];
begin
  perform runtut_private.rbac_require(w,'space');
  manager := runtut_private.work_manager(w);
  registrar := manager and runtut_private.rbac_allowed(w,'crm');

  if action='list' then
    return jsonb_build_object('manager',manager,'registrar',registrar,
      'people',case when manager then runtut_private.work_people(w) else '[]'::jsonb end,
      'types',coalesce((select jsonb_agg(x.payer_type order by x.payer_type) from (
        select distinct p.payer_type from public.hospitalops_payer_references p where p.workspace_id=w) x),'[]'::jsonb),
      'items',coalesce((select jsonb_agg(jsonb_build_object(
          'id',d.id,'name',d.name,'partner_type',d.partner_type,'contact',d.contact,'channel',d.channel,'stage',d.stage,'value',d.value,
          'next_step',d.next_step,'next_on',d.next_on,'note',d.note,'lost_reason',d.lost_reason,'revision',d.revision,
          'pic',coalesce(d.pic_profile_id,d.pic_user_id),'pic_name',runtut_private.work_person_name(w,d.pic_user_id,d.pic_profile_id),
          'closed_at',d.closed_at,'partner_id',d.partner_id,'partner_name',d.partner_name,'payers',to_jsonb(d.payers),
          'contract_kind',d.contract_kind,'contract_number',d.contract_number,'contract_starts_on',d.contract_starts_on,
          'contract_ends_on',d.contract_ends_on,'synced',d.synced_at is not null,
          'crm_open',d.synced_at is not null and runtut_private.partner_writable(w,d.partner_id),
          'log',(select coalesce(jsonb_agg(jsonb_build_object('id',l.id,'from',l.from_stage,'to',l.to_stage,'note',l.note,'at',l.created_at,
              'actor',runtut_private.work_person_name(w,l.actor_id,null)) order by l.id desc),'[]'::jsonb)
            from (select * from runtut_private.partner_deal_log g where g.workspace_id=w and g.deal_id=d.id order by g.id desc limit 50) l))
        order by d.next_on nulls last,d.created_at desc,d.id)
        from runtut_private.partner_deals d
        where d.workspace_id=w and (manager or d.created_by=actor or runtut_private.work_is_me(w,d.pic_user_id,d.pic_profile_id))),'[]'::jsonb));
  end if;

  -- Pilihan closing: penjamin terdaftar, lalu nama SIMRS yang belum terdaftar supaya ejaannya sama.
  if action='payers' then
    term := left(runtut_private.payer_reference_key(coalesce(payload->>'query','')),160);
    if length(term)<2 then return '[]'::jsonb; end if;
    return coalesce((select jsonb_agg(jsonb_build_object('key',q.key,'name',q.name,'type',q.type) order by q.type is null,q.name) from (
      select z.* from (
        select p.payer_key as key,p.payer_name as name,p.payer_type as type from public.hospitalops_payer_references p
          where p.workspace_id=w and strpos(p.payer_key,term)>0
        union all
        select null,min(v.payer_name),null from public.hospitalops_patient_visits v
          where v.workspace_id=w and v.payer_name is not null and strpos(runtut_private.payer_reference_key(v.payer_name),term)>0
            and not exists(select 1 from public.hospitalops_payer_references p
              where p.workspace_id=w and p.payer_key=runtut_private.payer_reference_key(v.payer_name))
          group by runtut_private.payer_reference_key(v.payer_name)
      ) z order by z.type is null,z.name limit 20) q),'[]'::jsonb);
  end if;

  -- Mitra yang sudah ada, supaya closing berikutnya tidak membuat nama kembar.
  if action='partners' then
    term := left(runtut_private.payer_reference_key(coalesce(payload->>'query','')),160);
    if length(term)<2 then return '[]'::jsonb; end if;
    return coalesce((select jsonb_agg(jsonb_build_object('id',q.id,'name',q.name,'pic_name',q.pic_name) order by q.name,q.id) from (
      select a.id,a.name,case when coalesce(a.pic_profile_id,a.pic_user_id) is not null then runtut_private.work_person_name(w,a.pic_user_id,a.pic_profile_id) end as pic_name
      from runtut_private.partners a where a.workspace_id=w and (strpos(a.name_key,term)>0
        or (length(runtut_private.partner_similar_key(term))>1 and runtut_private.partner_similar_key(a.name)=runtut_private.partner_similar_key(term)))
      order by a.name limit 20) q),'[]'::jsonb);
  end if;

  if deal is not null then
    select * into item from runtut_private.partner_deals where workspace_id=w and id=deal for update;
    mine := item.created_by=actor or runtut_private.work_is_me(w,item.pic_user_id,item.pic_profile_id);
    if item.id is null or not (manager or mine) then raise sqlstate 'PT404' using message='Mitra tidak ditemukan.'; end if;
    if (payload->>'revision')::integer is distinct from item.revision then
      raise sqlstate 'PT409' using message='Data mitra sudah diubah orang lain. Muat ulang lalu coba lagi.';
    end if;
    if item.synced_at is not null then raise invalid_parameter_value using message='Mitra ini sudah masuk CRM. Lanjutkan dari sana.'; end if;
  elsif action<>'save' then raise invalid_parameter_value; end if;
  if length(remark)>1000 then raise invalid_parameter_value using message='Catatan paling panjang 1000 huruf.'; end if;

  if action='save' then
    if item.stage='Menang' then raise invalid_parameter_value using message='Mitra ini sedang menunggu konfirmasi manager.'; end if;
    amount := nullif(payload->>'value','')::numeric;
    if coalesce(length(btrim(payload->>'name')),0) not between 1 and 200 then raise invalid_parameter_value using message='Isi nama mitra.'; end if;
    if amount<0 or amount>=100000000000000 or amount<>round(amount,2) then raise invalid_parameter_value using message='Periksa perkiraan nilai.'; end if;
    if manager then
      select * into person from runtut_private.work_person(w,coalesce(nullif(payload->>'pic','')::uuid,actor));
    elsif item.id is not null then
      select item.pic_profile_id as profile_id,item.pic_user_id as user_id into person;
    else
      select * into person from runtut_private.work_person(w,actor);
    end if;
    if item.id is null then
      target := coalesce(payload->>'stage','Prospek');
      if not target=any(open_stages) then raise invalid_parameter_value using message='Pilih tahap awal.'; end if;
      insert into runtut_private.partner_deals(workspace_id,name,partner_type,contact,channel,stage,value,next_step,next_on,note,pic_user_id,pic_profile_id,created_by)
      values(w,btrim(payload->>'name'),nullif(btrim(payload->>'partner_type'),''),nullif(btrim(payload->>'contact'),''),nullif(btrim(payload->>'channel'),''),
        target,amount,nullif(btrim(payload->>'next_step'),''),nullif(payload->>'next_on','')::date,nullif(btrim(payload->>'note'),''),
        person.user_id,person.profile_id,actor) returning id into deal;
      insert into runtut_private.partner_deal_log(workspace_id,deal_id,actor_id,to_stage) values(w,deal,actor,target);
    else
      update runtut_private.partner_deals set name=btrim(payload->>'name'),partner_type=nullif(btrim(payload->>'partner_type'),''),
        contact=nullif(btrim(payload->>'contact'),''),channel=nullif(btrim(payload->>'channel'),''),value=amount,
        next_step=nullif(btrim(payload->>'next_step'),''),next_on=nullif(payload->>'next_on','')::date,note=nullif(btrim(payload->>'note'),''),
        pic_user_id=person.user_id,pic_profile_id=person.profile_id,revision=revision+1 where workspace_id=w and id=deal;
    end if;

  elsif action='progress' then
    target := payload->>'stage';
    if target is null or not target=any(open_stages) then raise invalid_parameter_value using message='Pilih tahap.'; end if;
    -- Closing yang menunggu konfirmasi hanya bisa dikembalikan manager, dengan alasan.
    if item.stage='Menang' then
      if not registrar then raise insufficient_privilege using message='Mitra ini sedang menunggu konfirmasi manager.'; end if;
      if remark is null then raise invalid_parameter_value using message='Isi alasan pengembalian.'; end if;
    end if;
    update runtut_private.partner_deals set stage=target,closed_at=null,lost_reason=null,partner_id=null,partner_name=null,payers='{}',
      contract_kind=null,contract_number=null,contract_starts_on=null,contract_ends_on=null,
      next_step=case when payload ? 'next_step' then nullif(btrim(payload->>'next_step'),'') else next_step end,
      next_on=case when payload ? 'next_on' then nullif(payload->>'next_on','')::date else next_on end,
      revision=revision+1 where workspace_id=w and id=deal;
    if target<>item.stage or remark is not null then
      insert into runtut_private.partner_deal_log(workspace_id,deal_id,actor_id,from_stage,to_stage,note) values(w,deal,actor,item.stage,target,remark);
    end if;

  elsif action='lose' then
    if item.stage in ('Menang','Kalah') then raise invalid_parameter_value using message='Mitra ini sudah ditutup.'; end if;
    if coalesce(length(btrim(payload->>'lost_reason')),0) not between 1 and 500 then raise invalid_parameter_value using message='Isi alasan kalah.'; end if;
    update runtut_private.partner_deals set stage='Kalah',lost_reason=btrim(payload->>'lost_reason'),closed_at=now(),next_step=null,next_on=null,
      revision=revision+1 where workspace_id=w and id=deal;
    insert into runtut_private.partner_deal_log(workspace_id,deal_id,actor_id,from_stage,to_stage,note)
      values(w,deal,actor,item.stage,'Kalah',btrim(payload->>'lost_reason'));

  elsif action='win' then
    if item.stage='Kalah' then raise invalid_parameter_value using message='Buka lagi mitra ini sebelum ditandai menang.'; end if;
    chosen_name := btrim(regexp_replace(coalesce(payload->>'partner_name',''),'[[:space:]]+',' ','g'));
    if length(chosen_name) not between 1 and 200 then raise invalid_parameter_value using message='Pilih atau isi nama mitra.'; end if;
    select * into chosen from runtut_private.partners a where a.workspace_id=w and a.name_key=runtut_private.payer_reference_key(chosen_name);
    paid := runtut_private.partner_payer_names(w,payload->'payers');
    if cardinality(paid)=0 then raise invalid_parameter_value using message='Pilih minimal satu penjamin.'; end if;
    if coalesce(payload->>'contract_kind','') not in ('PKS','MoU','Perpanjangan','Adendum') or coalesce(length(btrim(payload->>'contract_number')),0) not between 1 and 160
      or nullif(payload->>'contract_starts_on','') is null or nullif(payload->>'contract_ends_on','') is null then
      raise invalid_parameter_value using message='Lengkapi jenis, nomor, dan masa berlaku dokumen.';
    end if;
    if (payload->>'contract_ends_on')::date<(payload->>'contract_starts_on')::date then
      raise invalid_parameter_value using message='Tanggal berakhir harus sama dengan atau setelah tanggal mulai.';
    end if;
    update runtut_private.partner_deals set stage='Menang',closed_at=coalesce(closed_at,now()),next_step=null,next_on=null,
      partner_id=chosen.id,partner_name=coalesce(chosen.name,chosen_name),payers=paid,contract_kind=payload->>'contract_kind',contract_number=btrim(payload->>'contract_number'),
      contract_starts_on=(payload->>'contract_starts_on')::date,contract_ends_on=(payload->>'contract_ends_on')::date,
      revision=revision+1 where workspace_id=w and id=deal;
    if item.stage<>'Menang' or remark is not null then
      insert into runtut_private.partner_deal_log(workspace_id,deal_id,actor_id,from_stage,to_stage,note) values(w,deal,actor,item.stage,'Menang',remark);
    end if;
    -- Mitra baru atau milik PIC lain menunggu konfirmasi manager. PIC mitranya sendiri langsung tersambung.
    if registrar or runtut_private.partner_writable(w,chosen.id) then
      select * into item from runtut_private.partner_deals where workspace_id=w and id=deal;
      if chosen.id is null then
        insert into runtut_private.partners(workspace_id,name,partner_type,contact,channel,pic_user_id,pic_profile_id,created_by)
          values(w,chosen_name,item.partner_type,item.contact,item.channel,item.pic_user_id,item.pic_profile_id,actor) returning * into chosen;
        -- Group SIMRS bernama sama langsung dikenali sebagai mitra ini.
        if not exists(select 1 from runtut_private.partner_groups g where g.workspace_id=w and g.group_key=chosen.name_key and g.partner_id is not null) then
          perform runtut_private.partner_link(w,array[chosen.name_key],chosen.id);
          update runtut_private.partner_groups g set group_name=chosen.name where g.workspace_id=w and g.group_key=chosen.name_key and g.group_name=g.group_key;
        end if;
      else
        update runtut_private.partners a set contact=coalesce(a.contact,item.contact),channel=coalesce(a.channel,item.channel),
          partner_type=coalesce(a.partner_type,item.partner_type),
          pic_user_id=case when coalesce(a.pic_user_id,a.pic_profile_id) is null then item.pic_user_id else a.pic_user_id end,
          pic_profile_id=case when coalesce(a.pic_user_id,a.pic_profile_id) is null then item.pic_profile_id else a.pic_profile_id end,
          revision=a.revision+1 where a.workspace_id=w and a.id=chosen.id;
      end if;
      update runtut_private.partner_deals set partner_id=chosen.id,synced_at=now(),synced_by=actor where workspace_id=w and id=deal;
      insert into runtut_private.partner_payers(workspace_id,partner_id,payer_key,payer_name)
        select w,chosen.id,runtut_private.payer_reference_key(x),x from unnest(paid) x on conflict do nothing;
      insert into runtut_private.partner_activity(workspace_id,partner_id,actor_id,kind,occurred_on,summary,created_at)
        select w,chosen.id,l.actor_id,'Pipeline',(l.created_at at time zone 'Asia/Jakarta')::date,
          case when l.from_stage is null then 'Masuk pipeline di tahap '||l.to_stage when l.from_stage=l.to_stage then 'Tahap '||l.to_stage
            else l.from_stage||' ke '||l.to_stage end||coalesce(': '||l.note,''),l.created_at
        from runtut_private.partner_deal_log l where l.workspace_id=w and l.deal_id=deal order by l.id;
      insert into runtut_private.partner_contracts(workspace_id,partner_id,actor_id,kind,number,starts_on,ends_on,notes)
      values(w,chosen.id,actor,item.contract_kind,item.contract_number,item.contract_starts_on,item.contract_ends_on,'Dari Pipeline Mitra: '||item.name);
      return jsonb_build_object('id',deal,'synced',true);
    end if;
    return jsonb_build_object('id',deal,'synced',false);

  elsif action='delete' then
    if not (manager or item.created_by=actor) then raise insufficient_privilege using message='Mitra hanya bisa dihapus oleh pencatatnya atau manager.'; end if;
    delete from runtut_private.partner_deals where workspace_id=w and id=deal;
  else raise invalid_parameter_value;
  end if;
  return to_jsonb(deal);
end;
$$;

create or replace function public.runtut_work_approvals(w uuid, state text) returns jsonb
language plpgsql stable security definer set search_path='' as $$
declare actor uuid := auth.uid(); manager boolean; registrar boolean;
begin
  perform runtut_private.rbac_require(w,'approvals');
  if state is null or state not in ('pending','approved','rejected') then raise invalid_parameter_value; end if;
  if not runtut_private.rbac_allowed(w,'space') then return jsonb_build_object('manager',false,'registrar',false,'plans','[]'::jsonb,'deals','[]'::jsonb); end if;
  manager := runtut_private.work_manager(w);
  registrar := manager and runtut_private.rbac_allowed(w,'crm');
  return jsonb_build_object('manager',manager,'registrar',registrar,
    'plans',coalesce((select jsonb_agg(to_jsonb(q) order by q.reviewed_at desc nulls first,q.starts_on,q.id) from (
      select t.id,t.kind,t.name,t.status,t.starts_on,t.ends_on,t.budget,t.place,t.note,t.review_note,t.reviewed_at,t.revision,
        runtut_private.work_person_name(w,t.created_by,null) as creator_name
      from runtut_private.touchpoint_references t
      where t.workspace_id=w and t.created_by is not null and (t.created_by is distinct from t.reviewed_by)
        and case when manager then case state when 'pending' then t.status='diajukan' when 'rejected' then t.status='ditolak'
            else t.status in ('disetujui','selesai') and t.reviewed_at is not null end
          else t.created_by=actor and t.status<>'dibatalkan' end
      order by t.reviewed_at desc nulls first,t.id limit 100) q),'[]'::jsonb),
    'deals',case when state='rejected' and manager then '[]'::jsonb else coalesce((select jsonb_agg(to_jsonb(q) order by q.closed_at desc,q.id) from (
      select d.id,d.name,d.value,d.partner_name,d.payers,exists(select 1 from runtut_private.partners a where a.workspace_id=w and a.name_key=runtut_private.payer_reference_key(d.partner_name)) as known,
        d.contract_kind,d.contract_number,d.contract_starts_on,d.contract_ends_on,
        d.closed_at,d.synced_at,d.revision,runtut_private.work_person_name(w,d.pic_user_id,d.pic_profile_id) as pic_name
      from runtut_private.partner_deals d
      where d.workspace_id=w and d.stage='Menang'
        and case when manager then (state='pending' and d.synced_at is null) or (state='approved' and d.synced_at is not null)
          else d.created_by=actor or runtut_private.work_is_me(w,d.pic_user_id,d.pic_profile_id) end
      order by d.closed_at desc,d.id limit 100) q),'[]'::jsonb) end);
end;
$$;

revoke all on function runtut_private.partner_writable(uuid,uuid), runtut_private.partner_payer_names(uuid,jsonb) from public, anon, authenticated;
revoke all on function public.runtut_partner_crm(uuid,text,jsonb) from public, anon;
grant execute on function public.runtut_partner_crm(uuid,text,jsonb) to authenticated;

do $patch$
declare change record; definition text;
begin
  for change in select * from (values
    ('public.runtut_partners(uuid,text,jsonb)', '  elsif action=''delete'' then
', '  elsif action=''delete'' then
    if exists(select 1 from runtut_private.partner_contracts c where c.workspace_id=w and c.partner_id=partner)
      or exists(select 1 from runtut_private.partner_deals d where d.workspace_id=w and d.partner_id=partner) then
      raise invalid_parameter_value using message=''Mitra yang punya kontrak atau closing tidak bisa dihapus.''; end if;
'),
    ('runtut_private.analytics_sources()', '    (''procedure_refs'',',
      '    (''partner_contracts'', ''Kontrak Mitra'', ''runtut_private.partner_contracts s join runtut_private.partners p on p.workspace_id=s.workspace_id and p.id=s.partner_id'', ''crm'', ''s.starts_on'', ''exists(select 1 from public.hospitalops_workspace_members om where om.workspace_id=$1 and om.user_id=auth.uid() and om.role=owner)'', ''[["month", "Bulan", "to_char(s.starts_on, YYYY-MM)"], ["kind", "Jenis kontrak", "s.kind"], ["partner", "Mitra", "p.name"], ["type", "Tipe mitra", "p.partner_type"], ["status", "Status", "case when s.starts_on>current_date then Terjadwal when s.ends_on<current_date then Berakhir else Aktif end"]]''::jsonb, ''[["count", "Jumlah data", "", false]]''::jsonb),
    (''procedure_refs'',')
  ) changes(fn,old_text,new_text) loop
    definition := pg_get_functiondef(change.fn::regprocedure);
    if length(definition)-length(replace(definition,change.old_text,'')) <> length(change.old_text) then
      raise exception 'Bagian yang diubah di % tidak ditemukan tepat satu kali',change.fn;
    end if;
    execute replace(definition,change.old_text,change.new_text);
  end loop;
end $patch$;

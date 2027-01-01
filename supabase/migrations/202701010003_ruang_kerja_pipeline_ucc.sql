-- Ruang Kerja tahap 2: Pipeline Mitra yang tersambung ke CRM Penjamin, Teman UCC Saya, dan satu halaman Approval.

create table runtut_private.partner_deals (
  workspace_id uuid not null references public.hospitalops_workspaces(id) on delete cascade,
  id uuid not null default gen_random_uuid(),
  name text not null check (length(btrim(name)) between 1 and 200),
  partner_type text check (length(partner_type)<=120),
  contact text check (length(contact)<=160),
  channel text check (length(channel)<=160),
  stage text not null default 'Prospek' check (stage in ('Prospek','Kualifikasi','Proposal','Negosiasi','Menang','Kalah')),
  value numeric(16,2) check (value>=0 and value<>'NaN'::numeric),
  next_step text check (length(next_step)<=300),
  next_on date,
  note text check (length(note)<=2000),
  lost_reason text check (length(lost_reason)<=500),
  pic_user_id uuid,
  pic_profile_id uuid,
  created_by uuid not null,
  created_at timestamptz not null default now(),
  closed_at timestamptz,
  -- Data closing. payer_key kosong berarti penjamin baru yang akan didaftarkan saat disambungkan.
  payer_key text,
  payer_name text check (length(btrim(payer_name)) between 1 and 250),
  payer_type text check (length(btrim(payer_type)) between 1 and 120),
  contract_kind text check (contract_kind in ('PKS','MoU','Perpanjangan','Adendum')),
  contract_number text check (length(btrim(contract_number)) between 1 and 160),
  contract_starts_on date,
  contract_ends_on date,
  synced_at timestamptz,
  synced_by uuid,
  revision integer not null default 0,
  primary key (workspace_id,id),
  check (pic_user_id is not null or pic_profile_id is not null),
  check ((stage in ('Menang','Kalah')) = (closed_at is not null)),
  check ((stage='Kalah') = (lost_reason is not null)),
  check ((stage='Menang') = (payer_name is not null)),
  check (stage<>'Menang' or (contract_kind is not null and contract_number is not null and contract_starts_on is not null
    and contract_ends_on>=contract_starts_on and (payer_key is not null or payer_type is not null))),
  check (synced_at is null or (stage='Menang' and payer_key is not null)),
  foreign key (workspace_id,pic_profile_id) references runtut_private.team_pic_profiles(workspace_id,id)
);
create index partner_deals_profile on runtut_private.partner_deals(workspace_id,pic_profile_id);

create table runtut_private.partner_deal_log (
  id bigint generated always as identity primary key,
  workspace_id uuid not null,
  deal_id uuid not null,
  actor_id uuid not null,
  from_stage text,
  to_stage text not null,
  note text check (length(note)<=1000),
  created_at timestamptz not null default now(),
  foreign key (workspace_id,deal_id) references runtut_private.partner_deals(workspace_id,id) on delete cascade
);
create index partner_deal_log_deal on runtut_private.partner_deal_log(workspace_id,deal_id,id);

alter table runtut_private.partner_deals enable row level security;
alter table runtut_private.partner_deal_log enable row level security;
revoke all on runtut_private.partner_deals, runtut_private.partner_deal_log from public, anon, authenticated;

-- Riwayat pipeline masuk ke Jejak Relasi di CRM.
alter table runtut_private.payer_crm_activity drop constraint payer_crm_activity_kind_check,
  add constraint payer_crm_activity_kind_check check (kind in ('Telepon','WhatsApp','Kunjungan','Rapat','Email','Pipeline'));

-- Aturan akses sama dengan CRM Penjamin: pemilik workspace, atau PIC Utama dari tipe penjaminnya.
create function runtut_private.crm_writable(w uuid, payer text) returns boolean
language sql stable set search_path='' as $$
  select runtut_private.rbac_allowed(w,'crm') and exists(
    select 1 from public.hospitalops_payer_references p
    join public.hospitalops_workspace_members m on m.workspace_id=p.workspace_id and m.user_id=auth.uid()
    left join public.hospitalops_payer_type_pic_references t
      on t.workspace_id=p.workspace_id and t.name_key=runtut_private.payer_reference_key(p.payer_type)
    where p.workspace_id=w and p.payer_key=payer and (m.role='owner' or t.pic_user_id=auth.uid()));
$$;

create function public.runtut_partner_deals(w uuid, action text, payload jsonb default '{}'::jsonb) returns jsonb
language plpgsql security definer set search_path='' as $$
declare
  actor uuid := auth.uid(); manager boolean; boss boolean; registrar boolean; item runtut_private.partner_deals; person record;
  deal uuid := nullif(payload->>'id','')::uuid; mine boolean; amount numeric; target text; remark text := nullif(btrim(payload->>'log_note'),'');
  chosen text; chosen_name text; chosen_type text; term text; open_stages constant text[] := array['Prospek','Kualifikasi','Proposal','Negosiasi'];
begin
  perform runtut_private.rbac_require(w,'space');
  manager := runtut_private.work_manager(w);
  select m.role='owner' into boss from public.hospitalops_workspace_members m where m.workspace_id=w and m.user_id=actor;
  registrar := boss and runtut_private.rbac_allowed(w,'references') and runtut_private.rbac_allowed(w,'crm');

  if action='list' then
    return jsonb_build_object('manager',manager,'registrar',registrar,
      'people',case when manager then runtut_private.work_people(w) else '[]'::jsonb end,
      'types',coalesce((select jsonb_agg(x.payer_type order by x.payer_type) from (
        select distinct p.payer_type from public.hospitalops_payer_references p where p.workspace_id=w) x),'[]'::jsonb),
      'items',coalesce((select jsonb_agg(jsonb_build_object(
          'id',d.id,'name',d.name,'partner_type',d.partner_type,'contact',d.contact,'channel',d.channel,'stage',d.stage,'value',d.value,
          'next_step',d.next_step,'next_on',d.next_on,'note',d.note,'lost_reason',d.lost_reason,'revision',d.revision,
          'pic',coalesce(d.pic_profile_id,d.pic_user_id),'pic_name',runtut_private.work_person_name(w,d.pic_user_id,d.pic_profile_id),
          'closed_at',d.closed_at,'payer_key',d.payer_key,'payer_name',d.payer_name,'payer_type',d.payer_type,
          'contract_kind',d.contract_kind,'contract_number',d.contract_number,'contract_starts_on',d.contract_starts_on,
          'contract_ends_on',d.contract_ends_on,'synced',d.synced_at is not null,
          'crm_open',d.synced_at is not null and runtut_private.crm_writable(w,d.payer_key),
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

  if deal is not null then
    select * into item from runtut_private.partner_deals where workspace_id=w and id=deal for update;
    mine := item.created_by=actor or runtut_private.work_is_me(w,item.pic_user_id,item.pic_profile_id);
    if item.id is null or not (manager or mine) then raise sqlstate 'PT404' using message='Mitra tidak ditemukan.'; end if;
    if (payload->>'revision')::integer is distinct from item.revision then
      raise sqlstate 'PT409' using message='Data mitra sudah diubah orang lain. Muat ulang lalu coba lagi.';
    end if;
    if item.synced_at is not null then raise invalid_parameter_value using message='Mitra ini sudah masuk CRM Penjamin. Lanjutkan dari sana.'; end if;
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
    update runtut_private.partner_deals set stage=target,closed_at=null,lost_reason=null,payer_key=null,payer_name=null,payer_type=null,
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
    chosen_name := btrim(regexp_replace(coalesce(payload->>'payer_name',''),'[[:space:]]+',' ','g'));
    chosen_type := nullif(btrim(payload->>'payer_type'),'');
    if length(chosen_name) not between 1 and 250 then raise invalid_parameter_value using message='Pilih atau isi nama penjamin.'; end if;
    select p.payer_key,p.payer_name,p.payer_type into chosen,chosen_name,chosen_type from (select 1) one
      left join public.hospitalops_payer_references p on p.workspace_id=w and p.payer_key=runtut_private.payer_reference_key(chosen_name);
    if chosen is null then
      chosen_name := btrim(regexp_replace(payload->>'payer_name','[[:space:]]+',' ','g')); chosen_type := nullif(btrim(payload->>'payer_type'),'');
      if coalesce(length(chosen_type),0) not between 1 and 120 then raise invalid_parameter_value using message='Pilih tipe untuk penjamin baru.'; end if;
    end if;
    if coalesce(payload->>'contract_kind','') not in ('PKS','MoU','Perpanjangan','Adendum') or coalesce(length(btrim(payload->>'contract_number')),0) not between 1 and 160
      or nullif(payload->>'contract_starts_on','') is null or nullif(payload->>'contract_ends_on','') is null then
      raise invalid_parameter_value using message='Lengkapi jenis, nomor, dan masa berlaku dokumen.';
    end if;
    if (payload->>'contract_ends_on')::date<(payload->>'contract_starts_on')::date then
      raise invalid_parameter_value using message='Tanggal berakhir harus sama dengan atau setelah tanggal mulai.';
    end if;
    update runtut_private.partner_deals set stage='Menang',closed_at=coalesce(closed_at,now()),next_step=null,next_on=null,
      payer_key=chosen,payer_name=chosen_name,payer_type=chosen_type,contract_kind=payload->>'contract_kind',contract_number=btrim(payload->>'contract_number'),
      contract_starts_on=(payload->>'contract_starts_on')::date,contract_ends_on=(payload->>'contract_ends_on')::date,
      revision=revision+1 where workspace_id=w and id=deal;
    if item.stage<>'Menang' or remark is not null then
      insert into runtut_private.partner_deal_log(workspace_id,deal_id,actor_id,from_stage,to_stage,note) values(w,deal,actor,item.stage,'Menang',remark);
    end if;
    -- Penjamin baru didaftarkan manager. Penjamin terdaftar langsung tersambung bila pengguna memang PIC-nya di CRM.
    if (chosen is null and registrar) or (chosen is not null and runtut_private.crm_writable(w,chosen)) then
      if chosen is null then
        begin
          chosen := public.hospitalops_save_payer_reference(w,null,chosen_name,chosen_type,false,null);
        exception when unique_violation then
          raise sqlstate 'PT409' using message='Penjamin ini baru saja didaftarkan. Coba lagi.';
        end;
      end if;
      update runtut_private.partner_deals set payer_key=chosen,synced_at=now(),synced_by=actor where workspace_id=w and id=deal returning * into item;
      if item.contact is not null or item.channel is not null then
        insert into runtut_private.payer_crm_profiles as c(workspace_id,payer_key,contact,channel) values(w,chosen,item.contact,item.channel)
        on conflict(workspace_id,payer_key) do update set contact=coalesce(c.contact,excluded.contact),channel=coalesce(c.channel,excluded.channel);
      end if;
      insert into runtut_private.payer_crm_activity(workspace_id,payer_key,actor_id,kind,occurred_on,summary,created_at)
        select w,chosen,l.actor_id,'Pipeline',(l.created_at at time zone 'Asia/Jakarta')::date,
          case when l.from_stage is null then 'Masuk pipeline di tahap '||l.to_stage when l.from_stage=l.to_stage then 'Tahap '||l.to_stage
            else l.from_stage||' ke '||l.to_stage end||coalesce(': '||l.note,''),l.created_at
        from runtut_private.partner_deal_log l where l.workspace_id=w and l.deal_id=deal order by l.id;
      insert into runtut_private.payer_crm_contracts(workspace_id,payer_key,actor_id,kind,number,starts_on,ends_on,notes)
      values(w,chosen,actor,item.contract_kind,item.contract_number,item.contract_starts_on,item.contract_ends_on,'Dari Pipeline Mitra: '||item.name);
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

-- Teman UCC Saya. as_pic menandai pengajuan dari Ruang Kerja: setelah disetujui, pengaju menjadi PIC-nya.
alter table runtut_private.ucc_requests add column as_pic boolean not null default false;

create function runtut_private.ucc_assign(w uuid, affiliate text, choice uuid) returns void
language plpgsql set search_path='' as $$
declare person record; found_row public.hospitalops_ucc_affiliates; label text;
begin
  perform runtut_private.rbac_require(w,'references');
  select * into person from runtut_private.work_person(w,choice);
  label := left(runtut_private.work_person_name(w,person.user_id,person.profile_id),120);
  select * into found_row from public.hospitalops_ucc_affiliates a
    where a.workspace_id=w and a.name_key=runtut_private.payer_reference_key(affiliate) for update;
  if found_row.id is null then
    insert into public.hospitalops_ucc_affiliates(workspace_id,affiliate_name,pic_name,pic_user_id,pic_profile_id)
      values(w,btrim(affiliate),label,person.user_id,person.profile_id);
  elsif found_row.pic_name is null and found_row.pic_user_id is null and found_row.pic_profile_id is null then
    update public.hospitalops_ucc_affiliates set pic_name=label,pic_user_id=person.user_id,pic_profile_id=person.profile_id where id=found_row.id;
  elsif found_row.pic_user_id is distinct from person.user_id or found_row.pic_profile_id is distinct from person.profile_id then
    raise invalid_parameter_value using message='Teman UCC ini sudah punya PIC lain.';
  end if;
end;
$$;

create function public.runtut_my_ucc(w uuid, action text, payload jsonb default '{}'::jsonb) returns jsonb
language plpgsql security definer set search_path='' as $$
declare actor uuid := auth.uid(); direct boolean; label text; known public.hospitalops_ucc_affiliates;
begin
  perform runtut_private.rbac_require(w,'space');
  direct := runtut_private.rbac_allowed(w,'references');
  if action='list' then
    return jsonb_build_object('direct',direct,
      'items',coalesce((select jsonb_agg(jsonb_build_object('id',a.id,'name',a.affiliate_name,'visits',v.total,'last_on',v.last_on) order by a.affiliate_name,a.id)
        from public.hospitalops_ucc_affiliates a
        cross join lateral (select count(*) as total,max(coalesce(x.discharged_on,x.admitted_on)) as last_on
          from public.hospitalops_patient_visits x where x.workspace_id=w and x.ucc_affiliate_id=a.id) v
        where a.workspace_id=w and runtut_private.work_is_me(w,a.pic_user_id,a.pic_profile_id)),'[]'::jsonb),
      'requests',coalesce((select jsonb_agg(jsonb_build_object('id',r.id,'name',r.affiliate_name,'status',r.status,'requested_at',r.requested_at,
          'reviewed_at',r.reviewed_at) order by r.requested_at desc,r.id)
        from runtut_private.ucc_requests r where r.workspace_id=w and r.requester_id=actor and r.as_pic
          and (r.status='pending' or (r.status='rejected' and r.reviewed_at>now()-interval '90 days'))),'[]'::jsonb));
  elsif action='add' then
    label := btrim(regexp_replace(coalesce(payload->>'name',''),'[[:space:]]+',' ','g'));
    if length(label) not between 1 and 200 then raise invalid_parameter_value using message='Isi nama Teman UCC.'; end if;
    select * into known from public.hospitalops_ucc_affiliates a where a.workspace_id=w and a.name_key=runtut_private.payer_reference_key(label);
    if runtut_private.work_is_me(w,known.pic_user_id,known.pic_profile_id) then
      raise invalid_parameter_value using message='Teman UCC ini sudah ada di daftarmu.';
    elsif known.pic_name is not null or known.pic_user_id is not null or known.pic_profile_id is not null then
      raise invalid_parameter_value using message='Teman UCC ini sudah punya PIC lain.';
    end if;
    if direct then
      perform runtut_private.ucc_assign(w,label,actor);
      return jsonb_build_object('added',true);
    end if;
    begin
      insert into runtut_private.ucc_requests(workspace_id,requester_id,affiliate_name,as_pic) values(w,actor,coalesce(known.affiliate_name,label),true);
    exception when unique_violation then
      raise invalid_parameter_value using message='Nama ini sedang menunggu persetujuan manager.';
    end;
    return jsonb_build_object('added',false);
  elsif action='cancel' then
    delete from runtut_private.ucc_requests r where r.workspace_id=w and r.id=(payload->>'id')::uuid and r.requester_id=actor and r.as_pic and r.status='pending';
    if not found then raise sqlstate 'PT409' using message='Pengajuan ini sudah diproses.'; end if;
    return 'true'::jsonb;
  end if;
  raise invalid_parameter_value;
end;
$$;

-- Event, campaign, dan closing pipeline yang perlu keputusan, untuk halaman Approval.
create function public.runtut_work_approvals(w uuid, state text) returns jsonb
language plpgsql stable security definer set search_path='' as $$
declare actor uuid := auth.uid(); manager boolean; registrar boolean;
begin
  perform runtut_private.rbac_require(w,'approvals');
  if state is null or state not in ('pending','approved','rejected') then raise invalid_parameter_value; end if;
  if not runtut_private.rbac_allowed(w,'space') then return jsonb_build_object('manager',false,'registrar',false,'plans','[]'::jsonb,'deals','[]'::jsonb); end if;
  manager := runtut_private.work_manager(w);
  registrar := runtut_private.rbac_allowed(w,'references') and runtut_private.rbac_allowed(w,'crm');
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
      select d.id,d.name,d.value,d.payer_key,d.payer_name,d.payer_type,d.contract_kind,d.contract_number,d.contract_starts_on,d.contract_ends_on,
        d.closed_at,d.synced_at,d.revision,runtut_private.work_person_name(w,d.pic_user_id,d.pic_profile_id) as pic_name
      from runtut_private.partner_deals d
      where d.workspace_id=w and d.stage='Menang'
        and case when manager then (state='pending' and d.synced_at is null) or (state='approved' and d.synced_at is not null)
          else d.created_by=actor or runtut_private.work_is_me(w,d.pic_user_id,d.pic_profile_id) end
      order by d.closed_at desc,d.id limit 100) q),'[]'::jsonb) end);
end;
$$;

revoke all on function runtut_private.crm_writable(uuid,text), runtut_private.ucc_assign(uuid,text,uuid) from public, anon, authenticated;
revoke all on function public.runtut_partner_deals(uuid,text,jsonb), public.runtut_my_ucc(uuid,text,jsonb), public.runtut_work_approvals(uuid,text) from public, anon;
grant execute on function public.runtut_partner_deals(uuid,text,jsonb), public.runtut_my_ucc(uuid,text,jsonb), public.runtut_work_approvals(uuid,text) to authenticated;

-- Persetujuan Teman UCC yang sudah ada juga menangani pengajuan dari Ruang Kerja. Sisa fungsinya dipertahankan.
do $patch$
declare change record; definition text;
begin
  for change in select * from (values
    ('select r.id,r.affiliate_name,r.status,', 'select r.id,r.affiliate_name,r.as_pic,r.status,'),
    (' if approve then', ' if approve and item.as_pic then
   perform runtut_private.ucc_assign(w,item.affiliate_name,item.requester_id);
  elsif approve then')
  ) changes(old_text,new_text) loop
    definition := pg_get_functiondef('public.hospitalops_approval_requests'::regproc);
    if length(definition)-length(replace(definition,change.old_text,'')) <> length(change.old_text) then
      raise exception 'Bagian yang diubah di hospitalops_approval_requests tidak ditemukan tepat satu kali';
    end if;
    execute replace(definition,change.old_text,change.new_text);
  end loop;
end $patch$;

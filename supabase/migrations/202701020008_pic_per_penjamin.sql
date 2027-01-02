-- PIC khusus per penjamin. Penjamin yang tidak tercatat di sini tetap ikut PIC tipenya.
create table public.runtut_payer_pics (
  workspace_id uuid not null,
  payer_key text not null,
  pic_name text check (length(btrim(pic_name)) between 1 and 120),
  pic_user_id uuid,
  pic_profile_id uuid,
  primary key (workspace_id,payer_key),
  foreign key (workspace_id,payer_key) references public.hospitalops_payer_references(workspace_id,payer_key) on delete cascade,
  foreign key (workspace_id,pic_user_id) references public.hospitalops_workspace_members(workspace_id,user_id) on delete set null (pic_user_id),
  foreign key (workspace_id,pic_profile_id) references runtut_private.team_pic_profiles(workspace_id,id)
);
create index runtut_payer_pics_profile on public.runtut_payer_pics(workspace_id,pic_profile_id);
create index runtut_payer_pics_user on public.runtut_payer_pics(workspace_id,pic_user_id);
alter table public.runtut_payer_pics enable row level security;
revoke all on public.runtut_payer_pics from public, anon, authenticated;
grant select on public.runtut_payer_pics to authenticated;
create policy payer_pics_manager on public.runtut_payer_pics for select to authenticated using (
  workspace_id in (select m.workspace_id from public.hospitalops_workspace_members m
    where m.user_id=(select auth.uid()) and m.role='owner' and runtut_private.rbac_allowed(m.workspace_id,'references')));

-- PIC yang berlaku untuk tiap penjamin: khusus dulu, lalu tipe. own menandai PIC khusus.
create view runtut_private.payer_pics as
  select p.workspace_id,p.payer_key,o.payer_key is not null as own,
    case when o.payer_key is not null then o.pic_name else t.pic_name end as pic_name,
    case when o.payer_key is not null then o.pic_user_id else t.pic_user_id end as pic_user_id,
    case when o.payer_key is not null then o.pic_profile_id else t.pic_profile_id end as pic_profile_id
  from public.hospitalops_payer_references p
  left join public.runtut_payer_pics o on o.workspace_id=p.workspace_id and o.payer_key=p.payer_key
  left join public.hospitalops_payer_type_pic_references t on t.workspace_id=p.workspace_id and t.name_key=runtut_private.payer_reference_key(p.payer_type);
revoke all on runtut_private.payer_pics from public, anon, authenticated;

-- Semua tempat yang membaca PIC tipe sekarang membaca PIC yang berlaku. Isi lainnya tidak diubah.
do $patch$
declare item record; definition text; changed text; found integer;
  pattern constant text := 'public\.hospitalops_payer_type_pic_references t\s+on t\.workspace_id=([ps])\.workspace_id\s+and t\.name_key=runtut_private\.payer_reference_key\(p\.payer_type\)';
begin
  for item in select * from (values ('public','hospitalops_payer_crm',3),('runtut_private','analytics_sources',2),('runtut_private','contribution_visits',1),
    ('runtut_private','crm_accounts',1),('runtut_private','crm_writable',1),('runtut_private','visit_pic',1)) x(ns,fn,total) loop
    select pg_get_functiondef(p.oid) into strict definition from pg_proc p join pg_namespace n on n.oid=p.pronamespace where n.nspname=item.ns and p.proname=item.fn;
    select count(*) into found from regexp_matches(definition,pattern,'g');
    if found<>item.total then raise exception '% berubah dari yang diharapkan',item.fn; end if;
    changed := regexp_replace(definition,pattern,'runtut_private.payer_pics t on t.workspace_id=\1.workspace_id and t.payer_key=p.payer_key','g');
    execute changed;
  end loop;

  for item in select * from (values
    ('visit_pic','select t.pic_user_id,t.pic_name,''tipe_penjamin'',3','select t.pic_user_id,t.pic_name,case when t.own then ''penjamin'' else ''tipe_penjamin'' end,3'),
    ('contribution_visits','select p.payer_key,t.pic_user_id as account','select p.payer_key,t.own,t.pic_user_id as account'),
    ('contribution_visits','when p.payer_key is not null then ''tipe_penjamin''','when p.own then ''penjamin'' when p.payer_key is not null then ''tipe_penjamin'''),
    ('link_team_pic_profile','  update public.hospitalops_ucc_affiliates set',
      '  update public.runtut_payer_pics set pic_user_id=account where workspace_id=w and pic_profile_id=profile;'||chr(10)||'  update public.hospitalops_ucc_affiliates set')
  ) x(fn,before,after) loop
    select pg_get_functiondef(p.oid) into strict definition from pg_proc p where p.pronamespace='runtut_private'::regnamespace and p.proname=item.fn;
    if (length(definition)-length(replace(definition,item.before,'')))/length(item.before)<>1 then raise exception '% berubah dari yang diharapkan',item.fn; end if;
    execute replace(definition,item.before,item.after);
  end loop;
end $patch$;

create or replace function runtut_private.visit_default_pic(target_workspace uuid, payer_name text) returns text
language sql stable set search_path to '' as $$
  select p.pic_name from runtut_private.payer_pics p where p.workspace_id=$1 and p.payer_key=runtut_private.payer_reference_key($2);
$$;

-- scope: null hanya menyimpan nama dan tipe, 'payer' penjamin ini saja, 'type' semua penjamin tipe ini, 'follow' kembali ikut PIC tipe.
create function public.runtut_save_payer_pic(w uuid, payer_key text, payer_name text, payer_type text, scope text, pic_account uuid) returns text
language plpgsql security definer set search_path='' as $$
declare result text; chosen record;
begin
  perform runtut_private.rbac_require(w,'references');
  if scope not in ('payer','type','follow') then raise invalid_parameter_value using message='Pilihan PIC tidak dikenali.'; end if;
  -- Fungsi lama memeriksa akses manager, menyimpan nama dan tipe, serta PIC tipe bila dipilih.
  result := runtut_private.hospitalops_save_payer_pic_account(w,payer_key,payer_name,payer_type,coalesce(scope='type',false),case when scope='type' then pic_account end);
  if scope='payer' then
    select * into chosen from runtut_private.resolve_reference_pic(w,pic_account);
    insert into public.runtut_payer_pics(workspace_id,payer_key,pic_name,pic_user_id,pic_profile_id)
      values(w,result,left(chosen.display_name,120),chosen.user_id,chosen.profile_id)
      on conflict on constraint runtut_payer_pics_pkey do update set pic_name=excluded.pic_name,pic_user_id=excluded.pic_user_id,pic_profile_id=excluded.pic_profile_id;
  elsif scope in ('type','follow') then
    delete from public.runtut_payer_pics o where o.workspace_id=w and o.payer_key=result;
  end if;
  return result;
end;
$$;
revoke all on function public.runtut_save_payer_pic(uuid,text,text,text,text,uuid) from public, anon;
grant execute on function public.runtut_save_payer_pic(uuid,text,text,text,text,uuid) to authenticated;

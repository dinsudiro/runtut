-- Ruang Kerja tahap 4: Rencana Konten. Semua anggota melihat jadwalnya; yang mengubah hanya pembuat, PIC, dan manager.
create table runtut_private.content_plans (
  workspace_id uuid not null references public.hospitalops_workspaces(id) on delete cascade,
  id uuid not null default gen_random_uuid(),
  title text not null check (length(btrim(title)) between 1 and 200),
  publish_on date not null,
  channel text not null check (length(btrim(channel)) between 1 and 60),
  format text not null check (length(btrim(format)) between 1 and 60),
  status text not null default 'Ide' check (status in ('Ide','Dibuat','Siap tayang','Tayang','Batal')),
  link text check (length(link)<=1000 and link ~* '^https?://[^[:space:]]+$'),
  note text check (length(note)<=2000),
  creator_id uuid not null,
  pic_user_id uuid,
  pic_profile_id uuid,
  touchpoint_id uuid,
  history jsonb not null default '[]'::jsonb,
  updated_by uuid not null,
  updated_at timestamptz not null default now(),
  revision integer not null default 0,
  primary key (workspace_id,id),
  check (pic_user_id is not null or pic_profile_id is not null),
  foreign key (workspace_id,pic_profile_id) references runtut_private.team_pic_profiles(workspace_id,id),
  foreign key (workspace_id,touchpoint_id) references runtut_private.touchpoint_references(workspace_id,id)
);
create index content_plans_date on runtut_private.content_plans(workspace_id,publish_on);
create index content_plans_profile on runtut_private.content_plans(workspace_id,pic_profile_id);
create index content_plans_touchpoint on runtut_private.content_plans(workspace_id,touchpoint_id);
alter table runtut_private.content_plans enable row level security;
revoke all on runtut_private.content_plans from public, anon, authenticated;

create function public.runtut_content_plans(w uuid, action text, payload jsonb default '{}'::jsonb) returns jsonb
language plpgsql security definer set search_path='' as $$
declare
  before runtut_private.content_plans; after runtut_private.content_plans; changes text[];
  actor uuid := auth.uid(); manager boolean; item runtut_private.content_plans; person record;
  content uuid := nullif(payload->>'id','')::uuid; campaign uuid := nullif(payload->>'touchpoint_id','')::uuid; url text := nullif(btrim(payload->>'link'),'');
begin
  perform runtut_private.rbac_require(w,'space');
  manager := runtut_private.work_manager(w);

  if action='list' then
    return jsonb_build_object('manager',manager,
      'people',case when manager then runtut_private.work_people(w) else '[]'::jsonb end,
      'plans',coalesce((select jsonb_agg(jsonb_build_object('id',t.id,'name',t.name,'kind',t.kind) order by t.kind,t.name,t.id)
        from runtut_private.touchpoint_references t where t.workspace_id=w and t.status in ('disetujui','selesai')),'[]'::jsonb),
      'items',coalesce((select jsonb_agg(jsonb_build_object(
          'id',c.id,'title',c.title,'publish_on',c.publish_on,'channel',c.channel,'format',c.format,'status',c.status,'link',c.link,'note',c.note,
          'revision',c.revision,'mine',x.mine,'can_edit',manager or x.mine or c.creator_id=actor,'can_delete',manager or c.creator_id=actor,
          'pic',coalesce(c.pic_profile_id,c.pic_user_id),'pic_name',runtut_private.work_person_name(w,c.pic_user_id,c.pic_profile_id),
          'history',coalesce((select jsonb_agg(jsonb_build_object('at',h.e->>'at','by',runtut_private.work_person_name(w,(h.e->>'by')::uuid,null),'what',h.e->>'what') order by h.n desc)
            from jsonb_array_elements(c.history) with ordinality h(e,n) where h.n>jsonb_array_length(c.history)-10),'[]'::jsonb),
          'touchpoint_id',c.touchpoint_id,'touchpoint_name',(select t.name from runtut_private.touchpoint_references t where t.workspace_id=w and t.id=c.touchpoint_id))
        order by c.publish_on desc,c.title,c.id)
        from runtut_private.content_plans c
        cross join lateral (select runtut_private.work_is_me(w,c.pic_user_id,c.pic_profile_id) as mine) x
        -- Konten lebih dari setahun lalu tidak dibawa supaya daftar tetap ringan.
        where c.workspace_id=w and c.publish_on>current_date-366),'[]'::jsonb));
  end if;

  if content is not null then
    select * into item from runtut_private.content_plans where workspace_id=w and id=content for update;
    if not found then raise sqlstate 'PT404' using message='Konten tidak ditemukan.'; end if;
    if not (manager or item.creator_id=actor or runtut_private.work_is_me(w,item.pic_user_id,item.pic_profile_id)) then
      raise insufficient_privilege using message='Konten ini hanya bisa diubah pembuat, PIC, atau manager.';
    end if;
    if (payload->>'revision')::integer is distinct from item.revision then
      raise sqlstate 'PT409' using message='Konten sudah diubah orang lain. Muat ulang lalu coba lagi.';
    end if;
  elsif action<>'save' then raise invalid_parameter_value; end if;

  if action in ('save','publish') and url is not null and (length(url)>1000 or url !~* '^https?://[^[:space:]]+$') then
    raise invalid_parameter_value using message='Link harus diawali https:// dan tanpa spasi.';
  end if;

  if action='save' then
    if coalesce(length(btrim(payload->>'title')),0) not between 1 and 200 or nullif(payload->>'publish_on','') is null
      or coalesce(length(btrim(payload->>'channel')),0) not between 1 and 60 or coalesce(length(btrim(payload->>'format')),0) not between 1 and 60 then
      raise invalid_parameter_value using message='Lengkapi judul, tanggal tayang, kanal, dan format.';
    end if;
    if campaign is not null and campaign is distinct from item.touchpoint_id and not exists(select 1 from runtut_private.touchpoint_references t
      where t.workspace_id=w and t.id=campaign and t.status in ('disetujui','selesai')) then
      raise invalid_parameter_value using message='Pilih event atau campaign yang sudah disetujui.';
    end if;
    -- Anggota merencanakan untuk dirinya sendiri. Hanya manager yang bisa memilih PIC lain.
    if manager then
      select * into person from runtut_private.work_person(w,coalesce(nullif(payload->>'pic','')::uuid,actor));
    elsif item.id is not null then
      select item.pic_profile_id as profile_id,item.pic_user_id as user_id into person;
    else
      select * into person from runtut_private.work_person(w,actor);
    end if;
    if item.id is null then
      insert into runtut_private.content_plans(workspace_id,title,publish_on,channel,format,status,link,note,creator_id,pic_user_id,pic_profile_id,touchpoint_id,updated_by)
      values(w,btrim(payload->>'title'),(payload->>'publish_on')::date,btrim(payload->>'channel'),btrim(payload->>'format'),coalesce(nullif(payload->>'status',''),'Ide'),
        url,nullif(btrim(payload->>'note'),''),actor,person.user_id,person.profile_id,campaign,actor) returning id into content;
    else
      update runtut_private.content_plans set title=btrim(payload->>'title'),publish_on=(payload->>'publish_on')::date,channel=btrim(payload->>'channel'),
        format=btrim(payload->>'format'),status=coalesce(nullif(payload->>'status',''),status),link=url,note=nullif(btrim(payload->>'note'),''),
        pic_user_id=person.user_id,pic_profile_id=person.profile_id,touchpoint_id=campaign,updated_by=actor,updated_at=now(),revision=revision+1
      where workspace_id=w and id=content;
    end if;
  elsif action='status' then
    if nullif(payload->>'status','') is null then raise invalid_parameter_value; end if;
    update runtut_private.content_plans set status=payload->>'status',updated_by=actor,updated_at=now(),revision=revision+1 where workspace_id=w and id=content;
  elsif action='publish' then
    update runtut_private.content_plans set status='Tayang',link=url,updated_by=actor,updated_at=now(),revision=revision+1 where workspace_id=w and id=content;
  elsif action='delete' then
    if not (manager or item.creator_id=actor) then raise insufficient_privilege using message='Konten hanya bisa dihapus pembuat atau manager.'; end if;
    delete from runtut_private.content_plans where workspace_id=w and id=content;
  else raise invalid_parameter_value;
  end if;

  if action<>'delete' then
    before := item;
    select * into after from runtut_private.content_plans where workspace_id=w and id=content;
    changes := case when before.id is null then array['Konten dibuat'] else array_remove(array[
      case when after.status<>before.status then 'Status '||before.status||' ke '||after.status end,
      case when after.publish_on<>before.publish_on then 'Tanggal '||to_char(before.publish_on,'DD-MM-YYYY')||' ke '||to_char(after.publish_on,'DD-MM-YYYY') end,
      case when (after.pic_user_id,after.pic_profile_id) is distinct from (before.pic_user_id,before.pic_profile_id) then 'PIC diganti' end,
      case when after.link is distinct from before.link then 'Link hasil diubah' end,
      case when (after.title,after.channel,after.format,after.note,after.touchpoint_id) is distinct from (before.title,before.channel,before.format,before.note,before.touchpoint_id) then 'Rincian diubah' end],null) end;
    if cardinality(changes)>0 then
      update runtut_private.content_plans set history=history||jsonb_build_object('at',now(),'by',actor,'what',array_to_string(changes,', ')) where workspace_id=w and id=content;
    end if;
  end if;
  return to_jsonb(content);
end;
$$;
revoke all on function public.runtut_content_plans(uuid,text,jsonb) from public, anon;
grant execute on function public.runtut_content_plans(uuid,text,jsonb) to authenticated;

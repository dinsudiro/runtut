-- Kontribusi Saya: pendapatan kunjungan per PIC. Satu kunjungan hanya dihitung untuk satu PIC,
-- dengan urutan yang sama seperti visit_pic: kunjungan, Teman UCC, mitra, lalu tipe penjamin.

create function runtut_private.person_key(w uuid, account uuid, profile uuid, label text) returns text
language sql stable set search_path='' as $$
  select coalesce(profile::text,
    (select p.id::text from runtut_private.team_pic_profiles p where p.workspace_id=w and p.user_id=account order by p.id limit 1),
    account::text,'nama:'||runtut_private.payer_reference_key(nullif(btrim(label),'')));
$$;

create function runtut_private.contribution_visits(w uuid, from_on date, to_on date)
returns table(visit_id bigint, account uuid, person text, person_name text, source text)
language sql stable set search_path='' as $$
  -- Tiap rujukan PIC dicari namanya sekali saja, bukan per kunjungan.
  with affiliates as materialized (
    select a.id,a.pic_user_id as account,runtut_private.person_key(w,a.pic_user_id,a.pic_profile_id,a.pic_name) as person,
      case when coalesce(a.pic_user_id,a.pic_profile_id) is null then a.pic_name else runtut_private.work_person_name(w,a.pic_user_id,a.pic_profile_id) end as name
    from public.hospitalops_ucc_affiliates a where a.workspace_id=w and (a.pic_user_id is not null or a.pic_name is not null)
  ), mitra as materialized (
    select a.id,coalesce(r.user_id,a.pic_user_id) as account,runtut_private.person_key(w,a.pic_user_id,a.pic_profile_id,null) as person,
      runtut_private.work_person_name(w,a.pic_user_id,a.pic_profile_id) as name
    from runtut_private.partners a left join runtut_private.team_pic_profiles r on r.workspace_id=w and r.id=a.pic_profile_id
    where a.workspace_id=w and (a.pic_user_id is not null or a.pic_profile_id is not null)
  ), payers as materialized (
    select p.payer_key,t.pic_user_id as account,runtut_private.person_key(w,t.pic_user_id,t.pic_profile_id,t.pic_name) as person,
      case when coalesce(t.pic_user_id,t.pic_profile_id) is null then t.pic_name else runtut_private.work_person_name(w,t.pic_user_id,t.pic_profile_id) end as name
    from public.hospitalops_payer_references p join public.hospitalops_payer_type_pic_references t
      on t.workspace_id=p.workspace_id and t.name_key=runtut_private.payer_reference_key(p.payer_type)
    where p.workspace_id=w and (t.pic_user_id is not null or t.pic_name is not null)
  ), visits as materialized (
    select v.id,v.ucc_affiliate_id,v.partner_id,v.pic_user_id,v.pic_profile_id,nullif(btrim(v.pic_override),'') as label,
      v.pic_user_id is not null or nullif(btrim(v.pic_override),'') is not null as manual,runtut_private.payer_reference_key(v.payer_name) as payer_key
    from public.hospitalops_patient_visits v where v.workspace_id=w and v.discharged_on between from_on and to_on
  )
  select v.id,
    case when v.manual then v.pic_user_id when u.id is not null then u.account when m.id is not null then m.account else p.account end,
    case when v.manual then runtut_private.person_key(w,v.pic_user_id,v.pic_profile_id,v.label) when u.id is not null then u.person
      when m.id is not null then m.person else p.person end,
    case when v.manual then case when coalesce(v.pic_user_id,v.pic_profile_id) is null then v.label else runtut_private.work_person_name(w,v.pic_user_id,v.pic_profile_id) end
      when u.id is not null then u.name when m.id is not null then m.name else p.name end,
    case when v.manual then 'kunjungan' when u.id is not null then 'teman_ucc' when m.id is not null then 'mitra' when p.payer_key is not null then 'tipe_penjamin' end
  from visits v left join affiliates u on u.id=v.ucc_affiliate_id left join mitra m on m.id=v.partner_id left join payers p on p.payer_key=v.payer_key;
$$;

-- Nama kelompok untuk tiap rincian. Kunjungan dengan beberapa tindakan muncul di setiap tindakannya.
create function runtut_private.contribution_groups(w uuid, visit public.hospitalops_patient_visits, source text)
returns table(dim text, key text, name text)
language sql stable set search_path='' as $$
  select 'payer',coalesce(runtut_private.payer_reference_key(visit.payer_name),''),visit.payer_name
  union all select 'unit',coalesce(runtut_private.payer_reference_key(visit.unit),''),visit.unit
  union all select 'source',coalesce(source,''),null
  union all select 'ucc',coalesce(visit.ucc_affiliate_id::text,''),null
  union all select 'partner',coalesce(visit.partner_id::text,''),null
  union all select 'plan',coalesce(visit.touchpoint_id::text,''),null
  union all select distinct 'procedure',x::text,null::text from unnest(visit.procedure_ids) x
  union all select 'procedure','',null where coalesce(cardinality(visit.procedure_ids),0)=0;
$$;

create function public.runtut_contribution(w uuid, action text, payload jsonb default '{}'::jsonb) returns jsonb
language plpgsql security definer set search_path='' as $$
declare actor uuid := auth.uid(); manager boolean; me text; who text; from_on date; to_on date; latest date;
  wanted_dim text := nullif(payload->>'dim',''); wanted_key text := coalesce(payload->>'key',''); skip integer; result jsonb;
begin
  perform runtut_private.rbac_require(w,'space');
  manager := runtut_private.work_manager(w);
  me := runtut_private.person_key(w,actor,null,null);
  -- Anggota selalu melihat kontribusinya sendiri, apa pun yang dikirim.
  who := case when manager then coalesce(nullif(payload->>'person',''),'all') else me end;
  from_on := nullif(payload->>'from','')::date; to_on := nullif(payload->>'to','')::date;
  if from_on is null or to_on is null then
    select max(v.discharged_on) into latest from public.hospitalops_patient_visits v where v.workspace_id=w;
    from_on := date_trunc('month',coalesce(latest,(now() at time zone 'Asia/Jakarta')::date))::date;
    to_on := (from_on+interval '1 month -1 day')::date;
  end if;
  if from_on>to_on then raise invalid_parameter_value using message='Tanggal akhir harus sama dengan atau setelah tanggal awal.'; end if;

  if action='summary' then
    with counted as materialized (select c.* from runtut_private.contribution_visits(w,from_on,to_on) c),
    mine as materialized (select v as visit,v.revenue,c.person,c.person_name,c.source from counted c join public.hospitalops_patient_visits v on v.id=c.visit_id
      where who='all' or (who='none' and c.person is null) or c.person=who),
    grouped as (select g.dim,g.key,min(g.name) as name,count(*) as visits,coalesce(sum(m.revenue),0) as revenue
      from mine m cross join lateral runtut_private.contribution_groups(w,m.visit,m.source) g group by g.dim,g.key),
    named as (select g.dim,g.key,g.visits,g.revenue,case g.dim
        when 'payer' then coalesce((select r.payer_name from public.hospitalops_payer_references r where r.workspace_id=w and r.payer_key=g.key),g.name)
        when 'ucc' then (select a.affiliate_name from public.hospitalops_ucc_affiliates a where a.workspace_id=w and a.id::text=g.key)
        when 'partner' then (select a.name from runtut_private.partners a where a.workspace_id=w and a.id::text=g.key)
        when 'plan' then (select t.name from runtut_private.touchpoint_references t where t.workspace_id=w and t.id::text=g.key)
        when 'procedure' then (select p.procedure_name from public.hospitalops_procedure_references p where p.workspace_id=w and p.id::text=g.key)
        else g.name end as name from grouped g),
    plans as (select t.id,t.kind,t.name,count(*) as visits,coalesce(sum(v.revenue),0) as revenue,
        count(*) filter (where who='all' or c.person=who) as own
      from runtut_private.touchpoint_references t join public.hospitalops_patient_visits v on v.workspace_id=w and v.touchpoint_id=t.id
      join counted c on c.visit_id=v.id
      where t.workspace_id=w and (who='all' or runtut_private.person_key(w,t.pic_user_id,t.pic_profile_id,null)=who)
      group by t.id)
    select jsonb_build_object('manager',manager,'me',me,'person',who,'from',from_on,'to',to_on,
      'total',(select jsonb_build_object('visits',count(*),'revenue',coalesce(sum(m.revenue),0),'blank',count(*) filter (where m.revenue is null)) from mine m),
      'groups',coalesce((select jsonb_object_agg(q.dim,q.items) from (select n.dim,jsonb_agg(jsonb_build_object('key',n.key,'name',n.name,'visits',n.visits,'revenue',n.revenue)
          order by n.key='',n.revenue desc,n.visits desc,n.name) as items from named n group by n.dim) q),'{}'::jsonb),
      'plans',coalesce((select jsonb_agg(jsonb_build_object('id',p.id,'kind',p.kind,'name',p.name,'visits',p.visits,'revenue',p.revenue,'own',p.own) order by p.revenue desc,p.name) from plans p),'[]'::jsonb),
      'members',case when who='all' then coalesce((select jsonb_agg(jsonb_build_object('key',coalesce(q.person,'none'),'name',q.name,'visits',q.visits,'revenue',q.revenue) order by q.person is null,q.revenue desc,q.name)
          from (select m.person,min(m.person_name) as name,count(*) as visits,coalesce(sum(m.revenue),0) as revenue from mine m group by m.person) q),'[]'::jsonb) end,
      'people',case when manager then runtut_private.work_people(w)||coalesce((select jsonb_agg(jsonb_build_object('id',q.id,'name',q.name,'me',false) order by q.name) from (
          select 'nama:'||runtut_private.payer_reference_key(x.label) as id,min(btrim(x.label)) as name from (
            select t.pic_name as label from public.hospitalops_payer_type_pic_references t where t.workspace_id=w and t.pic_user_id is null and t.pic_profile_id is null
            union all select a.pic_name from public.hospitalops_ucc_affiliates a where a.workspace_id=w and a.pic_user_id is null and a.pic_profile_id is null
            union all select v.pic_override from public.hospitalops_patient_visits v where v.workspace_id=w and v.pic_user_id is null and v.pic_profile_id is null and v.pic_override is not null
          ) x where nullif(btrim(x.label),'') is not null group by 1) q),'[]'::jsonb) else '[]'::jsonb end) into result;
    return result;

  elsif action='patients' then
    if wanted_dim is not null and wanted_dim not in ('payer','unit','source','ucc','partner','plan','procedure','event') then raise invalid_parameter_value; end if;
    skip := greatest(0,least(coalesce((payload->>'offset')::integer,0),1000000));
    insert into runtut_private.patient_access_log(workspace_id,actor_id,action) values(w,actor,'list');
    with picked as materialized (
      select v as visit,c.person_name,c.source from runtut_private.contribution_visits(w,from_on,to_on) c join public.hospitalops_patient_visits v on v.id=c.visit_id
      where case when wanted_dim='event' then v.touchpoint_id::text=wanted_key and (manager or c.person=who)
        else (who='all' or (who='none' and c.person is null) or c.person=who)
          and (wanted_dim is null or exists(select 1 from runtut_private.contribution_groups(w,v,c.source) g where g.dim=wanted_dim and g.key=wanted_key)) end
    ), shown as (select * from picked p order by (p.visit).discharged_on desc,(p.visit).id desc limit 25 offset skip)
    select jsonb_build_object('total',(select count(*) from picked),'revenue',(select coalesce(sum((p.visit).revenue),0) from picked p),
      'rows',coalesce((select jsonb_agg(jsonb_build_object('id',(s.visit).id::text,'patient_name',(s.visit).patient_name,'registration',(s.visit).registration,
          'discharged_on',(s.visit).discharged_on,'unit',(s.visit).unit,'payer_name',(s.visit).payer_name,'revenue',(s.visit).revenue,'source',s.source,
          'pic_name',case when manager then s.person_name end,
          'procedures',(select string_agg(r.procedure_name,', ' order by r.procedure_name) from public.hospitalops_procedure_references r where r.workspace_id=w and r.id=any((s.visit).procedure_ids)),
          'ucc',(select a.affiliate_name from public.hospitalops_ucc_affiliates a where a.workspace_id=w and a.id=(s.visit).ucc_affiliate_id),
          'partner',(select a.name from runtut_private.partners a where a.workspace_id=w and a.id=(s.visit).partner_id),
          'plan',(select t.name from runtut_private.touchpoint_references t where t.workspace_id=w and t.id=(s.visit).touchpoint_id))
        order by (s.visit).discharged_on desc,(s.visit).id desc) from shown s),'[]'::jsonb)) into result;
    return result;
  end if;
  raise invalid_parameter_value;
end;
$$;

revoke all on function runtut_private.person_key(uuid,uuid,uuid,text), runtut_private.contribution_visits(uuid,date,date),
  runtut_private.contribution_groups(uuid,public.hospitalops_patient_visits,text) from public, anon, authenticated;
revoke all on function public.runtut_contribution(uuid,text,jsonb) from public, anon;
grant execute on function public.runtut_contribution(uuid,text,jsonb) to authenticated;

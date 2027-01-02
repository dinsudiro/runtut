-- Urutkan daftar kunjungan. Isi dan aksesnya sama dengan hospitalops_patient_search_page_v2, cursor-nya jumlah baris yang dilewati.
create function public.runtut_visit_page(w uuid, payload jsonb default '{}'::jsonb) returns jsonb
language plpgsql security definer set search_path='' as $$
declare
  actor uuid := auth.uid(); result jsonb; needle text; ordering text;
  term text := nullif(btrim(payload->>'search'),''); units text := nullif(lower(btrim(payload->>'unit')),''); payer text := nullif(lower(btrim(payload->>'payer_type')),'');
  since date := nullif(payload->>'from','')::date; until date := nullif(payload->>'to','')::date;
  skip integer := coalesce(nullif(payload->>'cursor','')::integer,0); size constant integer := 25;
begin
  perform runtut_private.rbac_require(w,'visits');
  if actor is null or not exists(select 1 from public.hospitalops_workspace_members m where m.user_id=actor and m.workspace_id=w) then
    raise insufficient_privilege using message='Workspace access denied';
  end if;
  if skip not between 0 and 1000000 or length(term)>120 or length(units)>4000 or length(payer)>120 or since>until then
    raise invalid_parameter_value using message='Invalid search arguments';
  end if;
  ordering := case coalesce(payload->>'sort','') when '' then 'v.id desc'
    when 'name' then 'lower(v.patient_name),v.id desc' when 'name_desc' then 'lower(v.patient_name) desc,v.id desc'
    when 'unit' then 'lower(v.unit) nulls last,v.id desc' when 'unit_desc' then 'lower(v.unit) desc nulls last,v.id desc'
    when 'payer' then 'lower(v.payer_name) nulls last,v.id desc' when 'payer_desc' then 'lower(v.payer_name) desc nulls last,v.id desc'
    when 'date' then 'v.discharged_on nulls last,v.id desc' when 'date_desc' then 'v.discharged_on desc nulls last,v.id desc' end;
  if ordering is null then raise invalid_parameter_value using message='Invalid search arguments'; end if;
  needle := '%'||replace(replace(replace(term,chr(92),chr(92)||chr(92)),'%',chr(92)||'%'),'_',chr(92)||'_')||'%';

  -- Hanya urutan dari daftar tetap di atas yang masuk ke teks perintah, semua isian lain lewat parameter.
  execute format($q$
    with hits as materialized (
      select row_number() over (order by %1$s) as n,v.id,v.patient_name,v.mrn,v.registration,v.admitted_on,v.discharged_on,v.unit,v.payer_name,v.payer_group,v.revenue
      from public.hospitalops_patient_visits v
      where v.workspace_id=$1
        and ($2 is null or (v.patient_name||' '||coalesce(v.mrn,'')||' '||coalesce(v.registration,'')) ilike $2 escape chr(92))
        and ($3 is null or v.discharged_on>=$3) and ($4 is null or v.discharged_on<=$4)
        and ($5 is null or lower(v.unit)=any(string_to_array($5,'|')))
        and ($6 is null or exists(select 1 from public.hospitalops_payer_references f
          where f.workspace_id=$1 and f.payer_key=runtut_private.payer_reference_key(v.payer_name) and lower(btrim(f.payer_type))=$6))
      order by %1$s offset $7 limit $8+1
    ), page as (select * from hits order by n limit $8)
    select jsonb_build_object('rows',coalesce(jsonb_agg(to_jsonb(p)-'n'||jsonb_build_object('id',p.id::text,'payer_type',ref.payer_type) order by p.n),'[]'::jsonb),
      'more',(select count(*)>$8 from hits),'next_cursor',case when (select count(*)>$8 from hits) then ($7+$8)::text end)
    from page p left join public.hospitalops_payer_references ref
      on ref.workspace_id=$1 and ref.payer_key=runtut_private.payer_reference_key(p.payer_name)
  $q$,ordering) into result using w,needle,since,until,units,payer,skip,size;
  insert into runtut_private.patient_access_log(workspace_id,actor_id,action) values(w,actor,'list');
  return result;
end;
$$;
revoke all on function public.runtut_visit_page(uuid,jsonb) from public, anon;
grant execute on function public.runtut_visit_page(uuid,jsonb) to authenticated;

-- Portofolio penjamin bisa diambil sekaligus supaya cari, filter, dan urutkan berlaku untuk seluruh daftar.
do $patch$
declare source text := pg_get_functiondef('public.hospitalops_payer_crm(uuid,text,text,jsonb)'::regprocedure); old constant text := 'limit 41 offset';
begin
  if (length(source)-length(replace(source,old,'')))/length(old)<>1 then raise exception 'hospitalops_payer_crm berubah'; end if;
  execute replace(source,old,'limit case when input->>''all''=''true'' then 2000 else 41 end offset');
end $patch$;

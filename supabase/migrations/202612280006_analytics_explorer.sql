alter table public.runtut_saved_analytics
  add column configuration jsonb check (jsonb_typeof(configuration)='object' and octet_length(configuration::text)<=4000),
  alter column metric set default 'volume',
  alter column grouping set default 'month',
  alter column chart set default 'table',
  alter column start_month set default date '2027-01-01',
  alter column end_month set default date '2027-01-01';

create function runtut_private.analytics_sources() returns table(
  key text, label text, source_sql text, feature text, date_sql text, scope_sql text,
  dimensions jsonb, measures jsonb
) language sql stable set search_path = '' as $$
  values
    ('visits', 'Kunjungan SIMRS', 'public.hospitalops_patient_visits s left join public.hospitalops_payer_references p on p.workspace_id=s.workspace_id and p.payer_key=runtut_private.payer_reference_key(s.payer_name) left join public.hospitalops_workspace_members m on m.workspace_id=s.workspace_id and m.user_id=s.pic_user_id left join runtut_private.touchpoint_references c on c.workspace_id=s.workspace_id and c.id=s.touchpoint_id left join public.hospitalops_ucc_affiliates u on u.workspace_id=s.workspace_id and u.id=s.ucc_affiliate_id', 'visits', 's.discharged_on', '', '[["month", "Bulan", "to_char(s.discharged_on, ''YYYY-MM'')"], ["unit", "Unit layanan", "s.unit"], ["payer", "Penjamin", "s.payer_name"], ["payer_type", "Tipe penjamin", "p.payer_type"], ["payer_group", "Kelompok penjamin SIMRS", "s.payer_group"], ["doctor", "Dokter", "s.doctor_name"], ["pic", "PIC tercatat", "m.display_name"], ["campaign", "Campaign / event", "c.name"], ["ucc", "Teman UCC", "u.affiliate_name"]]'::jsonb, '[["count", "Jumlah data", "", false], ["revenue", "Pendapatan", "s.revenue", true]]'::jsonb),
    ('procedures', 'Tindakan per kunjungan', 'public.hospitalops_patient_visits s left join public.hospitalops_payer_references p on p.workspace_id=s.workspace_id and p.payer_key=runtut_private.payer_reference_key(s.payer_name) cross join lateral (select distinct id from unnest(s.procedure_ids) x(id)) x join public.hospitalops_procedure_references r on r.workspace_id=s.workspace_id and r.id=x.id', 'visits', 's.discharged_on', '', '[["month", "Bulan", "to_char(s.discharged_on, ''YYYY-MM'')"], ["procedure", "Tindakan", "r.procedure_name"], ["category", "Kategori", "r.care_category"], ["unit", "Unit layanan", "s.unit"], ["payer_type", "Tipe penjamin", "p.payer_type"]]'::jsonb, '[["count", "Jumlah data", "", false]]'::jsonb),
    ('plan', 'Target dan Proker Rutin', 'public.runtut_plan_targets s left join public.hospitalops_workspace_members m on m.workspace_id=s.workspace_id and m.user_id=s.pic_id', 'plan', 's.period', '(exists(select 1 from public.hospitalops_workspace_members om where om.workspace_id=$1 and om.user_id=auth.uid() and om.role=''owner'') or (s.active and s.pic_id is not null and (s.pic_id=auth.uid() or exists(select 1 from public.runtut_plan_coordinators cc where cc.workspace_id=s.workspace_id and cc.unit=s.unit and cc.user_id=auth.uid()))))', '[["month", "Bulan", "to_char(s.period, ''YYYY-MM'')"], ["unit", "Unit", "s.unit"], ["kind", "Jenis indikator", "s.kind"], ["title", "Indikator", "s.title"], ["payer", "Penjamin", "s.payer"], ["status", "Status", "case when s.active then ''Aktif'' else ''Nonaktif'' end"], ["pic", "PIC", "coalesce(m.display_name,s.suggested_pic)"]]'::jsonb, '[["count", "Jumlah data", "", false], ["volume", "Volume target", "s.volume", false], ["revenue", "Pendapatan target", "s.revenue", true], ["budget", "Anggaran", "s.budget", true], ["finance", "Realisasi biaya tercatat", "s.actual_finance", true]]'::jsonb),
    ('activity', 'Realisasi KPI dan Proker', 'public.runtut_plan_targets s left join public.hospitalops_workspace_members m on m.workspace_id=s.workspace_id and m.user_id=s.pic_id join public.runtut_plan_actuals a on a.workspace_id=s.workspace_id and a.target_key=s.key', 'plan', 's.period', '(exists(select 1 from public.hospitalops_workspace_members om where om.workspace_id=$1 and om.user_id=auth.uid() and om.role=''owner'') or (s.active and s.pic_id is not null and (s.pic_id=auth.uid() or exists(select 1 from public.runtut_plan_coordinators cc where cc.workspace_id=s.workspace_id and cc.unit=s.unit and cc.user_id=auth.uid()))))', '[["month", "Bulan", "to_char(s.period, ''YYYY-MM'')"], ["unit", "Unit", "s.unit"], ["kind", "Jenis indikator", "s.kind"], ["title", "Indikator", "s.title"], ["payer", "Penjamin", "s.payer"], ["status", "Status", "case when s.active then ''Aktif'' else ''Nonaktif'' end"], ["pic", "PIC", "coalesce(m.display_name,s.suggested_pic)"]]'::jsonb, '[["count", "Jumlah data", "", false], ["volume", "Volume realisasi tercatat", "a.volume", false]]'::jsonb),
    ('campaigns', 'Campaign dan Event', 'runtut_private.touchpoint_references s left join public.hospitalops_workspace_members m on m.workspace_id=s.workspace_id and m.user_id=s.pic_user_id', 'references', '', '', '[["name", "Campaign / event", "s.name"], ["kind", "Jenis", "s.kind"], ["pic", "PIC", "m.display_name"]]'::jsonb, '[["count", "Jumlah data", "", false], ["spend", "Biaya tercatat", "case when exists(select 1 from public.hospitalops_workspace_members om where om.workspace_id=$1 and om.user_id=auth.uid() and om.role=''owner'') then s.spend end", true]]'::jsonb),
    ('ucc', 'Teman Ummi Care Club', 'public.hospitalops_ucc_affiliates s left join public.hospitalops_workspace_members m on m.workspace_id=s.workspace_id and m.user_id=s.pic_user_id', 'references', '', 'exists(select 1 from public.hospitalops_workspace_members om where om.workspace_id=$1 and om.user_id=auth.uid() and om.role=''owner'')', '[["name", "Teman UCC", "s.affiliate_name"], ["pic", "PIC", "coalesce(m.display_name,s.pic_name)"]]'::jsonb, '[["count", "Jumlah data", "", false]]'::jsonb),
    ('ucc_requests', 'Pengajuan Ummi Care Club', 'runtut_private.ucc_requests s ', 'approvals', '(s.requested_at at time zone ''Asia/Jakarta'')::date', '(exists(select 1 from public.hospitalops_workspace_members om where om.workspace_id=$1 and om.user_id=auth.uid() and om.role=''owner'') or s.requester_id=auth.uid())', '[["month", "Bulan", "to_char((s.requested_at at time zone ''Asia/Jakarta'')::date, ''YYYY-MM'')"], ["status", "Status", "s.status"], ["affiliate", "Teman UCC", "s.affiliate_name"]]'::jsonb, '[["count", "Jumlah data", "", false]]'::jsonb),
    ('pic_claims', 'Pengajuan PIC', 'public.hospitalops_pic_claims s ', 'approvals', '(s.requested_at at time zone ''Asia/Jakarta'')::date', '(exists(select 1 from public.hospitalops_workspace_members om where om.workspace_id=$1 and om.user_id=auth.uid() and om.role=''owner'') or s.requester_id=auth.uid())', '[["month", "Bulan", "to_char((s.requested_at at time zone ''Asia/Jakarta'')::date, ''YYYY-MM'')"], ["status", "Status", "s.status"]]'::jsonb, '[["count", "Jumlah data", "", false]]'::jsonb),
    ('payers', 'Referensi Penjamin', 'public.hospitalops_payer_references s ', 'references', '', '', '[["type", "Tipe penjamin", "s.payer_type"], ["name", "Penjamin", "s.payer_name"]]'::jsonb, '[["count", "Jumlah data", "", false]]'::jsonb),
    ('crm_activity', 'Aktivitas CRM Penjamin', 'runtut_private.payer_crm_activity s left join public.hospitalops_payer_references p on p.workspace_id=s.workspace_id and p.payer_key=s.payer_key left join public.hospitalops_payer_type_pic_references t on t.workspace_id=s.workspace_id and t.name_key=runtut_private.payer_reference_key(p.payer_type)', 'crm', 's.occurred_on', '(exists(select 1 from public.hospitalops_workspace_members om where om.workspace_id=$1 and om.user_id=auth.uid() and om.role=''owner'') or t.pic_user_id=auth.uid())', '[["month", "Bulan", "to_char(s.occurred_on, ''YYYY-MM'')"], ["kind", "Jenis aktivitas", "s.kind"], ["payer", "Penjamin", "p.payer_name"], ["type", "Tipe penjamin", "p.payer_type"], ["status", "Status tindak lanjut", "case when s.completed_at is not null then ''Selesai'' when s.due_on is not null then ''Terjadwal'' else ''Tanpa jadwal'' end"]]'::jsonb, '[["count", "Jumlah data", "", false]]'::jsonb),
    ('crm_contracts', 'Kontrak CRM Penjamin', 'runtut_private.payer_crm_contracts s left join public.hospitalops_payer_references p on p.workspace_id=s.workspace_id and p.payer_key=s.payer_key left join public.hospitalops_payer_type_pic_references t on t.workspace_id=s.workspace_id and t.name_key=runtut_private.payer_reference_key(p.payer_type)', 'crm', 's.starts_on', '(exists(select 1 from public.hospitalops_workspace_members om where om.workspace_id=$1 and om.user_id=auth.uid() and om.role=''owner'') or t.pic_user_id=auth.uid())', '[["month", "Bulan", "to_char(s.starts_on, ''YYYY-MM'')"], ["kind", "Jenis kontrak", "s.kind"], ["payer", "Penjamin", "p.payer_name"], ["type", "Tipe penjamin", "p.payer_type"], ["status", "Status", "case when s.starts_on>current_date then ''Terjadwal'' when s.ends_on<current_date then ''Berakhir'' else ''Aktif'' end"]]'::jsonb, '[["count", "Jumlah data", "", false]]'::jsonb),
    ('procedure_refs', 'Referensi Tindakan', 'public.hospitalops_procedure_references s ', 'references', '', '', '[["category", "Kategori", "s.care_category"], ["procedure", "Tindakan", "s.procedure_name"]]'::jsonb, '[["count", "Jumlah data", "", false]]'::jsonb),
    ('samples', 'Referensi Sampel Rujukan', 'public.hospitalops_referral_sample_references s ', 'references', '', '', '[["name", "Jenis sampel", "s.sample_name"]]'::jsonb, '[["count", "Jumlah data", "", false], ["price", "Harga satuan", "s.unit_price", true]]'::jsonb)
$$;
revoke all on function runtut_private.analytics_sources() from public, anon, authenticated;

create function public.runtut_analytics_catalog(w uuid) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
begin
  if not coalesce(runtut_private.analytics_manager(w),false) then raise insufficient_privilege; end if;
  return coalesce((
    select jsonb_agg(jsonb_build_object('key',s.key,'label',s.label,'dated',s.date_sql<>'',
      'dimensions',(select jsonb_agg(jsonb_build_object('key',d->>0,'label',d->>1)) from jsonb_array_elements(s.dimensions) d),
      'measures',(select jsonb_agg(jsonb_build_object('key',m->>0,'label',m->>1,'money',m->3)) from jsonb_array_elements(s.measures) m)
    ) order by s.label) from runtut_private.analytics_sources() s
    where runtut_private.rbac_allowed(w,s.feature)
  ),'[]'::jsonb);
end;
$$;

create function public.runtut_analytics_query(w uuid, dataset text, dimension text, breakdown text,
  measure text, operation text, from_date date, to_date date, contains_text text) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare
  source record;
  dimension_sql text;
  breakdown_sql text;
  measure_sql text;
  value_sql text;
  where_sql text := 's.workspace_id=$1';
  output jsonb;
begin
  if not coalesce(runtut_private.analytics_manager(w),false) then raise insufficient_privilege; end if;
  select * into source from runtut_private.analytics_sources() s where s.key=dataset;
  if not found or not coalesce(runtut_private.rbac_allowed(w,source.feature),false) then raise insufficient_privilege; end if;
  if length(coalesce(contains_text,''))>120 or from_date>to_date then raise invalid_parameter_value; end if;

  select d->>2 into dimension_sql from jsonb_array_elements(source.dimensions) d where d->>0=dimension;
  select d->>2 into breakdown_sql from jsonb_array_elements(source.dimensions) d where d->>0=breakdown;
  select m->>2 into measure_sql from jsonb_array_elements(source.measures) m where m->>0=measure;
  if (dimension<>'' and dimension_sql is null) or (breakdown<>'' and breakdown_sql is null)
     or (breakdown<>'' and breakdown=dimension) or measure_sql is null
     or not coalesce(operation in ('count','sum','avg','min','max'),false)
     or (operation<>'count' and measure_sql='') then raise invalid_parameter_value; end if;

  dimension_sql := case when dimension_sql is null then quote_literal('Semua data')
    else format('coalesce(nullif((%s)::text, ''''), ''Belum tercatat'')',dimension_sql) end;
  breakdown_sql := case when breakdown_sql is null then 'null::text'
    else format('coalesce(nullif((%s)::text, ''''), ''Belum tercatat'')',breakdown_sql) end;
  if source.scope_sql<>'' then where_sql := where_sql || ' and (' || source.scope_sql || ')'; end if;
  if source.date_sql<>'' and from_date is not null then where_sql := where_sql || format(' and (%s)>=$2',source.date_sql); end if;
  if source.date_sql<>'' and to_date is not null then where_sql := where_sql || format(' and (%s)<=$3',source.date_sql); end if;
  if coalesce(contains_text,'')<>'' then where_sql := where_sql || format(' and strpos(lower(%s),lower($4))>0',dimension_sql); end if;
  value_sql := case when operation='count' and measure_sql='' then 'count(*)'
    else format('%s((%s)::numeric)',operation,measure_sql) end;

  execute format('select coalesce(jsonb_agg(to_jsonb(q) order by q.label,q.series),''[]''::jsonb)
    from (select %s as label,%s as series,%s as value from %s where %s
    group by 1,2 order by 1,2 limit 501) q',
    dimension_sql,breakdown_sql,value_sql,source.source_sql,where_sql)
    into output using w,from_date,to_date,contains_text;
  return output;
end;
$$;
revoke all on function public.runtut_analytics_catalog(uuid) from public, anon;
revoke all on function public.runtut_analytics_query(uuid,text,text,text,text,text,date,date,text) from public, anon;
grant execute on function public.runtut_analytics_catalog(uuid) to authenticated;
grant execute on function public.runtut_analytics_query(uuid,text,text,text,text,text,date,date,text) to authenticated;

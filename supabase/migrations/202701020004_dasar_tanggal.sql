-- Dasar tanggal untuk menghitung kunjungan: tanggal keluar (bawaan) atau tanggal masuk.
-- Parameter barunya punya nilai bawaan, jadi aplikasi versi lama tetap menghitung dengan tanggal keluar.

-- Kontribusi Saya
do $$
declare body text := pg_get_functiondef('runtut_private.contribution_visits(uuid,date,date)'::regprocedure); changed text;
begin
  changed := replace(body,'from_on date, to_on date)','from_on date, to_on date, admission boolean)');
  changed := replace(changed,'v.discharged_on between from_on and to_on','case when admission then v.admitted_on else v.discharged_on end between from_on and to_on');
  if (length(changed)-length(replace(changed,'admission','')))/9<>2 then raise exception 'contribution_visits berubah dari yang diharapkan'; end if;
  drop function runtut_private.contribution_visits(uuid,date,date);
  execute changed;
end $$;
revoke all on function runtut_private.contribution_visits(uuid,date,date,boolean) from public, anon, authenticated;

do $$
declare body text := pg_get_functiondef('public.runtut_contribution(uuid,text,jsonb)'::regprocedure); pair text[]; found integer;
begin
  foreach pair slice 1 in array array[
    ['skip integer; result jsonb;','skip integer; result jsonb; admission boolean := coalesce(payload->>''basis'','''')=''masuk'';','1'],
    ['select max(v.discharged_on) into latest','select max(case when admission then v.admitted_on else v.discharged_on end) into latest','1'],
    ['contribution_visits(w,from_on,to_on)','contribution_visits(w,from_on,to_on,admission)','2'],
    ['jsonb_build_object(''manager'',manager,','jsonb_build_object(''basis'',case when admission then ''masuk'' else ''keluar'' end,''manager'',manager,','1'],
    ['order by (p.visit).discharged_on desc','order by case when admission then (p.visit).admitted_on else (p.visit).discharged_on end desc','1'],
    ['order by (s.visit).discharged_on desc','order by case when admission then (s.visit).admitted_on else (s.visit).discharged_on end desc','1'],
    ['''discharged_on'',(s.visit).discharged_on,','''admitted_on'',(s.visit).admitted_on,''discharged_on'',(s.visit).discharged_on,','1']
  ] loop
    found := (length(body)-length(replace(body,pair[1],'')))/length(pair[1]);
    if found<>pair[3]::integer then raise exception 'runtut_contribution berubah dari yang diharapkan: %',pair[1]; end if;
    body := replace(body,pair[1],pair[2]);
  end loop;
  execute body;
end $$;

-- Target: aktual otomatis dari SIMRS
do $$
declare body text := pg_get_functiondef('runtut_private.runtut_plan_simrs_actual(uuid,date)'::regprocedure); old_filter text := 'v.discharged_on>=p_period
      and v.discharged_on < p_period + interval ''1 month''';
begin
  if strpos(body,old_filter)=0 or strpos(body,'p_period date)')=0 then raise exception 'runtut_plan_simrs_actual berubah dari yang diharapkan'; end if;
  body := replace(body,'p_period date)','p_period date, p_basis text)');
  body := replace(body,old_filter,'case when p_basis=''masuk'' then v.admitted_on else v.discharged_on end>=p_period
      and case when p_basis=''masuk'' then v.admitted_on else v.discharged_on end < p_period + interval ''1 month''');
  drop function public.runtut_plan_simrs_actual(uuid,date);
  drop function runtut_private.runtut_plan_simrs_actual(uuid,date);
  execute body;
end $$;
revoke all on function runtut_private.runtut_plan_simrs_actual(uuid,date,text) from public, anon;
grant execute on function runtut_private.runtut_plan_simrs_actual(uuid,date,text) to authenticated;
create function public.runtut_plan_simrs_actual(p_workspace uuid, p_period date, p_basis text default 'keluar') returns jsonb
language sql stable set search_path='' as $$
  select runtut_private.runtut_plan_simrs_actual(p_workspace,p_period,p_basis);
$$;
revoke all on function public.runtut_plan_simrs_actual(uuid,date,text) from public, anon;
grant execute on function public.runtut_plan_simrs_actual(uuid,date,text) to authenticated;

-- Analitik: sumber yang memakai tanggal keluar kunjungan bisa memakai tanggal masuk
do $$
declare body text := pg_get_functiondef('public.runtut_analytics_query(uuid,text,text,text,text,text,date,date,text)'::regprocedure); anchor text := '  dimension_sql := case when dimension_sql is null';
begin
  if (length(body)-length(replace(body,anchor,'')))<>length(anchor) or strpos(body,'contains_text text)')=0 then raise exception 'runtut_analytics_query berubah dari yang diharapkan'; end if;
  body := replace(body,'contains_text text)','contains_text text, date_basis text DEFAULT ''keluar''::text)');
  body := replace(body,anchor,'  if date_basis=''masuk'' and source.date_sql=''s.discharged_on'' then
    source.date_sql := ''s.admitted_on'';
    dimension_sql := replace(dimension_sql,''s.discharged_on'',''s.admitted_on'');
    breakdown_sql := replace(breakdown_sql,''s.discharged_on'',''s.admitted_on'');
  end if;
'||anchor);
  drop function public.runtut_analytics_query(uuid,text,text,text,text,text,date,date,text);
  execute body;
end $$;
revoke all on function public.runtut_analytics_query(uuid,text,text,text,text,text,date,date,text,text) from public, anon;
grant execute on function public.runtut_analytics_query(uuid,text,text,text,text,text,date,date,text,text) to authenticated;

do $$
declare body text := pg_get_functiondef('public.runtut_analytics_catalog(uuid)'::regprocedure); anchor text := '''dated'',s.date_sql<>'''',';
begin
  if strpos(body,anchor)=0 then raise exception 'runtut_analytics_catalog berubah dari yang diharapkan'; end if;
  execute replace(body,anchor,anchor||'''basis'',s.date_sql=''s.discharged_on'',');
end $$;

create or replace function public.runtut_analytics_query(w uuid, dataset text, dimension text, breakdown text,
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
     or not coalesce(operation in ('count','sum','avg','min','max','pivot'),false)
     or (operation not in ('count','pivot') and measure_sql='')
     or (operation='pivot' and (dimension_sql is null or breakdown_sql is null)) then raise invalid_parameter_value; end if;

  dimension_sql := case when dimension_sql is null then quote_literal('Semua data')
    else format('coalesce(nullif((%s)::text, ''''), ''Belum tercatat'')',dimension_sql) end;
  breakdown_sql := case when breakdown_sql is null then 'null::text'
    else format('coalesce(nullif((%s)::text, ''''), ''Belum tercatat'')',breakdown_sql) end;
  if source.scope_sql<>'' then where_sql := where_sql || ' and (' || source.scope_sql || ')'; end if;
  if source.date_sql<>'' and from_date is not null then where_sql := where_sql || format(' and (%s)>=$2',source.date_sql); end if;
  if source.date_sql<>'' and to_date is not null then where_sql := where_sql || format(' and (%s)<=$3',source.date_sql); end if;
  if coalesce(contains_text,'')<>'' then where_sql := where_sql || format(' and strpos(lower(%s),lower($4))>0',dimension_sql); end if;
  if operation='pivot' then
    value_sql := coalesce(nullif(measure_sql,''),'1');
    execute format('select coalesce(jsonb_agg(to_jsonb(q) order by q.label nulls first,q.series nulls first),''[]''::jsonb)
      from (select label,series,count(amount) as count,sum(amount) as sum,avg(amount) as avg,
        min(amount) as min,max(amount) as max
        from (select %s as label,%s as series,(%s)::numeric as amount from %s where %s) data
        group by grouping sets ((label,series),(label),(series),())
        order by (label is null or series is null),label,series
        limit 1504) q',
      dimension_sql,breakdown_sql,value_sql,source.source_sql,where_sql)
      into output using w,from_date,to_date,contains_text;
    return output;
  end if;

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

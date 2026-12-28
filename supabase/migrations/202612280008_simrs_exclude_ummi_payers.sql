create function runtut_private.simrs_excluded_payer(w uuid, payer text) returns boolean
language sql immutable set search_path = '' as $$
  select coalesce(w='4731e646-f571-4b2b-a8be-744ebd93cb25'::uuid
    and lower(btrim(regexp_replace(payer, '[[:space:] ]+', ' ', 'g'))) in ('bpjs', 'bpjs kesehatan', 'bpjs kesehatan kota bogor', 'bpjs obat kronis 23 hari', 'bpjs thalasemia', 'pro bpjs 1', 'pro bpjs 2', 'pro bpjs 3', 'rencana bpjs'), false);
$$;
revoke all on function runtut_private.simrs_excluded_payer(uuid,text) from public, anon, authenticated;

CREATE OR REPLACE FUNCTION runtut_private.hospitalops_patient_import_v2(target_workspace uuid, records jsonb, save_rows boolean DEFAULT false)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare actor uuid := auth.uid(); submitted integer; inserted integer; existing jsonb; excluded integer;
begin
  perform runtut_private.rbac_require(target_workspace,'import');
 if actor is null or not exists (select 1 from public.hospitalops_workspace_members m
   where m.workspace_id=target_workspace and m.user_id=actor and m.role='owner') then
   raise insufficient_privilege using message='Workspace manager access required';
 end if;
 if records is null or jsonb_typeof(records)<>'array' or save_rows is null then
   raise invalid_parameter_value using message='Invalid import batch';
 end if;
 submitted := jsonb_array_length(records);
 if submitted not between 1 and (case when save_rows then 1000 else 2000 end) then
   raise invalid_parameter_value using message='Invalid import batch size';
 end if;
 if not save_rows then
   select coalesce(jsonb_agg(distinct lower(btrim(v.registration))), '[]'::jsonb) into existing
   from jsonb_array_elements_text(records) r(registration)
   join public.hospitalops_patient_visits v on v.workspace_id=target_workspace
    and v.registration is not null and btrim(v.registration)<>''
    and lower(btrim(v.registration))=lower(btrim(r.registration));
   return jsonb_build_object('duplicates',existing);
 end if;
 select coalesce(jsonb_agg(r.item order by r.position), '[]'::jsonb) into records
 from jsonb_array_elements(records) with ordinality r(item,position)
 where not runtut_private.simrs_excluded_payer(target_workspace,r.item->>'payer_name');
 excluded := submitted - jsonb_array_length(records);
 if exists (select 1 from jsonb_to_recordset(records) as r(patient_name text,registration text,mrn text, doctor_name text,
     admitted_on date,discharged_on date,unit text,payer_name text,revenue numeric)
   where nullif(btrim(r.patient_name),'') is null or nullif(btrim(r.registration),'') is null
     or nullif(btrim(r.unit),'') is null or nullif(btrim(r.payer_name),'') is null
     or nullif(btrim(r.doctor_name),'') is null or length(r.doctor_name)>200
     or length(r.patient_name)>200 or length(r.registration)>120 or length(r.mrn)>120
     or length(r.unit)>120 or length(r.payer_name)>120
     or r.admitted_on is null or r.discharged_on is null or r.discharged_on<r.admitted_on
     or abs(r.revenue)>=10000000000000000 or scale(r.revenue)>2
     or r.revenue::text in ('NaN','Infinity','-Infinity')) then
   raise invalid_parameter_value using message='Invalid visit in import batch';
 end if;
 insert into public.hospitalops_patient_visits
    (workspace_id,patient_name,registration,mrn,admitted_on,discharged_on,unit,payer_name,doctor_name,revenue)
 select target_workspace,btrim(r.patient_name),btrim(r.registration),nullif(btrim(r.mrn),''),
    r.admitted_on,r.discharged_on,nullif(btrim(r.unit),''),nullif(btrim(r.payer_name),''),btrim(r.doctor_name),nullif(r.revenue,0)
 from jsonb_to_recordset(records) as r(patient_name text,registration text,mrn text, doctor_name text,
    admitted_on date,discharged_on date,unit text,payer_name text,revenue numeric)
 order by lower(btrim(r.registration))
 on conflict (workspace_id,(lower(btrim(registration)))) where registration is not null and btrim(registration)<>''
 do nothing;
 get diagnostics inserted = row_count;
 insert into runtut_private.patient_import_log(workspace_id,actor_id,submitted,inserted)
 values(target_workspace,actor,submitted,inserted);
 return jsonb_build_object('inserted',inserted,'duplicates',submitted-excluded-inserted,'excluded',excluded);
end;
$function$;


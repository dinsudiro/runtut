-- Pratinjau impor: daftar registrasi lama yang Group-nya masih kosong, supaya barisnya bisa ditampilkan. Hanya membaca.
do $patch$
declare definition text := pg_get_functiondef('public.runtut_partners(uuid,text,jsonb)'::regprocedure);
  old_text constant text := $q$jsonb_array_length(payload->'items')>2000 then raise invalid_parameter_value; end if;
    with incoming as ($q$;
  new_text constant text := $q$jsonb_array_length(payload->'items')>2000 then raise invalid_parameter_value; end if;
    if (payload->>'list')::boolean then
      return coalesce((select jsonb_agg(distinct lower(btrim(v.registration)))
        from jsonb_to_recordset(payload->'items') r(registration text,payer_group text) join public.hospitalops_patient_visits v
          on v.workspace_id=w and lower(btrim(v.registration))=lower(btrim(r.registration)) and btrim(v.registration)<>''
        where v.payer_group is null and runtut_private.simrs_group(r.payer_group) is not null),'[]'::jsonb);
    end if;
    with incoming as ($q$;
begin
  if length(definition)-length(replace(definition,old_text,'')) <> length(old_text) then
    raise exception 'Bagian yang diubah tidak ditemukan tepat satu kali'; end if;
  execute replace(definition,old_text,new_text);
end $patch$;

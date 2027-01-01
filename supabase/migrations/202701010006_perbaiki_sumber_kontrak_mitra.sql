-- Sumber analitik "Kontrak Mitra" kehilangan tanda kutip di dalam SQL-nya, sehingga gagal saat dipilih.
-- Cakupannya juga disamakan dengan CRM Mitra: semua manager melihat seluruh kontrak mitra.
do $patch$
declare change record; definition text := pg_get_functiondef('runtut_private.analytics_sources()'::regprocedure);
begin
  for change in select * from (values
    ($q$exists(select 1 from public.hospitalops_workspace_members om where om.workspace_id=$1 and om.user_id=auth.uid() and om.role=owner)$q$, $q$runtut_private.work_manager($1)$q$),
    ($q$to_char(s.starts_on, YYYY-MM)$q$, $q$to_char(s.starts_on, ''YYYY-MM'')$q$),
    ($q$then Terjadwal when s.ends_on<current_date then Berakhir else Aktif end$q$, $q$then ''Terjadwal'' when s.ends_on<current_date then ''Berakhir'' else ''Aktif'' end$q$)
  ) changes(old_text,new_text) loop
    if length(definition)-length(replace(definition,change.old_text,'')) <> length(change.old_text) then
      raise exception 'Bagian yang diperbaiki tidak ditemukan tepat satu kali: %',change.old_text;
    end if;
    definition := replace(definition,change.old_text,change.new_text);
  end loop;
  execute definition;
end $patch$;

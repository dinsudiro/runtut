-- AMBULANCE BPJS ikut dikecualikan dari impor SIMRS. Kunjungan yang sudah tersimpan tidak berubah.
create or replace function runtut_private.simrs_excluded_payer(w uuid, payer text) returns boolean
language sql immutable set search_path = '' as $$
  select coalesce(w='4731e646-f571-4b2b-a8be-744ebd93cb25'::uuid
    and lower(btrim(regexp_replace(payer, '[[:space:] ]+', ' ', 'g'))) in ('bpjs', 'bpjs kesehatan', 'bpjs kesehatan kota bogor', 'bpjs obat kronis 23 hari', 'bpjs thalasemia', 'pro bpjs 1', 'pro bpjs 2', 'pro bpjs 3', 'rencana bpjs', 'ambulance bpjs'), false);
$$;

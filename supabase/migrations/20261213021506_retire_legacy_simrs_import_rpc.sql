revoke execute on function public.hospitalops_patient_import(uuid,jsonb,boolean) from public, anon, authenticated;
revoke execute on function runtut_private.hospitalops_patient_import(uuid,jsonb,boolean) from public, anon, authenticated;
notify pgrst, 'reload schema';
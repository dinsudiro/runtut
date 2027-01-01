-- Bayi rawat inap berpenjamin umum yang telanjur tersimpan, tanpa pendapatan, dan ibunya tidak ada di Runtut.
-- Hanya pemilik workspace yang bisa melihat dan menghapusnya, setelah memeriksa daftarnya sendiri.
create function runtut_private.newborn_name(value text) returns text
language sql immutable set search_path='' as $$
  select btrim(regexp_replace(regexp_replace(lower(value),'[^a-z]+',' ','g'),'\m(by|ny|nn|an)\M *','','g'));
$$;

create function runtut_private.stray_newborns(w uuid) returns setof bigint
language sql stable set search_path='' as $$
  with inpatients as (
    select v.*,v.patient_name ~* '\mby\M' as newborn from public.hospitalops_patient_visits v
    where v.workspace_id=w and runtut_private.simrs_excluded_payer(w,'bpjs') and lower(btrim(v.unit))='rawat inap'
  ), mothers as (
    select runtut_private.newborn_name(patient_name) as name,admitted_on,discharged_on from inpatients where not newborn
  )
  select b.id from inpatients b
  where b.newborn and lower(btrim(b.payer_name))='umum' and b.revenue is null
    and b.pic_user_id is null and b.pic_profile_id is null and b.pic_override is null and b.ucc_affiliate_id is null and not coalesce(b.ucc_referred,false)
    and b.touchpoint_id is null and b.partner_id is null and coalesce(cardinality(b.procedure_ids),0)=0
    and not exists(select 1 from mothers m where m.name=runtut_private.newborn_name(regexp_replace(b.patient_name,'^.*-',''))
      and m.admitted_on<=b.admitted_on and m.discharged_on>=b.admitted_on)
    and not exists(select 1 from public.hospitalops_pic_claims c where c.visit_id=b.id)
    and not exists(select 1 from runtut_private.ucc_requests r where r.visit_id=b.id)
    and not exists(select 1 from runtut_private.campaign_leads l where l.visit_id=b.id);
$$;

create function public.runtut_stray_newborns(w uuid, action text, ids bigint[] default null) returns jsonb
language plpgsql security definer set search_path='' as $$
declare actor uuid := auth.uid(); wanted integer; removed integer;
begin
  perform runtut_private.rbac_require(w,'import');
  if not exists(select 1 from public.hospitalops_workspace_members m where m.workspace_id=w and m.user_id=actor and m.role='owner') then
    raise insufficient_privilege; end if;
  if action='list' then
    insert into runtut_private.patient_access_log(workspace_id,actor_id,action) values(w,actor,'list');
    return coalesce((select jsonb_agg(jsonb_build_object('id',v.id,'patient_name',v.patient_name,'registration',v.registration,
        'admitted_on',v.admitted_on,'discharged_on',v.discharged_on,'doctor_name',v.doctor_name) order by v.admitted_on desc,v.id)
      from public.hospitalops_patient_visits v where v.workspace_id=w and v.id in (select runtut_private.stray_newborns(w))),'[]'::jsonb);
  elsif action='delete' then
    -- Hanya baris yang tadi dilihat. Kalau ada yang sudah berubah, tidak ada yang dihapus.
    select count(distinct x) into wanted from unnest(ids) x;
    if wanted=0 then raise invalid_parameter_value; end if;
    with gone as (
      delete from public.hospitalops_patient_visits v where v.workspace_id=w and v.id=any(ids) and v.id in (select runtut_private.stray_newborns(w)) returning v.id
    ), logged as (
      insert into runtut_private.patient_edit_log(workspace_id,visit_id,actor_id,previous_fields,updated_fields)
      select w,g.id,actor,'{}'::jsonb,'{"dihapus":"bayi rawat inap tanpa data ibu"}'::jsonb from gone g returning 1
    ) select count(*) into removed from logged;
    if removed<>wanted then raise sqlstate 'PT409' using message='Daftar bayi sudah berubah. Muat ulang lalu periksa lagi.'; end if;
    return to_jsonb(removed);
  end if;
  raise invalid_parameter_value;
end;
$$;

revoke all on function runtut_private.newborn_name(text), runtut_private.stray_newborns(uuid) from public, anon, authenticated;
revoke all on function public.runtut_stray_newborns(uuid,text,bigint[]) from public, anon;
grant execute on function public.runtut_stray_newborns(uuid,text,bigint[]) to authenticated;

-- Kunjungan berpenjamin yang dikecualikan dari impor SIMRS, tapi tersimpan sebelum aturannya ada.
-- Yang sudah punya PIC, Teman UCC, mitra, event, tindakan, atau pengajuan tidak ikut. Hanya pemilik workspace yang bisa menghapus.
create function runtut_private.excluded_visits(w uuid) returns setof bigint
language sql stable set search_path='' as $$
  select v.id from public.hospitalops_patient_visits v
  where v.workspace_id=w and runtut_private.simrs_excluded_payer(w,v.payer_name)
    and v.pic_user_id is null and v.pic_profile_id is null and v.pic_override is null and v.ucc_affiliate_id is null and not coalesce(v.ucc_referred,false)
    and v.touchpoint_id is null and v.partner_id is null and coalesce(cardinality(v.procedure_ids),0)=0
    and not exists(select 1 from public.hospitalops_pic_claims c where c.visit_id=v.id)
    and not exists(select 1 from runtut_private.ucc_requests r where r.visit_id=v.id)
    and not exists(select 1 from runtut_private.campaign_leads l where l.visit_id=v.id);
$$;

create function public.runtut_excluded_visits(w uuid, action text, ids bigint[] default null) returns jsonb
language plpgsql security definer set search_path='' as $$
declare actor uuid := auth.uid(); wanted integer; removed integer;
begin
  perform runtut_private.rbac_require(w,'import');
  if not exists(select 1 from public.hospitalops_workspace_members m where m.workspace_id=w and m.user_id=actor and m.role='owner') then
    raise insufficient_privilege; end if;
  if action='list' then
    insert into runtut_private.patient_access_log(workspace_id,actor_id,action) values(w,actor,'list');
    return coalesce((select jsonb_agg(jsonb_build_object('id',v.id,'patient_name',v.patient_name,'registration',v.registration,
        'admitted_on',v.admitted_on,'discharged_on',v.discharged_on,'payer_name',v.payer_name,'revenue',v.revenue) order by v.discharged_on desc,v.id)
      from public.hospitalops_patient_visits v where v.workspace_id=w and v.id in (select runtut_private.excluded_visits(w))),'[]'::jsonb);
  elsif action='delete' then
    -- Hanya baris yang tadi dilihat. Kalau ada yang sudah berubah, tidak ada yang dihapus.
    select count(distinct x) into wanted from unnest(ids) x;
    if wanted=0 then raise invalid_parameter_value; end if;
    with gone as (
      delete from public.hospitalops_patient_visits v where v.workspace_id=w and v.id=any(ids) and v.id in (select runtut_private.excluded_visits(w)) returning v.id
    ), logged as (
      insert into runtut_private.patient_edit_log(workspace_id,visit_id,actor_id,previous_fields,updated_fields)
      select w,g.id,actor,'{}'::jsonb,'{"dihapus":"penjamin dikecualikan dari impor"}'::jsonb from gone g returning 1
    ) select count(*) into removed from logged;
    if removed<>wanted then raise sqlstate 'PT409' using message='Daftarnya sudah berubah. Muat ulang lalu periksa lagi.'; end if;
    return to_jsonb(removed);
  end if;
  raise invalid_parameter_value;
end;
$$;

revoke all on function runtut_private.excluded_visits(uuid) from public, anon, authenticated;
revoke all on function public.runtut_excluded_visits(uuid,text,bigint[]) from public, anon;
grant execute on function public.runtut_excluded_visits(uuid,text,bigint[]) to authenticated;

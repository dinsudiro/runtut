create or replace function runtut_private.hospitalops_pic_claim_inbox(target_workspace uuid)
returns jsonb language plpgsql security definer set search_path to '' as $function$
begin
  if not exists (
    select 1 from public.hospitalops_workspace_members m
    where m.workspace_id=target_workspace and m.user_id=auth.uid() and m.role='owner'
  ) then raise insufficient_privilege using message='Manager access required'; end if;

  return coalesce((select jsonb_agg(to_jsonb(q) order by q.requested_at,q.id) from (
    select c.id,v.registration,coalesce(m.display_name,'Staf') requester_name,c.requested_at,
      v.patient_name,v.payer_name,v.admitted_on,v.revenue,ref.payer_type,
      runtut_private.visit_default_pic(v.workspace_id,v.payer_name) pic_utama
    from public.hospitalops_pic_claims c
    join public.hospitalops_patient_visits v on v.workspace_id=c.workspace_id and v.id=c.visit_id
    left join public.hospitalops_workspace_members m on m.workspace_id=c.workspace_id and m.user_id=c.requester_id
    left join public.hospitalops_payer_references ref on ref.workspace_id=v.workspace_id
      and ref.payer_key=runtut_private.payer_reference_key(v.payer_name)
    where c.workspace_id=target_workspace and c.status='pending'
    order by c.requested_at,c.id limit 100
  ) q),'[]'::jsonb);
end;
$function$;
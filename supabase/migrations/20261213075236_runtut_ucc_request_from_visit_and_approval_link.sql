CREATE OR REPLACE FUNCTION public.hospitalops_approval_requests(w uuid, action text, new_name text DEFAULT NULL::text, request_id uuid DEFAULT NULL::uuid, approve boolean DEFAULT NULL::boolean)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare actor uuid := auth.uid(); is_manager boolean; item runtut_private.ucc_requests;
begin
 select m.role='owner' into is_manager from public.hospitalops_workspace_members m where m.workspace_id=w and m.user_id=actor;
 if not found then raise insufficient_privilege; end if;
 if action='list' or (is_manager and action in ('approved','rejected')) then
  return jsonb_build_object(
   'ucc', coalesce((select jsonb_agg(to_jsonb(q) order by coalesce(q.reviewed_at,q.requested_at) desc,q.id) from (
    select r.id,r.affiliate_name,r.status,r.requested_at,r.reviewed_at,coalesce(m.display_name,'Staf') requester_name
    from runtut_private.ucc_requests r left join public.hospitalops_workspace_members m
     on m.workspace_id=r.workspace_id and m.user_id=r.requester_id
    where r.workspace_id=w and ((is_manager and r.status=case when action='list' then 'pending' else action end) or (not is_manager and r.requester_id=actor))
    order by coalesce(r.reviewed_at,r.requested_at) desc,r.id limit 100) q),'[]'::jsonb),
   'pic', case when is_manager and action='list' then runtut_private.hospitalops_pic_claim_inbox(w)
    else coalesce((select jsonb_agg(to_jsonb(q) order by coalesce(q.reviewed_at,q.requested_at) desc,q.id) from (
     select c.id,v.id::text visit_id,c.status,c.requested_at,c.reviewed_at,v.registration,v.patient_name,v.payer_name,v.admitted_on,v.revenue,ref.payer_type,
       coalesce(m.display_name,'Staf') requester_name,runtut_private.visit_default_pic(v.workspace_id,v.payer_name) pic_utama
     from public.hospitalops_pic_claims c join public.hospitalops_patient_visits v on v.workspace_id=c.workspace_id and v.id=c.visit_id
     join public.hospitalops_workspace_members m on m.workspace_id=c.workspace_id and m.user_id=c.requester_id
     left join public.hospitalops_payer_references ref on ref.workspace_id=v.workspace_id and ref.payer_key=runtut_private.payer_reference_key(v.payer_name)
     where c.workspace_id=w and ((is_manager and c.status=action) or (not is_manager and c.requester_id=actor)) order by coalesce(c.reviewed_at,c.requested_at) desc,c.id limit 100) q),'[]'::jsonb) end);
 elsif action='submit' and not is_manager then
  if coalesce(length(btrim(new_name)),0) not between 1 and 200 then raise invalid_parameter_value; end if;
  if exists(select 1 from public.hospitalops_ucc_affiliates a where a.workspace_id=w and lower(btrim(a.affiliate_name))=lower(btrim(new_name))) then
   raise unique_violation using message='Teman UCC already exists';
  end if;
  insert into runtut_private.ucc_requests(workspace_id,requester_id,affiliate_name) values(w,actor,btrim(new_name));
 elsif action='review' and is_manager and approve is not null then
  select r.* into item from runtut_private.ucc_requests r where r.workspace_id=w and r.id=request_id for update;
  if not found or item.status<>'pending' then raise sqlstate 'PT409'; end if;
  if approve then
   begin
    perform runtut_private.hospitalops_save_ucc_affiliate(w,null,item.affiliate_name,null);
   exception when unique_violation then
    if not exists(select 1 from public.hospitalops_ucc_affiliates a where a.workspace_id=w and a.name_key=lower(btrim(item.affiliate_name))) then raise; end if;
   end;
  end if;
  update runtut_private.ucc_requests r set status=case when approve then 'approved' else 'rejected' end, reviewed_by=actor,reviewed_at=now() where r.id=item.id;
 else raise insufficient_privilege;
 end if;
 return 'true'::jsonb;
end;
$function$;
create function public.hospitalops_submit_visit_ucc(w uuid, visit_id bigint, new_name text)
returns jsonb language plpgsql security definer set search_path to '' as $$
begin
 if not exists (
   select 1 from public.hospitalops_patient_visits v
   where v.workspace_id=w and v.id=visit_id
   and (runtut_private.visit_pic(v.workspace_id,v.payer_name,v.ucc_affiliate_id,v.pic_user_id,v.pic_override)->>'user_id')=auth.uid()::text
 ) then raise insufficient_privilege; end if;
 return public.hospitalops_approval_requests(w,'submit',new_name);
end;
$$;
revoke all on function public.hospitalops_submit_visit_ucc(uuid,bigint,text) from public,anon;
grant execute on function public.hospitalops_submit_visit_ucc(uuid,bigint,text) to authenticated;
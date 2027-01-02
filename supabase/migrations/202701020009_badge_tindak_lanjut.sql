-- Angka badge merah di menu: hanya hal yang harus dikerjakan orang yang sedang masuk, dan hilang setelah dikerjakan.
-- Hitungannya sama dengan penanda terlambat di tiap halaman. Menu yang ditutup untuk tim selalu nol.
create function public.runtut_action_counts(w uuid) returns jsonb
language plpgsql stable security definer set search_path='' as $$
declare actor uuid := auth.uid(); today date := (now() at time zone 'Asia/Jakarta')::date; manager boolean; counts jsonb := '{}'::jsonb; total integer;
begin
  if not exists(select 1 from public.hospitalops_workspace_members m where m.workspace_id=w and m.user_id=actor) then raise insufficient_privilege; end if;
  manager := runtut_private.work_manager(w);

  if runtut_private.menu_level(w,'task')>0 then
    select count(*) into total from runtut_private.work_tasks t
      where t.workspace_id=w and t.done_at is null and t.due_on<=today and runtut_private.work_is_me(w,t.assignee_id,t.assignee_profile_id);
    counts := counts||jsonb_build_object('task',total);
  end if;
  if runtut_private.menu_level(w,'monitor')>0 then
    select count(*) into total from (values ('payer'),('partner')) k(kind) cross join lateral runtut_private.crm_accounts(w,k.kind) a
      where a.mine and a.class in ('A','B','C') and (a.overdue or (a.dropped and not a.handled));
    counts := counts||jsonb_build_object('monitor',total);
  end if;
  if runtut_private.menu_level(w,'pipeline')>0 then
    select count(*) into total from runtut_private.partner_deals d
      where d.workspace_id=w and d.stage in ('Prospek','Kualifikasi','Proposal','Negosiasi') and d.next_on<today
        and runtut_private.work_is_me(w,d.pic_user_id,d.pic_profile_id);
    counts := counts||jsonb_build_object('pipeline',total);
  end if;
  if runtut_private.menu_level(w,'content')>0 then
    select count(*) into total from runtut_private.content_plans c
      where c.workspace_id=w and c.publish_on<today and c.publish_on>current_date-366 and c.status not in ('Tayang','Batal')
        and runtut_private.work_is_me(w,c.pic_user_id,c.pic_profile_id);
    counts := counts||jsonb_build_object('content',total);
  end if;
  if runtut_private.menu_level(w,'leads')>0 then
    -- Lead tanpa PIC mengingatkan orang yang menjadwalkan follow-up-nya.
    select count(distinct l.id) into total from runtut_private.campaign_leads l
      join runtut_private.campaign_lead_followups f on f.workspace_id=l.workspace_id and f.lead_id=l.id
      where l.workspace_id=w and l.visit_id is null and l.stage<>'Ditutup' and f.done_at is null and f.due_at<now()
        and case when l.pic_id is null then f.actor_id=actor else runtut_private.work_is_me(w,null,l.pic_id) end;
    counts := counts||jsonb_build_object('leads',total);
  end if;
  -- Approval hanya dihitung untuk orang yang memang bisa memutuskan.
  if runtut_private.menu_level(w,'approvals')=2 then
    total := 0;
    if exists(select 1 from public.hospitalops_workspace_members m where m.workspace_id=w and m.user_id=actor and m.role='owner') then
      total := (select count(*) from public.hospitalops_pic_claims c where c.workspace_id=w and c.status='pending')
        +(select count(*) from runtut_private.ucc_requests r where r.workspace_id=w and r.status='pending');
    end if;
    if manager and runtut_private.rbac_allowed(w,'space') then
      total := total+(select count(*) from runtut_private.touchpoint_references t where t.workspace_id=w and t.created_by is not null and t.created_by is distinct from t.reviewed_by and t.status='diajukan');
      if runtut_private.rbac_allowed(w,'crm') then
        total := total+(select count(*) from runtut_private.partner_deals d where d.workspace_id=w and d.stage='Menang' and d.synced_at is null);
      end if;
    end if;
    counts := counts||jsonb_build_object('approvals',total);
  end if;
  return counts;
end;
$$;
revoke all on function public.runtut_action_counts(uuid) from public, anon;
grant execute on function public.runtut_action_counts(uuid) to authenticated;

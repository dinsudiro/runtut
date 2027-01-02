-- Kelas A, B, C untuk penjamin dan mitra menurut pendapatan, jadwal kontak rutin, dan peringatan pendapatan turun.
-- Kelas, jatuh tempo, dan peringatan dihitung saat dibuka, jadi selalu mengikuti impor dan catatan interaksi terakhir.
create table runtut_private.crm_account_settings (
  workspace_id uuid primary key references public.hospitalops_workspaces(id) on delete cascade,
  class_a integer not null default 80 check (class_a between 1 and 99),
  class_b integer not null default 95 check (class_b between 2 and 100),
  drop_pct integer not null default 50 check (drop_pct between 5 and 100),
  days_a integer not null default 30 check (days_a between 1 and 365),
  days_b integer not null default 90 check (days_b between 1 and 365),
  check (class_b>class_a)
);

-- Kelas yang dipilih manager. 'none' berarti bukan akun yang perlu dihubungi.
create table runtut_private.crm_account_classes (
  workspace_id uuid not null references public.hospitalops_workspaces(id) on delete cascade,
  kind text not null check (kind in ('payer','partner')),
  account text not null,
  class text not null check (class in ('A','B','C','none')),
  set_by uuid not null,
  set_at timestamptz not null default now(),
  primary key (workspace_id,kind,account)
);
alter table runtut_private.crm_account_settings enable row level security;
alter table runtut_private.crm_account_classes enable row level security;
revoke all on runtut_private.crm_account_settings, runtut_private.crm_account_classes from public, anon, authenticated;

create function runtut_private.crm_account_rules(w uuid) returns runtut_private.crm_account_settings
language sql stable set search_path='' as $$
  select w,coalesce(s.class_a,80),coalesce(s.class_b,95),coalesce(s.drop_pct,50),coalesce(s.days_a,30),coalesce(s.days_b,90)
  from (select 1) one left join runtut_private.crm_account_settings s on s.workspace_id=w;
$$;

-- Semua akun satu workspace. Pembatasan siapa boleh melihat apa ada di kolom visible.
create function runtut_private.crm_accounts(w uuid, account_kind text)
returns table(account text, name text, type text, pic_name text, mine boolean, visible boolean, class text, auto_class text, manual boolean,
  revenue numeric, share numeric, month_on date, month_revenue numeric, base_revenue numeric, base_months integer,
  last_contact date, due_on date, overdue boolean, dropped boolean, handled boolean)
language sql stable set search_path='' as $$
  with today as (select (now() at time zone 'Asia/Jakarta')::date as d),
  rules as (select * from runtut_private.crm_account_rules(w)),
  latest as (
    select max(v.discharged_on) as d from public.hospitalops_patient_visits v,today where v.workspace_id=w and v.discharged_on<today.d
  ), span as (
    -- Bulan acuan adalah bulan terakhir yang datanya sudah sampai akhir bulan.
    select l.d as until,(date_trunc('month',l.d+1)-interval '1 month')::date as month_on from latest l where l.d is not null
  ), raw as materialized (
    select case when account_kind='partner' then v.partner_id::text else v.payer_name end as source,
      date_trunc('month',v.discharged_on)::date as month,sum(coalesce(v.revenue,0)) as revenue
    from public.hospitalops_patient_visits v cross join span s
    where v.workspace_id=w and v.discharged_on between (s.month_on-interval '11 months')::date and s.until group by 1,2
  ), base as (
    -- Pembandingnya rata-rata sampai tiga bulan sebelumnya yang ada datanya.
    select count(distinct r.month)::integer as n from raw r,span s where r.month<s.month_on and r.month>=(s.month_on-interval '3 months')::date
  ), figures as (
    select case when account_kind='partner' then r.source else runtut_private.payer_reference_key(r.source) end as account,sum(r.revenue) as revenue,
      coalesce(sum(r.revenue) filter (where r.month=s.month_on),0) as month_revenue,
      coalesce(sum(r.revenue) filter (where r.month<s.month_on and r.month>=(s.month_on-interval '3 months')::date),0) as base_total
    from raw r cross join span s where r.source is not null group by 1
  ), accounts as (
    select p.payer_key as account,p.payer_name as name,p.payer_type as type,t.pic_user_id,t.pic_profile_id,t.pic_name as label,
      (select m.role='owner' from public.hospitalops_workspace_members m where m.workspace_id=w and m.user_id=auth.uid()) or t.pic_user_id=auth.uid() as visible,
      -- Pasien bayar sendiri dan jaminan internal tidak punya kontak yang bisa dijaga.
      runtut_private.payer_reference_key(p.payer_type) in ('pembayaran pribadi','internal') as passive,
      (select max(x.occurred_on) from runtut_private.payer_crm_activity x,today where x.workspace_id=w and x.payer_key=p.payer_key and x.occurred_on<=today.d) as last_contact
    from public.hospitalops_payer_references p
    left join public.hospitalops_payer_type_pic_references t on t.workspace_id=p.workspace_id and t.name_key=runtut_private.payer_reference_key(p.payer_type)
    where p.workspace_id=w and account_kind='payer'
    union all
    select a.id::text,a.name,a.partner_type,a.pic_user_id,a.pic_profile_id,null,
      runtut_private.work_manager(w) or runtut_private.work_is_me(w,a.pic_user_id,a.pic_profile_id),false,
      (select max(x.occurred_on) from runtut_private.partner_activity x,today where x.workspace_id=w and x.partner_id=a.id and x.occurred_on<=today.d and x.kind<>'Pipeline')
    from runtut_private.partners a where a.workspace_id=w and account_kind='partner'
  ), pool as (
    select a.*,coalesce(f.revenue,0) as revenue,coalesce(f.month_revenue,0) as month_revenue,coalesce(f.base_total,0) as base_total,c.class as chosen,
      coalesce(c.class='none',a.passive) as excluded
    from accounts a left join figures f on f.account=a.account
    left join runtut_private.crm_account_classes c on c.workspace_id=w and c.kind=account_kind and c.account=a.account
  ), ranked as (
    select p.*,sum(p.revenue) over (partition by p.excluded or p.revenue<=0 order by p.revenue desc,p.account rows unbounded preceding)-p.revenue as before,
      sum(p.revenue) over (partition by p.excluded or p.revenue<=0) as total
    from pool p
  ), classed as (
    select r.*,case when r.excluded then 'none' when r.revenue<=0 then null
      when r.before*100<r.total*u.class_a then 'A' when r.before*100<r.total*u.class_b then 'B' else 'C' end as auto_class
    from ranked r cross join rules u
  ), scheduled as (
    select c.*,coalesce(c.chosen,c.auto_class) as class,u.drop_pct,
      c.last_contact+case coalesce(c.chosen,c.auto_class) when 'A' then u.days_a when 'B' then u.days_b end as due_on
    from classed c cross join rules u
  ), judged as (
    select s.*,b.n,coalesce(s.class='A' and b.n>0 and s.base_total>0 and s.month_revenue*100<=s.base_total/b.n*(100-s.drop_pct),false) as dropped
    from scheduled s left join base b on true
  )
  select j.account,j.name,j.type,
    case when coalesce(j.pic_user_id,j.pic_profile_id) is null then nullif(btrim(j.label),'') else runtut_private.work_person_name(w,j.pic_user_id,j.pic_profile_id) end,
    runtut_private.work_is_me(w,j.pic_user_id,j.pic_profile_id),coalesce(j.visible,false),j.class,j.auto_class,j.chosen is not null,
    j.revenue,case when not j.excluded and j.revenue>0 then round(j.revenue*100/j.total,1) end,
    s.month_on,j.month_revenue,case when j.n>0 then round(j.base_total/j.n,2) end,coalesce(j.n,0),
    j.last_contact,j.due_on,coalesce(j.class in ('A','B') and (j.last_contact is null or j.due_on<=today.d),false),
    j.dropped,j.dropped and coalesce(j.last_contact>=(s.month_on+interval '1 month')::date,false)
  from judged j cross join today left join span s on true;
$$;
revoke all on function runtut_private.crm_account_rules(uuid) from public, anon, authenticated;
revoke all on function runtut_private.crm_accounts(uuid,text) from public, anon, authenticated;

create function public.runtut_crm_accounts(w uuid, action text, payload jsonb default '{}'::jsonb) returns jsonb
language plpgsql security definer set search_path='' as $$
declare account_kind text := coalesce(payload->>'kind','payer'); target text := payload->>'account'; choice text := nullif(payload->>'class','');
begin
  -- Monitoring CRM: hanya akun yang PIC-nya orang yang sedang masuk, termasuk untuk manager.
  if action='monitor' then
    perform runtut_private.rbac_require(w,'space'); perform runtut_private.menu_require(w,'monitor',false);
    return coalesce((select jsonb_agg(to_jsonb(a)-'visible'||jsonb_build_object('kind',k.kind,'last_kind',n.kind,'last_summary',n.summary)
        order by (a.dropped and not a.handled) desc,a.overdue desc,a.class nulls last,a.revenue desc,a.name,a.account)
      from (values ('payer'),('partner')) k(kind) cross join lateral runtut_private.crm_accounts(w,k.kind) a
      left join lateral (select q.kind,left(q.summary,160) as summary from (
          select x.kind,x.summary,x.occurred_on,x.created_at from runtut_private.payer_crm_activity x where k.kind='payer' and x.workspace_id=w and x.payer_key=a.account
          union all select y.kind,y.summary,y.occurred_on,y.created_at from runtut_private.partner_activity y
            where k.kind='partner' and y.workspace_id=w and y.partner_id::text=a.account and y.kind<>'Pipeline') q
        where q.occurred_on=a.last_contact order by q.created_at desc limit 1) n on true
      where a.mine and a.class in ('A','B','C')),'[]'::jsonb);
  end if;
  perform runtut_private.rbac_require(w,'crm');
  perform runtut_private.menu_require(w,'crm',action<>'list');
  if account_kind not in ('payer','partner') then raise invalid_parameter_value; end if;

  if action='list' then
    return jsonb_build_object('can_edit',runtut_private.work_manager(w) and runtut_private.menu_level(w,'crm')=2,
      'rules',to_jsonb(runtut_private.crm_account_rules(w))-'workspace_id',
      'items',coalesce((select jsonb_agg(to_jsonb(a)-'visible' order by a.revenue desc,a.name,a.account)
        from runtut_private.crm_accounts(w,account_kind) a where a.visible and (a.class is not null or a.revenue>0)),'[]'::jsonb));
  end if;

  if not runtut_private.work_manager(w) then raise insufficient_privilege using message='Kelas akun hanya bisa diatur manager.'; end if;
  if action='class' then
    if target is null or not coalesce(case when account_kind='payer' then runtut_private.crm_writable(w,target)
      else exists(select 1 from runtut_private.partners p where p.workspace_id=w and p.id::text=target) end,false) then
      raise sqlstate 'PT404' using message='Akun tidak ditemukan.';
    end if;
    if choice is null then
      delete from runtut_private.crm_account_classes c where c.workspace_id=w and c.kind=account_kind and c.account=target;
    elsif choice in ('A','B','C','none') then
      insert into runtut_private.crm_account_classes(workspace_id,kind,account,class,set_by) values(w,account_kind,target,choice,auth.uid())
        on conflict (workspace_id,kind,account) do update set class=excluded.class,set_by=excluded.set_by,set_at=now();
    else raise invalid_parameter_value using message='Pilihan kelas tidak dikenali.';
    end if;
  elsif action='rules' then
    if coalesce((payload->>'class_b')::integer<=(payload->>'class_a')::integer,true) then
      raise invalid_parameter_value using message='Batas kelas B harus lebih besar dari batas kelas A.';
    end if;
    insert into runtut_private.crm_account_settings(workspace_id,class_a,class_b,drop_pct,days_a,days_b)
      values(w,(payload->>'class_a')::integer,(payload->>'class_b')::integer,(payload->>'drop_pct')::integer,(payload->>'days_a')::integer,(payload->>'days_b')::integer)
      on conflict (workspace_id) do update set class_a=excluded.class_a,class_b=excluded.class_b,drop_pct=excluded.drop_pct,days_a=excluded.days_a,days_b=excluded.days_b;
  else raise invalid_parameter_value;
  end if;
  return 'true'::jsonb;
end;
$$;
revoke all on function public.runtut_crm_accounts(uuid,text,jsonb) from public, anon;
grant execute on function public.runtut_crm_accounts(uuid,text,jsonb) to authenticated;

-- Menu Monitoring CRM di Ruang Kerja. Setelan awal tiap tim mengikuti akses CRM-nya.
create or replace function runtut_private.team_menus() returns text[] language sql immutable set search_path='' as $$
  select array['task','monitor','event','campaign','pipeline','ucc','content','contribution','approvals','plan','visits','crm','leads'];
$$;
update runtut_private.teams set levels=levels||jsonb_build_object('monitor',coalesce(levels->>'crm','edit'));
do $patch$
declare definition text := pg_get_functiondef('runtut_private.rbac_allowed(uuid,text)'::regprocedure); before constant text := $a$array['task','event',$a$;
begin
  if (length(definition)-length(replace(definition,before,'')))/length(before)<>1 then raise exception 'rbac_allowed berubah dari yang diharapkan'; end if;
  execute replace(definition,before,$a$array['task','monitor','event',$a$);
end $patch$;

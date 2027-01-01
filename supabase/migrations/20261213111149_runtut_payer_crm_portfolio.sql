create table runtut_private.payer_crm_profiles (
 workspace_id uuid not null, payer_key text not null, contact text, channel text,
 primary key(workspace_id,payer_key)
);
create table runtut_private.payer_crm_activity (
 id uuid primary key default gen_random_uuid(), workspace_id uuid not null, payer_key text not null,
 actor_id uuid not null, occurred_on date not null, kind text not null check(kind in ('Telepon','WhatsApp','Kunjungan','Rapat','Email')),
 summary text not null, follow_up text, due_on date, completed_at timestamptz,
 created_at timestamptz not null default now(), check ((follow_up is null)=(due_on is null))
);
create table runtut_private.payer_crm_contracts (
 id uuid primary key default gen_random_uuid(), workspace_id uuid not null, payer_key text not null,
 actor_id uuid not null, number text not null, kind text not null check(kind in ('PKS','MoU','Perpanjangan','Adendum')),
 starts_on date not null, ends_on date not null, notes text, created_at timestamptz not null default now(),
 check(ends_on>=starts_on)
);
alter table runtut_private.payer_crm_profiles enable row level security;
alter table runtut_private.payer_crm_activity enable row level security;
alter table runtut_private.payer_crm_contracts enable row level security;
create index payer_crm_timeline on runtut_private.payer_crm_activity(workspace_id,payer_key,occurred_on desc,id);
create index payer_crm_next on runtut_private.payer_crm_activity(workspace_id,payer_key,due_on,id) where completed_at is null and due_on is not null;
create index payer_crm_contract_period on runtut_private.payer_crm_contracts(workspace_id,payer_key,ends_on desc,id);

create function public.hospitalops_payer_crm(w uuid, action text, payer text default null, input jsonb default '{}'::jsonb)
returns jsonb language plpgsql security definer set search_path to '' as $$
declare actor uuid := auth.uid(); manager boolean; term text; today date := (now() at time zone 'Asia/Jakarta')::date;
begin
 select m.role='owner' into manager from public.hospitalops_workspace_members m where m.workspace_id=w and m.user_id=actor;
 if not found then raise insufficient_privilege; end if;
 if action='list' then
  term:=left(lower(btrim(coalesce(input->>'query',''))),160);
  return coalesce((select jsonb_agg(to_jsonb(q) order by q.payer_name,q.payer_key) from (
   select p.payer_key,p.payer_name,p.payer_type,coalesce(m.display_name,t.pic_name) pic_name,
    a.follow_up,a.due_on,k.ends_on
   from public.hospitalops_payer_references p
   left join public.hospitalops_payer_type_pic_references t on t.workspace_id=p.workspace_id and t.name_key=runtut_private.payer_reference_key(p.payer_type)
   left join public.hospitalops_workspace_members m on m.workspace_id=p.workspace_id and m.user_id=t.pic_user_id
   left join lateral (select x.follow_up,x.due_on from runtut_private.payer_crm_activity x where x.workspace_id=w and x.payer_key=p.payer_key
       and x.completed_at is null and x.due_on is not null order by x.due_on,x.id limit 1) a on true
   left join lateral (select x.ends_on from runtut_private.payer_crm_contracts x where x.workspace_id=w and x.payer_key=p.payer_key
       and x.starts_on<=today order by x.ends_on desc,x.id limit 1) k on true
   where p.workspace_id=w and (manager or t.pic_user_id=actor)
    and (term='' or strpos(lower(p.payer_name),term)>0 or strpos(lower(p.payer_type),term)>0)
   order by p.payer_name,p.payer_key limit 41 offset greatest(0,least(coalesce((input->>'offset')::int,0),100000))
  ) q),'[]'::jsonb);
 end if;
 if not exists(select 1 from public.hospitalops_payer_references p
   left join public.hospitalops_payer_type_pic_references t on t.workspace_id=p.workspace_id and t.name_key=runtut_private.payer_reference_key(p.payer_type)
   where p.workspace_id=w and p.payer_key=payer and (manager or t.pic_user_id=actor)) then raise insufficient_privilege; end if;
 if action='detail' then
  return (select jsonb_build_object('payer_key',p.payer_key,'payer_name',p.payer_name,'payer_type',p.payer_type,'pic_name',coalesce(m.display_name,t.pic_name),
   'contact',c.contact,'channel',c.channel,
   'activity',coalesce((select jsonb_agg(to_jsonb(a) order by a.occurred_on desc,a.created_at desc) from (
    select x.id,x.kind,x.summary,x.occurred_on,x.created_at,wm.display_name actor_name
    from runtut_private.payer_crm_activity x left join public.hospitalops_workspace_members wm on wm.workspace_id=x.workspace_id and wm.user_id=x.actor_id
    where x.workspace_id=w and x.payer_key=payer order by x.occurred_on desc,x.created_at desc limit 50) a),'[]'::jsonb),
   'followups',coalesce((select jsonb_agg(to_jsonb(a) order by a.completed_at nulls first,a.due_on,a.id) from (
    select x.id,x.follow_up,x.due_on,x.completed_at from runtut_private.payer_crm_activity x where x.workspace_id=w and x.payer_key=payer and x.due_on is not null
    order by x.completed_at nulls first,x.due_on,x.id limit 50) a),'[]'::jsonb),
   'contracts',coalesce((select jsonb_agg(to_jsonb(k) order by k.starts_on desc,k.created_at desc) from (
    select x.id,x.kind,x.number,x.starts_on,x.ends_on,x.notes,x.created_at,
     case when x.starts_on>today then 'Terjadwal' when x.ends_on<today then 'Berakhir' when x.ends_on<=today+30 then 'Segera berakhir' else 'Aktif' end status
    from runtut_private.payer_crm_contracts x where x.workspace_id=w and x.payer_key=payer order by x.starts_on desc,x.created_at desc limit 50) k),'[]'::jsonb))
   from public.hospitalops_payer_references p
   left join public.hospitalops_payer_type_pic_references t on t.workspace_id=p.workspace_id and t.name_key=runtut_private.payer_reference_key(p.payer_type)
   left join public.hospitalops_workspace_members m on m.workspace_id=p.workspace_id and m.user_id=t.pic_user_id
   left join runtut_private.payer_crm_profiles c on c.workspace_id=p.workspace_id and c.payer_key=p.payer_key
   where p.workspace_id=w and p.payer_key=payer);
 elsif action='profile' then
  if length(input->>'contact')>160 or length(input->>'channel')>160 then raise invalid_parameter_value; end if;
  insert into runtut_private.payer_crm_profiles values(w,payer,nullif(btrim(input->>'contact'),''),nullif(btrim(input->>'channel'),''))
  on conflict(workspace_id,payer_key) do update set contact=excluded.contact,channel=excluded.channel;
 elsif action='activity' then
  if coalesce(length(btrim(input->>'summary')),0) not between 1 and 2000 or length(input->>'follow_up')>500 then raise invalid_parameter_value; end if;
  insert into runtut_private.payer_crm_activity(workspace_id,payer_key,actor_id,kind,occurred_on,summary,follow_up,due_on)
  values(w,payer,actor,input->>'kind',(input->>'occurred_on')::date,btrim(input->>'summary'),nullif(btrim(input->>'follow_up'),''),nullif(input->>'due_on','')::date);
 elsif action='complete' then
  update runtut_private.payer_crm_activity a set completed_at=coalesce(a.completed_at,now())
   where a.workspace_id=w and a.payer_key=payer and a.id=(input->>'id')::uuid and a.due_on is not null;
  if not found then raise sqlstate 'PT404'; end if;
 elsif action='contract' then
  if coalesce(length(btrim(input->>'number')),0) not between 1 and 160 or length(input->>'notes')>2000 then raise invalid_parameter_value; end if;
  insert into runtut_private.payer_crm_contracts(workspace_id,payer_key,actor_id,kind,number,starts_on,ends_on,notes)
  values(w,payer,actor,input->>'kind',btrim(input->>'number'),(input->>'starts_on')::date,(input->>'ends_on')::date,nullif(btrim(input->>'notes'),''));
 else raise invalid_parameter_value;
 end if;
 return 'true'::jsonb;
end;
$$;
revoke all on function public.hospitalops_payer_crm(uuid,text,text,jsonb) from public,anon;
grant execute on function public.hospitalops_payer_crm(uuid,text,text,jsonb) to authenticated;
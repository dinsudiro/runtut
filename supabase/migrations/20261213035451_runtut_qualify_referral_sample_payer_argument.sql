create or replace function runtut_private.referral_sample_match(target_workspace uuid, payer_name text, amount numeric)
returns jsonb language sql stable security invoker set search_path='' as $$
 with eligible as (
   select exists(select 1 from public.hospitalops_payer_references p where p.workspace_id=$1
    and p.payer_key=runtut_private.payer_reference_key($2)
    and runtut_private.payer_reference_key(p.payer_type)='mitra rumah sakit') as ok
 ), matches as (
   select r.sample_name from public.hospitalops_referral_sample_references r cross join eligible e
   where e.ok and r.workspace_id=$1 and r.unit_price=$3
   limit 2
 )
 select jsonb_build_object('status',case
   when not (select ok from eligible) then 'ineligible'
   when count(*)=0 then 'unmapped'
   when count(*)=1 then 'matched'
   else 'ambiguous' end,
   'name',case when count(*)=1 then min(sample_name) end)
 from matches;
$$;
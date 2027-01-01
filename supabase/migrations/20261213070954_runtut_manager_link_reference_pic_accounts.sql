create function runtut_private.hospitalops_save_payer_pic_account(w uuid,payer_key text,payer_name text,payer_type text,change_pic boolean,pic_account uuid)
returns text language plpgsql volatile security definer set search_path='' as $$
declare assigned_name text; result text;
begin
 if not exists(select 1 from public.hospitalops_workspace_members m where m.workspace_id=w and m.user_id=auth.uid() and m.role='owner')
 then raise insufficient_privilege using message='Manager access required'; end if;
 if change_pic and pic_account is not null then
   select m.display_name into assigned_name from public.hospitalops_workspace_members m where m.workspace_id=w and m.user_id=pic_account;
   if assigned_name is null then raise invalid_parameter_value using message='Select a named workspace account'; end if;
 end if;
 result:=public.hospitalops_save_payer_reference(w,payer_key,payer_name,payer_type,change_pic,assigned_name);
 if change_pic then
  update public.hospitalops_payer_type_pic_references p set pic_user_id=pic_account
  where p.workspace_id=w and p.name_key=runtut_private.payer_reference_key(payer_type);
 end if;
 return result;
end;
$$;
create function runtut_private.hospitalops_save_ucc_pic_account(w uuid,affiliate uuid,affiliate_name text,change_pic boolean,pic_account uuid)
returns uuid language plpgsql volatile security definer set search_path='' as $$
declare assigned_name text; result uuid;
begin
 if not exists(select 1 from public.hospitalops_workspace_members m where m.workspace_id=w and m.user_id=auth.uid() and m.role='owner')
 then raise insufficient_privilege using message='Manager access required'; end if;
 if change_pic and pic_account is not null then
   select m.display_name into assigned_name from public.hospitalops_workspace_members m where m.workspace_id=w and m.user_id=pic_account;
   if assigned_name is null then raise invalid_parameter_value using message='Select a named workspace account'; end if;
 elsif not change_pic and affiliate is not null then
   select a.pic_name into assigned_name from public.hospitalops_ucc_affiliates a where a.workspace_id=w and a.id=affiliate for update;
 end if;
 result:=runtut_private.hospitalops_save_ucc_affiliate(w,affiliate,affiliate_name,assigned_name);
 if change_pic then update public.hospitalops_ucc_affiliates a set pic_user_id=pic_account where a.workspace_id=w and a.id=result; end if;
 return result;
end;
$$;
create function public.hospitalops_save_payer_pic_account(w uuid,payer_key text,payer_name text,payer_type text,change_pic boolean,pic_account uuid)
returns text language sql volatile security invoker set search_path='' as $$
 select runtut_private.hospitalops_save_payer_pic_account(w,payer_key,payer_name,payer_type,change_pic,pic_account);
$$;
create function public.hospitalops_save_ucc_pic_account(w uuid,affiliate uuid,affiliate_name text,change_pic boolean,pic_account uuid)
returns uuid language sql volatile security invoker set search_path='' as $$
 select runtut_private.hospitalops_save_ucc_pic_account(w,affiliate,affiliate_name,change_pic,pic_account);
$$;
revoke all on function public.hospitalops_save_payer_pic_account(uuid,text,text,text,boolean,uuid) from public,anon,authenticated;
grant execute on function public.hospitalops_save_payer_pic_account(uuid,text,text,text,boolean,uuid) to authenticated;
revoke all on function public.hospitalops_save_ucc_pic_account(uuid,uuid,text,boolean,uuid) from public,anon,authenticated;
grant execute on function public.hospitalops_save_ucc_pic_account(uuid,uuid,text,boolean,uuid) to authenticated;
revoke all on function runtut_private.hospitalops_save_payer_pic_account(uuid,text,text,text,boolean,uuid) from public,anon,authenticated;
grant execute on function runtut_private.hospitalops_save_payer_pic_account(uuid,text,text,text,boolean,uuid) to authenticated;
revoke all on function runtut_private.hospitalops_save_ucc_pic_account(uuid,uuid,text,boolean,uuid) from public,anon,authenticated;
grant execute on function runtut_private.hospitalops_save_ucc_pic_account(uuid,uuid,text,boolean,uuid) to authenticated;
notify pgrst,'reload schema';
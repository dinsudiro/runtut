CREATE OR REPLACE FUNCTION runtut_private.hospitalops_save_payer_pic_account(w uuid, payer_key text, payer_name text, payer_type text, change_pic boolean, pic_account uuid)
 RETURNS text
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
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
  where p.workspace_id=w and p.name_key=runtut_private.payer_reference_key($4);
 end if;
 return result;
end;
$function$;
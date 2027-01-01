create function public.hospitalops_save_payer_reference(
 target_workspace uuid, current_payer_key text, new_payer_name text, new_payer_type text,
 change_pic boolean, new_pic_name text
) returns text language plpgsql volatile security invoker set search_path='' as $$
declare result text; chosen_type text := btrim(new_payer_type);
begin
 if (select auth.uid()) is null or not exists (
   select 1 from public.hospitalops_workspace_members m
   where m.workspace_id=target_workspace and m.user_id=(select auth.uid()) and m.role='owner'
 ) then raise insufficient_privilege using message='Workspace manager access required'; end if;
 if coalesce(length(chosen_type),0) not between 1 and 120 or change_pic is null
    or (change_pic and length(btrim(new_pic_name))>120) then
   raise invalid_parameter_value using message='Invalid payer reference';
 end if;
 if current_payer_key is null then
   insert into public.hospitalops_payer_references(workspace_id,payer_name,payer_type)
   values(target_workspace,btrim(new_payer_name),chosen_type) returning payer_key into result;
 else
   update public.hospitalops_payer_references
   set payer_type=chosen_type
   where workspace_id=target_workspace and payer_key=current_payer_key returning payer_key into result;
   if not found then raise sqlstate 'PT404' using message='Payer reference not found'; end if;
 end if;
 if change_pic then
   insert into public.hospitalops_payer_type_pic_references(workspace_id,payer_type,pic_name)
   values(target_workspace,chosen_type,nullif(btrim(new_pic_name),''))
   on conflict(workspace_id,name_key) do update set pic_name=excluded.pic_name;
 end if;
 return result;
end;
$$;
revoke all on function public.hospitalops_save_payer_reference(uuid,text,text,text,boolean,text) from public,anon,authenticated;
grant execute on function public.hospitalops_save_payer_reference(uuid,text,text,text,boolean,text) to authenticated;
notify pgrst,'reload schema';
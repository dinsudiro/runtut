alter table public.hospitalops_ucc_affiliates add column pic_name text
 check(pic_name is null or length(btrim(pic_name)) between 1 and 120);

create function runtut_private.hospitalops_save_ucc_affiliate(target_workspace uuid, target_affiliate uuid, new_name text, new_pic text)
returns uuid language plpgsql volatile security definer set search_path='' as $$
declare actor uuid:=auth.uid(); saved uuid;
begin
 if actor is null or not exists(
   select 1 from public.hospitalops_workspace_members m
   where m.workspace_id=target_workspace and m.user_id=actor and m.role='owner'
 ) then raise insufficient_privilege using message='Workspace manager access required'; end if;
 if coalesce(length(btrim(new_name)),0) not between 1 and 200 or length(btrim(new_pic))>120 then
   raise invalid_parameter_value using message='Invalid Teman UCC name or PIC';
 end if;
 if target_affiliate is null then
   insert into public.hospitalops_ucc_affiliates(workspace_id,affiliate_name,pic_name)
    values(target_workspace,btrim(new_name),nullif(btrim(new_pic),'')) returning id into saved;
 else
   update public.hospitalops_ucc_affiliates
    set affiliate_name=btrim(new_name),pic_name=nullif(btrim(new_pic),'')
    where workspace_id=target_workspace and id=target_affiliate returning id into saved;
   if not found then raise sqlstate 'PT404' using message='Teman UCC not found'; end if;
 end if;
 return saved;
end;
$$;
revoke all on function runtut_private.hospitalops_save_ucc_affiliate(uuid,uuid,text,text) from public,anon,authenticated;
grant execute on function runtut_private.hospitalops_save_ucc_affiliate(uuid,uuid,text,text) to authenticated;
create function public.hospitalops_save_ucc_affiliate(target_workspace uuid,target_affiliate uuid,new_name text,new_pic text)
returns uuid language sql volatile security invoker set search_path='' as $$
 select runtut_private.hospitalops_save_ucc_affiliate(target_workspace,target_affiliate,new_name,new_pic);
$$;
revoke all on function public.hospitalops_save_ucc_affiliate(uuid,uuid,text,text) from public,anon,authenticated;
grant execute on function public.hospitalops_save_ucc_affiliate(uuid,uuid,text,text) to authenticated;
notify pgrst,'reload schema';
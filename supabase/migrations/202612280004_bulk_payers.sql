create function public.runtut_import_payer_references(w uuid, entries jsonb)
returns jsonb language plpgsql security invoker set search_path='' as $$
declare r record; existing text; added integer:=0; updated integer:=0; skipped integer:=0; pic_names integer:=0;
begin
  perform runtut_private.rbac_require(w,'references');
  if jsonb_typeof(entries) is distinct from 'array' or jsonb_array_length(entries) not between 1 and 2000 then
    raise invalid_parameter_value;
  end if;
  if exists(select 1 from jsonb_to_recordset(entries) x(name text,payer_type text)
    group by runtut_private.payer_reference_key(x.name) having count(*)>1) then
    raise invalid_parameter_value using message='Penjamin duplikat';
  end if;
  for r in select * from jsonb_to_recordset(entries) x(name text,payer_type text,pic_id uuid) loop
    if coalesce(length(btrim(r.name)),0) not between 1 and 250 or coalesce(length(btrim(r.payer_type)),0) not between 1 and 120 then
      raise invalid_parameter_value;
    end if;
    select p.payer_type into existing from public.hospitalops_payer_references p
      where p.workspace_id=w and p.payer_key=runtut_private.payer_reference_key(r.name) for update;
    if existing is not null and existing=btrim(r.payer_type) and r.pic_id is null then
      skipped:=skipped+1;
    else
      perform public.hospitalops_save_payer_pic_account(w,
        case when existing is not null then runtut_private.payer_reference_key(r.name) end,
        r.name,r.payer_type,r.pic_id is not null,r.pic_id);
      if existing is null then added:=added+1;
      elsif existing is distinct from btrim(r.payer_type) then updated:=updated+1;
      else skipped:=skipped+1;
      end if;
      if r.pic_id is not null then pic_names:=pic_names+1; end if;
    end if;
  end loop;
  return jsonb_build_object('added',added,'updated',updated,'skipped',skipped,'pic',pic_names);
end;
$$;
revoke all on function public.runtut_import_payer_references(uuid,jsonb) from public, anon;
grant execute on function public.runtut_import_payer_references(uuid,jsonb) to authenticated;

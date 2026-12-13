-- Run after reservation_protection.sql. Keep existing orders and the private core's access controls.
do $migration$
declare
  fn text := pg_get_functiondef('public.shop_api_core_v1(jsonb)'::regprocedure);
  old_input text := $s$phone:=regexp_replace(coalesce(b->>'phone',''),'[\s()-]','','g');$s$;
  old_check text := $s$if source='online' and phone!~'^0[0-9]{8,9}$' then raise exception '請輸入有效電話';end if;$s$;
  new_input text := $s$phone:=case when source='online' then coalesce(b->>'phone','') else '' end;$s$;
  new_check text := $s$if source='online' and phone!~'^[0-9]{3}$' then raise exception '請輸入電話末三碼（3 位數字）';end if;$s$;
begin
  if strpos(fn,new_check)>0 and strpos(fn,new_input)>0 then return; end if;
  if strpos(fn,old_input)=0 or strpos(fn,old_check)=0 then
    raise exception '既有電話驗證規則已變更，請先核對核心函式';
  end if;
  execute replace(replace(fn,old_input,new_input),old_check,new_check);
end
$migration$;

-- 先執行 reservation_protection.sql，再執行本檔。交易式、可重跑，不刪除訂單。
begin;
create table if not exists public.shop_inventory (
 day date not null, item_id int not null, prepared int not null check(prepared>=0),
 remaining int not null check(remaining>=0), primary key(day,item_id)
);
alter table public.shop_inventory enable row level security;
revoke all on public.shop_inventory from public,anon,authenticated;
update public.shop_settings set config=config||jsonb_build_object('soldOut','[]'::jsonb,'pendingLimit',coalesce((config->>'pendingLimit')::int,3),'maxWait',coalesce((config->>'maxWait')::int,30));
do $$begin
 if to_regprocedure('public.shop_api_queue_v2(jsonb)') is null then
  alter function public.shop_api(jsonb) rename to shop_api_queue_v2;
 end if;
end;$$;
revoke all on function public.shop_api_queue_v2(jsonb) from public,anon,authenticated;
create or replace function public.shop_api(b jsonb) returns jsonb language plpgsql security definer set search_path='' as $$
declare
 act text:=coalesce(b->>'action','read'); d date:=(now() at time zone 'Asia/Taipei')::date;
 cfg jsonb; result jsonb; inv jsonb; sold jsonb; i record; old public.shop_orders%rowtype;
 already boolean:=false; lim int; wait_limit int; item int; n int; mode text;
 opens time; closes time; pickup_at timestamptz; cutoff timestamptz; local_now time:=(now() at time zone 'Asia/Taipei')::time;
 slot_limit int; used int; sides_used int; slot_row jsonb; options jsonb:='[]'; immediate_count int;
 jobs jsonb; plan jsonb; row_plan jsonb; ahead int; tracked jsonb;
begin
 if act<>'read' then perform 1 from public.shop_settings where id=1 for update;end if;
 select config into cfg from public.shop_settings where id=1;
 opens:=coalesce(cfg->>'opens','10:00')::time;
 closes:=coalesce(cfg->>'closes','20:00')::time;
 cutoff:=(d+closes) at time zone 'Asia/Taipei';
 slot_limit:=least(coalesce((cfg->>'capacity')::int,15),greatest(1,15/greatest(1,(cfg->>'minutes')::int)));
 select count(*) into immediate_count from public.shop_orders where day=d and status='pending' and coalesce(payload->>'slot','') in ('','asap');
 if act='inventory' then
  if not exists(select 1 from public.staff_users where user_id=auth.uid()) then raise exception '需要店家權限';end if;
  item:=(b->>'itemId')::int;n:=(b->>'quantity')::int;mode:=b->>'mode';
  if item is null or not exists(select 1 from public.menu_items where id=item) then raise exception '餐點不存在';end if;
  if n is null or n<0 or n>9999 then raise exception '份數需為 0–9999 整數';end if;
  if mode='initial' then
   insert into public.shop_inventory values(d,item,n,n) on conflict do nothing;
   if not found then raise exception '今日已設定備料，請使用追加或損耗';end if;
  elsif mode='add' then
   update public.shop_inventory set prepared=prepared+n,remaining=remaining+n where day=d and item_id=item;
   if not found then raise exception '請先設定今日備料';end if;
  elsif mode='loss' then
   update public.shop_inventory set remaining=remaining-n where day=d and item_id=item and remaining>=n;
   if not found then raise exception '損耗不得超過目前可售份數';end if;
  else raise exception '無效備料操作';end if;
  return jsonb_build_object('ok',true,'featureVersion',3,'queueVersion',2);
 end if;
 if act='service' then
  if not exists(select 1 from public.staff_users where user_id=auth.uid()) then raise exception '需要店家權限';end if;
  opens:=coalesce(b->>'opens',opens::text)::time;closes:=coalesce(b->>'closes',closes::text)::time;
  if opens>=closes then raise exception '營業開始時間需早於結束時間';end if;
  if exists(select 1 from public.shop_orders where day=d and status in ('pending','preparing') and nullif(nullif(payload->>'slot',''),'asap')::timestamptz>(d+closes) at time zone 'Asia/Taipei') then raise exception '打烊時間早於既有預約';end if;
  lim:=(b->>'pendingLimit')::int;wait_limit:=(b->>'maxWait')::int;
  if lim is null or lim<1 or lim>50 or wait_limit is null or wait_limit<3 or wait_limit>180 then raise exception '未接單上限 1–50 筆，等待上限 3–180 分鐘';end if;
 end if;
 if act='create' then
  select exists(select 1 from public.shop_orders where id=(b->>'requestId')::uuid) into already;
  if not already then
   -- 店家現場單也納入容量，避免把線上暫停當成無限現場接單。
   if local_now<opens or local_now>=closes then raise exception '目前非營業時間';end if;
   if b->>'source'='onsite' or coalesce(b->>'slot','') in ('','asap') then
    if immediate_count>=coalesce((cfg->>'pendingLimit')::int,3) then raise exception '即時未接單已達上限，請選預約時段';end if;
   else
    pickup_at:=(b->>'slot')::timestamptz;
    if pickup_at<=now() or pickup_at>cutoff or mod(extract(epoch from pickup_at),900)<>0 then raise exception '請選擇營業時間內的有效時段';end if;
    select coalesce(sum((line->>'qty')::int),0) into used from public.shop_orders o cross join lateral jsonb_array_elements(o.payload->'items') line
     where o.day=d and o.status<>'cancelled' and nullif(nullif(o.payload->>'slot',''),'asap')::timestamptz=pickup_at;
    if used+(select sum((value->>'qty')::int) from jsonb_array_elements(b->'items'))>slot_limit then raise exception '本時段剩餘份數不足';end if;
   end if;
   if jsonb_typeof(b->'items') is distinct from 'array' then raise exception '餐點格式錯誤';end if;
   for i in select (value->>'id')::int id,sum((value->>'qty')::int)::int qty from jsonb_array_elements(b->'items') group by (value->>'id')::int loop
    if i.qty<=0 then raise exception '份數錯誤';end if;
    update public.shop_inventory set remaining=remaining-i.qty where day=d and item_id=i.id and remaining>=i.qty;
    if not found then raise exception '餐點尚未備料或庫存不足，請重新選購';end if;
   end loop;
  end if;
 elsif act='update' then
  select * into old from public.shop_orders where id=(b->>'id')::uuid;
 end if;
 result:=public.shop_api_queue_v2(b);
 if act='create' and not already then
  -- 以原始 API 驗證後的訂單計算附餐。41 是單點配菜，每樣扣一份。
  select coalesce(sum(jsonb_array_length(line->'sides')*(line->>'qty')::int),0) into sides_used
   from public.shop_orders o cross join lateral jsonb_array_elements(o.payload->'items') line where o.id=(result->>'id')::uuid and (line->>'id')::int<>41;
  if sides_used>0 then
   update public.shop_inventory set remaining=remaining-sides_used where day=d and item_id=41 and remaining>=sides_used;
   if not found then raise exception '配菜庫存不足，請調整餐點';end if;
  end if;
  update public.shop_orders set payload=payload||jsonb_build_object('inventoryDay',d,'reservedSides',sides_used) where id=(result->>'id')::uuid;
  if (result->'queueEstimate'->>'end')::timestamptz>cutoff then raise exception '預計製作超過營業時間';end if;
  if coalesce(b->>'slot','asap')='asap' or b->>'source'='onsite' then
   if ceil(extract(epoch from ((result->'queueEstimate'->>'end')::timestamptz-now()))/60)>coalesce((cfg->>'maxWait')::int,30) then raise exception '即時單預估等待超過上限，請選較晚預約時段';end if;
  end if;
 elsif act='update' and b->>'status'='cancelled' and old.status='pending' and old.payload?'inventoryDay' then
  if (old.payload->>'reservedSides')::int>0 then
   update public.shop_inventory set remaining=remaining+(old.payload->>'reservedSides')::int where day=(old.payload->>'inventoryDay')::date and item_id=41;
  end if;
  for i in select (value->>'id')::int id,sum((value->>'qty')::int)::int qty from jsonb_array_elements(old.payload->'items') group by (value->>'id')::int loop
   update public.shop_inventory set remaining=remaining+i.qty where day=(old.payload->>'inventoryDay')::date and item_id=i.id;
  end loop;
 elsif act='service' then
  update public.shop_settings set config=config||jsonb_build_object('pendingLimit',lim,'maxWait',wait_limit,'opens',to_char(opens,'HH24:MI'),'closes',to_char(closes,'HH24:MI'));
 elsif act='read' then
  select coalesce(jsonb_object_agg(item_id::text,jsonb_build_object('prepared',prepared,'remaining',remaining)),'{}') into inv from public.shop_inventory where day=d;
  select coalesce(jsonb_agg(id),'[]') into sold from public.menu_items where coalesce((inv->id::text->>'remaining')::int,0)=0;
  result:=result||jsonb_build_object('inventory',inv,'config',(result->'config')||jsonb_build_object('pendingLimit',coalesce((cfg->>'pendingLimit')::int,3),'maxWait',coalesce((cfg->>'maxWait')::int,30),'soldOut',sold),'pendingCount',immediate_count);
  if local_now>=opens and local_now<closes then
   for slot_row in select value from jsonb_array_elements(result->'slots') loop
    if slot_row->>'time'='asap' then
     if immediate_count<coalesce((cfg->>'pendingLimit')::int,3) and now()+make_interval(mins=>(result->>'wait')::int)<=cutoff then options:=options||jsonb_build_array(slot_row);end if;
    else
     pickup_at:=(slot_row->>'time')::timestamptz;
     if pickup_at>cutoff or pickup_at<=now() then continue;end if;
     select coalesce(sum((line->>'qty')::int),0) into used from public.shop_orders o cross join lateral jsonb_array_elements(o.payload->'items') line
      where o.day=d and o.status<>'cancelled' and nullif(nullif(o.payload->>'slot',''),'asap')::timestamptz=pickup_at;
     options:=options||jsonb_build_array(slot_row||jsonb_build_object('remaining',greatest(0,least(slot_limit-used,(slot_row->>'remaining')::int))));
    end if;
   end loop;
  end if;
  result:=result||jsonb_build_object('slots',options,'rulesVersion',4,'config',(result->'config')||jsonb_build_object('opens',to_char(opens,'HH24:MI'),'closes',to_char(closes,'HH24:MI')));
  tracked:=result->'order';
  if tracked is not null and tracked<>'null'::jsonb and tracked->>'status' in('pending','preparing') then
   select coalesce(jsonb_agg((to_jsonb(o)-'payload')||o.payload),'[]') into jobs from public.shop_orders o where day=(tracked->>'day')::date and status in('pending','preparing');
   plan:=public._shop_schedule(jobs,(cfg->>'minutes')::int,now());
   select value into row_plan from jsonb_array_elements(plan->'rows') where value->>'id'=tracked->>'id';
   select count(*) into ahead from jsonb_array_elements(plan->'rows') with ordinality r(value,pos) where r.pos<(select q.pos from jsonb_array_elements(plan->'rows') with ordinality q(value,pos) where q.value->>'id'=tracked->>'id');
   result:=result||jsonb_build_object('trackingEstimate',jsonb_build_object('start',row_plan->'start','end',row_plan->'end','ahead',ahead,'asOf',now()));
  end if;
 end if;
 return result||jsonb_build_object('featureVersion',3);
end;$$;
revoke all on function public.shop_api(jsonb) from public;
grant execute on function public.shop_api(jsonb) to anon,authenticated;
commit;

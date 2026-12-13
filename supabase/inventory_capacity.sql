-- 先執行 reservation_protection.sql，再執行本檔。交易式、可重跑，不刪除訂單。
begin;
create table if not exists public.shop_inventory (
 day date not null, item_id int not null, prepared int not null check(prepared>=0),
 remaining int not null check(remaining>=0), primary key(day,item_id)
);
alter table public.shop_inventory enable row level security;
revoke all on public.shop_inventory from public,anon,authenticated;
-- ids 0–41 retain legacy balances. 100–122 are shared stock units.
create table if not exists public.prep_changes(
 day date not null, at_time timestamptz not null default clock_timestamp(),
 item int not null, amount int not null, kind text not null
);
alter table public.prep_changes enable row level security;
revoke all on public.prep_changes from public,anon,authenticated;
create or replace function public._prep_base(id int) returns int language sql immutable set search_path='' as $$
 select (array[101,100,102,103,104,105,106,107,102,100,106,108,109,104,103,110,101,107,111,112,101,100,102,113,104,103,106,110,107,114,100,109,103,106,110,101,102,104,107,121,122])[id+1]
$$;
revoke all on function public._prep_base(int) from public,anon,authenticated;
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
 shared boolean; is_staff boolean; entry jsonb; before_row public.shop_inventory%rowtype;
 raw_items jsonb; clean_items jsonb; line_item jsonb; picked jsonb; amounts jsonb:='{}'; idx int; part int;
 greens text[]:=array['高麗菜','花椰菜','炒豆芽','紅蘿蔔炒蛋','滷豆干','玉米'];
 jobs jsonb; plan jsonb; row_plan jsonb; ahead int; tracked jsonb;
begin
 if act<>'read' then perform 1 from public.shop_settings where id=1 for update;end if;
 select config into cfg from public.shop_settings where id=1;
 opens:=coalesce(cfg->>'opens','10:00')::time;
 closes:=coalesce(cfg->>'closes','20:00')::time;
 cutoff:=(d+closes) at time zone 'Asia/Taipei';
 slot_limit:=least(coalesce((cfg->>'capacity')::int,15),greatest(1,15/greatest(1,(cfg->>'minutes')::int)));
 select count(*) into immediate_count from public.shop_orders where day=d and status='pending' and source='online' and coalesce(payload->>'slot','') in ('','asap');
 -- Existing legacy stock stays in use through the end of that Taipei day.
 shared:=not exists(select 1 from public.shop_inventory where day=d and item_id<100);
 is_staff:=exists(select 1 from public.staff_users where user_id=auth.uid());
 -- Fast path for the POS order board. Never expose this feed to guests.
 if act='read' and coalesce((b->>'ordersOnly')::boolean,false) then
  if not is_staff or not coalesce((b->>'staff')::boolean,false) then raise exception '需要店家權限';end if;
  select coalesce(jsonb_agg((to_jsonb(o)-'payload')||o.payload order by o.created),'[]'),
         coalesce(jsonb_agg((to_jsonb(o)-'payload')||o.payload) filter(where o.status in ('pending','preparing')),'[]')
    into tracked,jobs from public.shop_orders o where o.day=d;
  return jsonb_build_object('ordersOnly',true,'queueVersion',2,'orders',tracked,
    'day',d,'pendingCount',immediate_count,'queuePlan',public._shop_schedule(jobs,(cfg->>'minutes')::int,now()),
    'paused',(select s.paused from public.shop_settings s where s.id=1),'config',cfg);
 end if;
 -- Keep accepted reservations in the scheduling queue until actual production begins.
 if act in ('accept','earlyStart') then
  if not is_staff then raise exception '需要店家權限';end if;
  select * into old from public.shop_orders where id=(b->>'id')::uuid and day=d and source='online' and status='pending' for update;
  if not found or coalesce(old.payload->>'slot','') in ('','asap') then raise exception '請選擇今日尚未製作的預約單';end if;
  update public.shop_orders set payload=payload||jsonb_build_object('acceptedAt',coalesce(payload->>'acceptedAt',now()::text)) where id=old.id;
  if act='earlyStart' then
   if exists(select 1 from public.shop_orders where day=d and status='preparing') then raise exception '目前有餐點製作中，請先接單等候';end if;
   select sum((x->>'qty')::int)*(cfg->>'minutes')::int into n from jsonb_array_elements(old.payload->'items') x;
   if now()+make_interval(mins=>n)>cutoff then raise exception '製作時間超出營業時間';end if;
   perform public.shop_api_core_v1(jsonb_build_object('action','update','id',old.id,'status','preparing'));
   update public.shop_orders set payload=payload||jsonb_build_object('productionStartedAt',now(),'productionMinutes',n) where id=old.id;
   select coalesce(jsonb_agg((to_jsonb(o)-'payload')||o.payload),'[]') into jobs from public.shop_orders o where day=d and status in ('pending','preparing');
   plan:=public._shop_schedule(jobs,(cfg->>'minutes')::int,now());
   if not (plan->>'feasible')::boolean then raise exception '提前製作會影響其他預約，請先接單等候';end if;
   if exists(select 1 from jsonb_array_elements(plan->'rows') r where r->>'kind'='immediate' and (r->>'end')::timestamptz>least(cutoff,now()+make_interval(mins=>coalesce((cfg->>'maxWait')::int,30)))) then raise exception '提前製作會使即時單等候過久，請先接單等候';end if;
  end if;
  return jsonb_build_object('ok',true,'queueVersion',2,'featureVersion',3);
 end if;
 if act='prep' then
  if not is_staff then raise exception '需要店家權限';end if;
  if not shared or (b->>'day')::date is distinct from d then raise exception '備料日期或版本已變更，請重新整理';end if;
  if jsonb_typeof(b->'changes') is distinct from 'array' or jsonb_array_length(b->'changes') not between 1 and 23 then raise exception '請選擇備料';end if;
  for entry in select value from jsonb_array_elements(b->'changes') loop
   item:=(entry->>'id')::int; n:=(entry->>'qty')::int; mode:=entry->>'mode';
   if item is null or item not between 100 and 122 or n is null or n not between 0 and 9999 then raise exception '食材或份數無效';end if;
   select * into before_row from public.shop_inventory where day=d and item_id=item;
   if before_row.prepared is distinct from (entry->>'expected')::int or before_row.remaining is distinct from (entry->>'left')::int then raise exception '庫存已變動，請核對後再儲存';end if;
   if mode='initial' and before_row.item_id is null then
    insert into public.shop_inventory values(d,item,n,n);
   elsif mode='add' and before_row.prepared+n<=9999 and n>0 then
    update public.shop_inventory set prepared=prepared+n,remaining=remaining+n where day=d and item_id=item;
   elsif mode='loss' and before_row.remaining>=n and n>0 then
    update public.shop_inventory set remaining=remaining-n where day=d and item_id=item;
   else raise exception '請核對份數及備料狀態';end if;
   insert into public.prep_changes(day,item,amount,kind) values(d,item,n,mode);
  end loop;
  return jsonb_build_object('ok',true);
 end if;
 if act='inventory' then
  if shared then raise exception '請重新整理後使用新版備料頁';end if;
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
    if b->>'source' is distinct from 'onsite' and immediate_count>=coalesce((cfg->>'pendingLimit')::int,3) then raise exception '即時未接單已達上限，請選預約時段';end if;
   else
    pickup_at:=(b->>'slot')::timestamptz;
    if pickup_at<=now() or pickup_at>cutoff or mod(extract(epoch from pickup_at),900)<>0 then raise exception '請選擇營業時間內的有效時段';end if;
    select coalesce(sum((line->>'qty')::int),0) into used from public.shop_orders o cross join lateral jsonb_array_elements(o.payload->'items') line
     where o.day=d and o.status<>'cancelled' and nullif(nullif(o.payload->>'slot',''),'asap')::timestamptz=pickup_at;
    if used+(select sum((value->>'qty')::int) from jsonb_array_elements(b->'items'))>slot_limit then raise exception '本時段剩餘份數不足';end if;
   end if;
   if jsonb_typeof(b->'items') is distinct from 'array' then raise exception '餐點格式錯誤';end if;
   if shared then
    if (b->>'prepVersion') is distinct from '5' then raise exception '庫存版本已更新，請重新整理後再選餐';end if;
    raw_items:=b->'items';
    -- The legacy core expects no choices for a standalone side. Restore validated selections below.
    select jsonb_agg(case when x->>'id'='41' then x||jsonb_build_object('sides','[]'::jsonb) else x end order by ord)
     into clean_items from jsonb_array_elements(raw_items) with ordinality t(x,ord);
    b:=b||jsonb_build_object('items',clean_items);
   else
    if b->>'prepVersion'='5' then raise exception '請重新整理';end if;
   for i in select (value->>'id')::int id,sum((value->>'qty')::int)::int qty from jsonb_array_elements(b->'items') group by (value->>'id')::int loop
    if i.qty<=0 then raise exception '份數錯誤';end if;
    update public.shop_inventory set remaining=remaining-i.qty where day=d and item_id=i.id and remaining>=i.qty;
    if not found then raise exception '餐點尚未備料或庫存不足，請重新選購';end if;
   end loop;
   end if;
  end if;
 elsif act='update' then
  select * into old from public.shop_orders where id=(b->>'id')::uuid;
 end if;
 result:=public.shop_api_queue_v2(b);
 if act='create' and not already then
  if shared then
   select payload->'items' into clean_items from public.shop_orders where id=(result->>'id')::uuid;
   if jsonb_array_length(clean_items) is distinct from jsonb_array_length(raw_items) or coalesce(jsonb_array_length(clean_items),0)=0 then raise exception '餐點明細不符';end if;
   for idx in 0..jsonb_array_length(clean_items)-1 loop
    line_item:=clean_items->idx;item:=(line_item->>'id')::int;n:=(line_item->>'qty')::int;
    if n is null or n<1 or item is null or item not between 0 and 41 or item is distinct from (raw_items->idx->>'id')::int then raise exception '餐點資料有誤';end if;
    if item=41 then
     picked:=raw_items->idx->'sides';
     if jsonb_array_length(picked) is distinct from 1 then raise exception '請選一樣單點配菜';end if;
     clean_items:=jsonb_set(clean_items,array[idx::text,'sides'],picked);
    else
     part:=public._prep_base(item);picked:=coalesce(line_item->'sides','[]');
     amounts:=amounts||jsonb_build_object(part::text,coalesce((amounts->>part::text)::int,0)+n);
    end if;
    for i in select value from jsonb_array_elements_text(picked) loop
     part:=114+array_position(greens,i.value);
     if part is null then raise exception '配菜名稱有誤';end if;
     amounts:=amounts||jsonb_build_object(part::text,coalesce((amounts->>part::text)::int,0)+n);
    end loop;
   end loop;
   for i in select key::int id,value::int qty from jsonb_each_text(amounts) loop
    update public.shop_inventory set remaining=remaining-i.qty where day=d and item_id=i.id and remaining>=i.qty;
    if not found then raise exception '餐點或配菜庫存不足，請重新選購';end if;
    insert into public.prep_changes(day,item,amount,kind) values(d,i.id,i.qty,'order');
   end loop;
   update public.shop_orders set payload=payload||jsonb_build_object('inventoryDay',d,'items',clean_items,'prepDebit',amounts) where id=(result->>'id')::uuid;
  else
  -- 以原始 API 驗證後的訂單計算附餐。41 是單點配菜，每樣扣一份。
  select coalesce(sum(jsonb_array_length(line->'sides')*(line->>'qty')::int),0) into sides_used
   from public.shop_orders o cross join lateral jsonb_array_elements(o.payload->'items') line where o.id=(result->>'id')::uuid and (line->>'id')::int<>41;
  if sides_used>0 then
   update public.shop_inventory set remaining=remaining-sides_used where day=d and item_id=41 and remaining>=sides_used;
   if not found then raise exception '配菜庫存不足，請調整餐點';end if;
  end if;
  update public.shop_orders set payload=payload||jsonb_build_object('inventoryDay',d,'reservedSides',sides_used) where id=(result->>'id')::uuid;
  end if;
  if (result->'queueEstimate'->>'end')::timestamptz>cutoff then raise exception '預計製作超過營業時間';end if;
  if coalesce(b->>'slot','asap')='asap' or b->>'source'='onsite' then
   if ceil(extract(epoch from ((result->'queueEstimate'->>'end')::timestamptz-now()))/60)>coalesce((cfg->>'maxWait')::int,30) then raise exception '即時單預估等待超過上限，請選較晚預約時段';end if;
  end if;
  if b->>'source'='onsite' then
   update public.shop_orders set payload=payload||jsonb_build_object('acceptedAt',now())
    where id=(result->>'id')::uuid and source='onsite' and day=d and status='pending';
   if (result->'queueEstimate'->>'start')::timestamptz<=now()
    and not exists(select 1 from public.shop_orders where day=d and status='preparing') then
    select coalesce(jsonb_agg((to_jsonb(o)-'payload')||o.payload),'[]') into jobs from public.shop_orders o where day=d and status in ('pending','preparing');
    plan:=public._shop_schedule(jobs,(cfg->>'minutes')::int,now());
    if (plan->>'feasible')::boolean and plan->'rows'->0->>'id'=result->>'id' then
     perform public.shop_api_queue_v2(jsonb_build_object('action','update','id',result->>'id','status','preparing'));
     result:=result||jsonb_build_object('started',true);
    end if;
   end if;
  end if;
 elsif act='update' and b->>'status'='cancelled' and old.status='pending' and old.payload?'inventoryDay' then
  if old.payload?'prepDebit' then
   for i in select key::int id,value::int qty from jsonb_each_text(old.payload->'prepDebit') loop
    update public.shop_inventory set remaining=remaining+i.qty where day=(old.payload->>'inventoryDay')::date and item_id=i.id;
    insert into public.prep_changes(day,item,amount,kind) values((old.payload->>'inventoryDay')::date,i.id,i.qty,'cancel');
   end loop;
  else
  if (old.payload->>'reservedSides')::int>0 then
   update public.shop_inventory set remaining=remaining+(old.payload->>'reservedSides')::int where day=(old.payload->>'inventoryDay')::date and item_id=41;
  end if;
  for i in select (value->>'id')::int id,sum((value->>'qty')::int)::int qty from jsonb_array_elements(old.payload->'items') group by (value->>'id')::int loop
   update public.shop_inventory set remaining=remaining+i.qty where day=(old.payload->>'inventoryDay')::date and item_id=i.id;
  end loop;
  end if;
 elsif act='service' then
  update public.shop_settings set config=config||jsonb_build_object('pendingLimit',lim,'maxWait',wait_limit,'opens',to_char(opens,'HH24:MI'),'closes',to_char(closes,'HH24:MI'));
 elsif act='read' then
  select coalesce(jsonb_object_agg(item_id::text,jsonb_build_object('prepared',prepared,'remaining',remaining)),'{}') into inv from public.shop_inventory where day=d;
  select coalesce(jsonb_agg(id),'[]') into sold from public.menu_items where coalesce((inv->id::text->>'remaining')::int,0)=0;
  result:=result||jsonb_build_object('inventory',inv,'config',(result->'config')||jsonb_build_object('pendingLimit',coalesce((cfg->>'pendingLimit')::int,3),'maxWait',coalesce((cfg->>'maxWait')::int,30),'soldOut',sold),'pendingCount',immediate_count);
  if shared then
   select coalesce(jsonb_agg(id),'[]') into sold from public.menu_items where
    case when id=41 then not exists(select 1 from generate_series(115,120) k where (inv->k::text->>'remaining')::int>0)
    else coalesce((inv->public._prep_base(id)::text->>'remaining')::int,0)=0 end;
   result:=jsonb_set(result,'{config,soldOut}',sold)||jsonb_build_object('prepVersion',5,'prepDay',d);
   if is_staff and coalesce((b->>'staff')::boolean,false) then
    result:=result||jsonb_build_object('yesterday',(select coalesce(jsonb_object_agg(item_id::text,prepared),'{}') from public.shop_inventory where day=d-1 and item_id>=100),
     'changes',(select coalesce(jsonb_agg(to_jsonb(c) order by at_time desc),'[]') from (select pc.item,kind,amount,at_time from public.prep_changes pc where day=d order by at_time desc limit 60)c));
   end if;
  else result:=result||jsonb_build_object('legacyUntil',d);end if;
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
  if not (is_staff and coalesce((b->>'staff')::boolean,false)) then
   -- Customers see only availability. Slot capacity is independent of ingredient balances.
   result:=result-'inventory'-'changes'-'yesterday'-'orders'-'queuePlan';
   if shared then
    select coalesce(jsonb_agg(id),'[]') into sold from public.menu_items
     where (result->'config'->'soldOut') @> jsonb_build_array(id)
      or (id between 0 and 7 or id between 20 and 29) and
        (select count(*) from generate_series(115,120) k where (inv->k::text->>'remaining')::int>0)<3;
    result:=jsonb_set(result,'{config,soldOut}',sold);
   end if;
   result:=result||jsonb_build_object('availableSides',
     (select coalesce(jsonb_agg(greens[k-114] order by k),'[]') from generate_series(115,120) k where (inv->k::text->>'remaining')::int>0),
     'canAddSides',shared or coalesce((inv->'41'->>'remaining')::int,0)>=3,
     'canAddPair',shared or coalesce((inv->'41'->>'remaining')::int,0)>=2);
   if jsonb_typeof(result->'order')='object' then
    result:=jsonb_set(result,'{order}',(result->'order')-'prepDebit'-'reservedSides'-'inventoryDay');
   end if;
  end if;
  tracked:=result->'order';
  if tracked is not null and tracked<>'null'::jsonb and tracked->>'status' in('pending','preparing') then
   select coalesce(jsonb_agg((to_jsonb(o)-'payload')||o.payload),'[]') into jobs from public.shop_orders o where day=(tracked->>'day')::date and status in('pending','preparing');
   plan:=public._shop_schedule(jobs,(cfg->>'minutes')::int,now());
   select value into row_plan from jsonb_array_elements(plan->'rows') where value->>'id'=tracked->>'id';
   select count(*) into ahead from jsonb_array_elements(plan->'rows') with ordinality r(value,pos) where r.pos<(select q.pos from jsonb_array_elements(plan->'rows') with ordinality q(value,pos) where q.value->>'id'=tracked->>'id');
   result:=result||jsonb_build_object('trackingEstimate',jsonb_build_object('start',row_plan->'start','end',row_plan->'end','ahead',ahead,'asOf',now()));
  end if;
 end if;
 return result||jsonb_build_object('featureVersion',3,'acceptVersion',1);
end;$$;
revoke all on function public.shop_api(jsonb) from public;
grant execute on function public.shop_api(jsonb) to anon,authenticated;
commit;

const {PGlite}=require('@electric-sql/pglite');const fs=require('fs'),assert=require('assert');
(async()=>{const db=new PGlite();
// 固定台北 13:05，避免非營業時段執行測試失敗。
const fixed=sql=>sql.replaceAll('now()',"(timestamptz '2026-12-13 13:05:00+08')");
await db.exec(fixed(`create role anon;create role authenticated;create schema auth;create function auth.uid() returns uuid language sql as $$select nullif(current_setting('test.uid',true),'')::uuid$$;create table public.staff_users(user_id uuid);insert into staff_users values('00000000-0000-0000-0000-000000000001');create table shop_settings(id int,config jsonb);insert into shop_settings values(1,'{"minutes":3,"soldOut":[],"capacity":15}');create table menu_items(id int);insert into menu_items values(1),(2),(41);create table shop_orders(id uuid primary key,day date,status text,source text,payload jsonb);
create function shop_api(b jsonb) returns jsonb language plpgsql set search_path=public as $$declare act text:=b->>'action';r jsonb;begin
if act='create' then
insert into shop_orders values((b->>'requestId')::uuid,(now() at time zone 'Asia/Taipei')::date,'pending',coalesce(b->>'source','online'),jsonb_build_object('created',now(),'items',b->'items','slot',nullif(b->>'slot','asap'))) on conflict do nothing;return jsonb_build_object('id',b->>'requestId');
elsif act='update' then update shop_orders set status=b->>'status' where id=(b->>'id')::uuid;return '{}';
elsif act='service' then update shop_settings set config=b;return '{}';
else select jsonb_build_object('config',config,'slots','[{"time":"asap"},{"time":"2026-12-13T18:00:00+08:00"},{"time":"2026-12-13T23:45:00+08:00"}]'::jsonb,'order',(select (to_jsonb(o)-'payload')||payload from shop_orders o where id=nullif(b->>'track','')::uuid)) into r from shop_settings;return r;end if;end;$$;`));
await db.exec(fixed(fs.readFileSync('supabase/reservation_protection.sql','utf8')));await db.exec(fixed(fs.readFileSync('supabase/inventory_capacity.sql','utf8')));await db.exec(fixed(fs.readFileSync('supabase/inventory_capacity.sql','utf8')));
const call=async b=>(await db.query('select shop_api($1::jsonb) r',[JSON.stringify(b)])).rows[0].r;const fail=async(b,rx)=>{await assert.rejects(()=>call(b),rx)};const staff=()=>db.exec("select set_config('test.uid','00000000-0000-0000-0000-000000000001',false)");const id=n=>`00000000-0000-4000-8000-${String(n).padStart(12,'0')}`;const order=(n,qty=1)=>({action:'create',requestId:id(n),slot:'asap',items:[{id:1,qty}]});
await fail({action:'inventory',itemId:1,quantity:3,mode:'initial'},/店家權限/);await staff();await call({action:'inventory',itemId:1,quantity:3,mode:'initial'});await fail({action:'inventory',itemId:1,quantity:3,mode:'initial'},/已設定/);await call(order(1,2));let r=await call({action:'read',track:id(1)});assert.equal(r.inventory['1'].remaining,1);assert.equal(r.trackingEstimate.ahead,0);await call(order(1,2));assert.equal((await call({action:'read'})).inventory['1'].remaining,1);await fail(order(2,2),/庫存不足/);await call(order(2));assert((await call({action:'read'})).config.soldOut.includes(1));await call({action:'update',id:id(1),status:'cancelled'});assert.equal((await call({action:'read'})).inventory['1'].remaining,2);await call({action:'inventory',itemId:1,quantity:2,mode:'add'});await call({action:'inventory',itemId:1,quantity:1,mode:'loss'});assert.equal((await call({action:'read'})).inventory['1'].remaining,3);
await call({action:'service',minutes:3,pendingLimit:1,maxWait:30});await fail(order(3),/未接單已達/);assert.equal((await call({action:'read'})).inventory['1'].remaining,3);
await call({action:'service',minutes:3,pendingLimit:5,maxWait:3});await fail(order(4),/等待超過/);assert.equal((await call({action:'read'})).inventory['1'].remaining,3);assert.equal((await db.query('select count(*) n from shop_orders')).rows[0].n,2);

await call({action:'update',id:id(2),status:'cancelled'});
await call({action:'service',capacity:15,minutes:3,pendingLimit:3,maxWait:30,opens:'10:00',closes:'20:00'});
await call({action:'inventory',itemId:1,mode:'add',quantity:20});
await call({action:'inventory',itemId:41,mode:'initial',quantity:12});
const meal=n=>({...order(n),items:[{id:1,qty:1,sides:['高麗菜','花椰菜','玉米']}]});
const dinner=n=>({...meal(n),slot:'2026-12-13T18:00:00+08:00'});
const read=()=>call({action:'read'});
await fail({...dinner(9),slot:'2026-12-13T23:45:00+08:00'},/營業時間/);
for(let n=10;n<=12;n++)await call(dinner(n));
r=await read();assert.equal(r.rulesVersion,4);assert.equal(r.pendingCount,0);
assert.equal(r.slots.length,2);assert.equal(r.slots[1].remaining,2);
await fail({...dinner(13),items:[{id:1,qty:3}]},/剩餘份數不足/);
await call(meal(14));await call(meal(14));r=await read();
assert.equal(r.pendingCount,1);assert.equal(r.inventory[41].remaining,0);
await fail(meal(15),/配菜庫存不足/);
assert.equal((await read()).inventory[1].remaining,r.inventory[1].remaining);
await call({action:'update',id:id(14),status:'cancelled'});
assert.equal((await read()).inventory[41].remaining,3);
await call({...order(16),items:[{id:41,qty:1}]});
await fail(meal(17),/配菜庫存不足/);
await call(order(18));await call(order(19));await fail(order(20),/未接單已達/);
await call({...order(21),slot:dinner(21).slot});assert.equal((await read()).pendingCount,3);
await fail({action:'service',minutes:3,pendingLimit:3,maxWait:30,opens:'10:00',closes:'17:00'},/早於既有預約/);
console.log('PASS: 3 dinner reservations + immediate, slot 5→2, shared sides 12→0→3, rollback, opening hours, independent caps');
console.log('PASS: migration/re-run, staff authorization, stock, duplicate request, shortage rollback, sold-out, pending cancellation release, add/loss, cap, wait-limit rollback, private tracking');await db.close()})().catch(e=>{console.error(e);process.exit(1)});

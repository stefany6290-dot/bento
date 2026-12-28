/* 丼物園介面：一般 JavaScript，沒有 React、TypeScript 或編譯步驟。 */
(() => {
'use strict';
const {menu,sides}=window.BentoMenu, API=window.BentoAPI;
const merchantPlatform=document.body.dataset.platform==='staff';
const $=s=>document.querySelector(s), esc=v=>String(v??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const money=n=>'$'+Number(n||0).toLocaleString('zh-TW');
const newId=()=>{const a=crypto.getRandomValues(new Uint8Array(16));a[6]=(a[6]&15)|64;a[8]=(a[8]&63)|128;const h=Array.from(a,v=>v.toString(16).padStart(2,'0')).join('');return `${h.slice(0,8)}-${h.slice(8,12)}-${h.slice(12,16)}-${h.slice(16,20)}-${h.slice(20)}`};
const labels={all:'全部訂單',pending:'未接單',accepted:'已接單待製作',preparing:'製作中',ready:'待取餐',completed:'已完成',cancelled:'已取消'};
const time=v=>new Date(v).toLocaleTimeString('zh-TW',{timeZone:'Asia/Taipei',hour12:false,hour:'2-digit',minute:'2-digit'});
const slotText=o=>o.slot?`${String(o.slot).slice(5,10)} ${time(o.slot)}`:'即時單';
const state={view:'customer',staffView:'pos',category:'全部',search:'',cart:[],config:{...API.defaults},slots:[],orders:[],paused:false,wait:5,loaded:false,busy:false,cartOpen:false,phone:'',note:'',slot:'',requestId:newId(),recommendation:null,filter:'all',source:'all',orderSearch:'',range:'7',track:null,tracked:undefined,queuePlan:null,queueVersion:0,featureVersion:0,inventory:{},pendingCount:0,trackingEstimate:null};
let refreshTask=null, viewRevision=0, toastTimer, product=null, chosen=[], noSides=false, returningFocus=null;
function toast(message){$('#status').textContent=message;clearTimeout(toastTimer);toastTimer=setTimeout(()=>$('#status').textContent='',5500)}
const base=[101,100,102,103,104,105,106,107,102,100,106,108,109,104,103,110,101,107,111,112,101,100,102,113,104,103,106,110,107,114,100,109,103,106,110,101,102,104,107,121,122];
const prep=merchantPlatform?window.makePrep({state,API,esc,toast,refresh,render,menu,sides,base}):null;
function sideId(s){return 115+sides.indexOf(s)}
function remainingMeal(p){
 if(!state.shared)return stock(p.id);
 const counts=sides.map(s=>stock(sideId(s))).sort((a,b)=>b-a);
 if(p.id===41)return counts.reduce((a,b)=>a+b,0);
 const main=stock(base[p.id]);
 return p.category==='單點'||p.category==='定食'?main:Math.min(main,counts[2])
}
function unavailable(p){
 if(state.publicMenu)return state.config.soldOut.includes(p.id)||(!state.shared&&p.category!=='單點'&&p.category!=='定食'&&!state.canAddSides);
 if(state.shared)return !remainingMeal(p);
 return state.config.soldOut.includes(p.id)||state.rules&&p.category!=='單點'&&p.category!=='定食'&&stock(41)<3
}
function availableMeals(){return menu.filter(p=>p.category!=='單點'&&!unavailable(p))}
function pick(){
 const meals=availableMeals();
 if(!meals.length)return toast('主餐已售完');
 const others=meals.filter(m=>m.id!==state.recommendation);
 const pool=others.length?others:meals;
 state.recommendation=pool[Math.floor(Math.random()*pool.length)].id;
 openProduct(state.recommendation);
}
function shop(staff=false){return `<div class="shop-grid"><section><div id="availability-note">${availabilityNotice(staff)}</div><div class="catalog-tools"><div class="tabs" aria-label="餐點分類">${['全部','丼飯','定食','咖哩','單點'].map(c=>`<button data-category="${c}" class="${state.category===c?'active':''}" aria-pressed="${state.category===c}">${c}</button>`).join('')}</div><label class="search"><input id="menu-search" type="search" aria-label="搜尋餐點" placeholder="搜尋餐點" value="${esc(state.search)}"></label>${staff?'':`<button class="outline" data-action="pick" ${state.paused?'disabled':''}>隨機選餐</button>`}</div><div class="products"  id="products">${products(staff)}</div></section>${cartHtml(staff)}</div>`}
function availabilityNotice(staff){return state.loaded&&!API.demo&&state.queueVersion!==2?'<p class="notice">排單保護尚未啟用，暫停新增訂單。請店家完成資料庫 SQL 更新。</p>':!state.loaded?'<p class="notice">正在讀取接單資訊，連線成功後才會開放送單。</p>':state.paused&&!staff?'<p class="notice">店家暫停線上接單。已成立訂單仍可追蹤，稍後再來看看。</p>':state.featureVersion===3&&state.rules&&!openNow()?`<p class="notice">目前非營業時間，今日營業 ${esc(state.config.opens)}–${esc(state.config.closes)}。</p>`:state.rules&&full()&&!(staff&&state.acceptVersion)?'<p class="notice">即時單已滿，線上仍可選可用的預約時段。</p>':state.featureVersion===3&&full()&&!(staff&&state.acceptVersion)?'<p class="notice">目前未接單已滿，請稍後再試。已成立訂單仍可追蹤。</p>':!staff?`<p class="notice">若現在接單，1 份即時單預估約 ${state.wait} 分鐘，非保證時間。午晚尖峰依所選時段安排。</p>`:''}
function products(staff=false){const filtered=menu.filter(p=>(state.category==='全部'||p.category===state.category)&&p.name.includes(state.search));return filtered.length?filtered.map(p=>{const sold=unavailable(p);return `<button class="glass product ${sold?'sold':''}" data-product="${p.id}" ${sold||!staff&&state.paused?'disabled':''}><small>${esc(p.category)}${sold?' · 今日售完':staff&&state.featureVersion===3?' · 剩 '+remainingMeal(p)+' 份':''}</small><h3>${esc(p.name)}</h3><div class="product-bottom"><strong>${money(p.price)}</strong><span class="plus" aria-hidden="true">＋</span></div></button>`}).join(''):'<p class="empty">找不到餐點，試試其他關鍵字。</p>'}
const portions=()=>state.cart.reduce((n,i)=>n+i.qty,0), total=()=>state.cart.reduce((n,i)=>n+i.price*i.qty,0);
function cartItems(){return state.cart.length?state.cart.map((i,k)=>`<div class="cart-item"><div class="cart-item-head"><b>${esc(i.name)}</b><strong>${money(i.price*i.qty)}</strong></div><small>${i.noSides?'不附配菜':esc(i.sides.join('、')||'單點')}</small><div class="qty"><button data-qty="${k}" data-delta="-1" aria-label="減少${esc(i.name)}">−</button><span>${i.qty}</span><button data-qty="${k}" data-delta="1" aria-label="增加${esc(i.name)}">＋</button><button class="remove" data-remove="${k}">移除</button></div></div>`).join(''):'<div class="empty"><svg class="bag-symbol" style="width:55px;height:55px;margin:0 auto 14px" viewBox="0 0 64 64" fill="none" stroke="currentColor" stroke-width="2.5" aria-hidden="true"><path d="M15 22H49L53 55H11Z"/><path d="M23 25V18A9 9 0 0 1 41 18V25"/></svg>今天的美味，等你加入。</div>'}
const full=()=>state.pendingCount>=state.config.pendingLimit;
function openNow(){const t=time(Date.now());return t>=state.config.opens&&t<state.config.closes}
function stock(id){return state.inventory[id]?.remaining||0}
function demand(items){
 const counts={};
 for(const i of items){
  if(state.shared){
   const parts=i.id===41?[]:[base[i.id]];
   for(const side of i.sides||[])parts.push(sideId(side));
   for(const id of parts)counts[id]=(counts[id]||0)+i.qty;
   continue
  }
  counts[i.id]=(counts[i.id]||0)+i.qty;
  if(state.rules&&i.sides?.length)counts[41]=(counts[41]||0)+i.qty*i.sides.length;
 }
 return counts;
}
function enough(items){if(state.shared&&items.some(i=>i.id===41&&i.sides?.length!==1))return false;
 if(state.publicMenu)return items.every(i=>!unavailable(menu[i.id])&&(!state.shared||i.sides.every(side=>state.availableSides.includes(side))));
 return state.featureVersion!==3||Object.entries(demand(items)).every(([id,n])=>stock(id)>=n)}
function slotOptions(){
 const asap=state.slots.some(s=>s.time==='asap');
 let html=`<option value="">請選擇取餐方式</option><option value="asap" ${state.slot==='asap'?'selected':''} ${asap?'':'disabled'}>立即取餐${asap?'':'（目前不開放）'}</option>`;
 const qty=portions();
 for(const s of state.slots){
  if(s.time==='asap')continue;
  const limit=Math.min(s.remaining??99,state.config.capacity||15,Math.max(1,Math.floor(15/state.config.minutes)));
  const fits=limit>=Math.max(1,qty);
  const left=limit===0?'時段已滿':'時段尚餘 '+limit+' 份'+(fits?'':'（名額不足）');
  html+=`<option value="${esc(s.time)}" ${s.time===state.slot?'selected':''} ${fits?'':'disabled'}>${time(s.time)} · ${left}</option>`;
 }
 return html;
}
function canSubmit(){
 const staff=state.view==='staff';
 if(!state.loaded||state.busy||!state.cart.length||portions()>99||(!API.demo&&state.queueVersion!==2)||!enough(state.cart))return false;
 if(state.rules&&!openNow()||state.featureVersion===3&&full()&&(!state.rules||(staff?!state.acceptVersion:state.slot==='asap')))return false;
 return staff||!state.paused&&/^[0-9]{3}$/.test(state.phone)&&state.slots.some(s=>s.time===state.slot&&(s.time==='asap'||Math.min(s.remaining??99,state.config.capacity||15,Math.max(1,Math.floor(15/state.config.minutes)))>=portions()));
}
function cartHtml(staff=false){return `<aside class="glass cart ${state.cartOpen?'open':''}" id="cart" aria-label="購物車"><button class="cart-close" data-action="close-cart" aria-label="關閉購物車">×</button><h2>本筆訂單</h2><div class="cart-items" id="cart-items">${cartItems()}</div>${!staff?`<label class="field">取餐方式／時段<select id="pickup-slot">${slotOptions()}</select><small>${state.rules?'營業 '+esc(state.config.opens)+'–'+esc(state.config.closes)+'。':''}預約時段 ${esc(state.config.lunchStart)}–${esc(state.config.lunchEnd)}、${esc(state.config.dinnerStart)}–${esc(state.config.dinnerEnd)}。</small></label><label class="field">電話末三碼（必填）<input id="phone" type="text" inputmode="numeric" autocomplete="off" minlength="3" maxlength="3" pattern="[0-9]{3}" required placeholder="例如：007" value="${esc(state.phone)}"></label>`:''}<label class="field">訂單備註<textarea id="note" maxlength="300" placeholder="例如：飯少一點、不要辣">${esc(state.note)}</textarea></label><div class="cart-total"><span>應付金額</span><strong class="price" id="cart-total">${money(total())}</strong></div><button id="checkout" class="primary checkout" data-action="checkout" ${canSubmit()?'':'disabled'}>${state.busy?'正在送出…':staff?'確認收款並接單':'送出訂單 · 到店付款'}</button><small class="cart-foot">${staff?'確認已收款後再送出':'送出後可追蹤接單與製作進度'}</small></aside>`}
function updateCheckout(){const b=$('#checkout');if(b){b.disabled=!canSubmit();b.textContent=!enough(state.cart)?'餐點或配菜不足，請調整數量':state.busy?'正在送出…':state.view==='staff'?'確認收款並接單':'送出訂單 · 到店付款'}}
function updateCart(){const e=$('#cart-items');if(e)e.innerHTML=cartItems();if($('#cart-total'))$('#cart-total').textContent=money(total());if($('#pickup-slot'))$('#pickup-slot').innerHTML=slotOptions();$('#cart-count').textContent=portions();updateCheckout()}
function openCart(open){state.cartOpen=open;$('#cart')?.classList.toggle('open',open);$('#cart-shade').hidden=!open;document.body.style.overflow=open&&innerWidth<=850?'hidden':'';if(open&&innerWidth<=850){$('#cart')?.setAttribute('role','dialog');$('#cart')?.setAttribute('aria-modal','true');$('#cart .cart-close')?.focus()}else{$('#cart')?.removeAttribute('role');$('#cart')?.removeAttribute('aria-modal')}}
function todayOrders(){return state.orders.filter(o=>o.day===API.dateKey())}
function metrics(){const orders=todayOrders();return `<div class="metrics">${[['今日實收',money(orders.filter(o=>o.paid&&o.status!=='cancelled').reduce((n,o)=>n+o.total,0))],[state.rules?'線上即時未接單／上限':'未接單／上限',state.pendingCount+'／'+(state.config.pendingLimit||3)],['製作中／待取餐',orders.filter(o=>['preparing','ready'].includes(o.status)).length],['今日訂單',orders.length]].map(([a,b])=>`<div class="glass metric"><small>${a}</small><strong>${b}</strong></div>`).join('')}</div>`}
function reservationTime(o){if(o.source!=='online'||!o.slot||o.slot==='asap')return null;const value=Date.parse(o.slot);return Number.isFinite(value)?value:null}
function reservationLabel(o){return new Date(reservationTime(o)).toLocaleString('zh-TW',{timeZone:'Asia/Taipei',year:'numeric',month:'2-digit',day:'2-digit',hour:'2-digit',minute:'2-digit',hour12:false})}
function plannedStart(o){const planned=state.queuePlan?.rows?.find(r=>r.id===o.id);if(planned)return Date.parse(planned.start);const slot=reservationTime(o);const portions=(o.items||[]).reduce((n,i)=>n+Number(i.qty||0),0);return slot===null?Date.parse(o.created):slot-Math.max(1,portions)*Math.max(1,Number(state.config.minutes)||3)*60000}
function laterReservation(o){return o.status==='pending'&&plannedStart(o)>Date.now()+1000}
function queueCompare(a,b){const rank=o=>({ready:0,preparing:1,pending:2,completed:3,cancelled:4})[o.status]??5;return rank(a)-rank(b)||plannedStart(a)-plannedStart(b)||Date.parse(a.created)-Date.parse(b.created)||Number(a.pickup)-Number(b.pickup)}
function displayStatus(o){
 return o.status==='pending'&&(o.acceptedAt||state.acceptVersion&&o.source==='onsite')?'accepted':o.status
}
function canStartOrder(o){const first=state.queuePlan?.rows?.find(r=>r.status==='pending');return (API.demo||state.queueVersion===2)&&o.status==='pending'&&first?.id===o.id&&Date.parse(first.start)<=Date.now()+1000&&!todayOrders().some(r=>r.status==='preparing')}
function queueCards(list){const groups=[['ready','待取餐'],['preparing','製作中'],['accepted','已接單待製作'],['pending','未接單'],['completed','已完成'],['cancelled','已取消']];return groups.map(([status,title])=>{const rows=list.filter(o=>displayStatus(o)===status);return rows.length?`<h2 class="reservation-section">${title}${status==='pending'?'<small>預約先保留製作時間，即時與現場單依序填入空檔。依每份分鐘數粗估。</small>':''}</h2>`+rows.map(orderCard).join(''):''}).join('')}
function queueHint(o){const r=state.queuePlan?.rows?.find(r=>r.id===o.id);if(!r)return '';return `<div class="queue-estimate ${r.atRisk?'queue-risk':''}"><strong>${r.kind==='reservation'?'預留製作':'預估製作'}：${time(r.start)}–${time(r.end)}</strong><span>${r.atRisk?'預約可能逾時，請優先確認':o.status==='preparing'?'製作進行中':canStartOrder(o)?'建議下一筆製作':r.kind==='immediate'&&laterReservation(o)?'排入可用空檔，避免影響預約':'依排程等候製作'}</span></div>`}
function orderCard(o){
 const waiting=displayStatus(o)==='accepted',scheduled=canStartOrder(o);
 const flexible=state.acceptVersion&&o.status==='pending'&&reservationTime(o)!==null;
 const canEarly=flexible&&!scheduled&&!todayOrders().some(r=>r.status==='preparing');
 const canAccept=flexible&&!waiting;
 const next={pending:['preparing',waiting?'開始製作':'接單製作'],preparing:['ready','完成製作'],ready:['completed','確認已領取']}[o.status];const ended=['completed','cancelled'].includes(o.status);const reserved=reservationTime(o)!==null;const overdue=reserved&&!ended&&o.status!=='ready'&&reservationTime(o)<Date.now();return `<article class="glass order-card ${reserved?'reserved-order':''} ${overdue?'reserved-overdue':''}"><div class="order-head"><div><h3>取餐 ${String(o.pickup).padStart(3,'0')}</h3><span class="tag ${displayStatus(o)}">${labels[displayStatus(o)]}</span><span class="tag">${o.source==='online'?'線上':'現場'}</span>${reserved?'<span class="tag reservation-badge">線上預約單</span>':''}<span class="tag">${o.paid?'已付款':'未付款'}</span></div><div class="order-meta">${esc(o.day)} ${time(o.created)}<br>取餐：${esc(slotText(o))}<br>電話末三碼：${esc(String(o.phone||'').slice(-3)||'現場點餐')}</div></div>${reserved?`<div class="reservation-highlight"><strong>預約取餐：${esc(reservationLabel(o))}</strong>${overdue?'<span class="reservation-alert">已超過預約時間，請確認進度</span>':laterReservation(o)?'<span>稍後預約</span>':'<span>請留意取餐時間</span>'}</div>`:''}${queueHint(o)}${state.view==='tracking'?trackingWait(o):''}${orderLines(o)}${o.note?`<p class="notice">備註：${esc(o.note)}</p>`:''}${o.cancelReason?`<p class="notice">取消原因：${esc(o.cancelReason)}</p>`:''}<div class="order-actions"><strong>${money(o.total)}</strong>${!ended&&!o.paid?`<button data-paid="${o.id}">確認已收款</button>`:''}${canAccept?`<button class="${scheduled?'':'primary'}" data-accept="${o.id}" ${state.busy?'disabled':''}>先接單</button>`:''}
 ${canEarly?`<button data-early="${o.id}" ${state.busy?'disabled':''}>${waiting?'提前製作':'接單並提前製作'}</button>`:''}
 ${next&&!(flexible&&!scheduled)?`<button class="primary" data-update="${o.id}" data-next="${next[0]}" ${next[0]==='completed'&&!o.paid||state.busy||o.status==='pending'&&!canStartOrder(o)?'disabled':''}>${next[1]}</button>`:''}${!ended&&!o.paid?`<button class="danger" data-cancel="${o.id}">取消訂單</button>`:''}<button data-receipt="${o.id}">列印貼紙</button></div></article>`}
function orderLines(o){return o.items.map(i=>`<div class="order-item"><div>${esc(i.name)} × ${i.qty}<small>${i.noSides?'不附配菜':esc(i.sides.join('、'))}</small></div><span>${money(i.price*i.qty)}</span></div>`).join('')}
function ordersPage(){const all=todayOrders();const list=all.filter(o=>(state.filter==='all'||displayStatus(o)===state.filter)&&(state.source==='all'||o.source===state.source)&&(!state.orderSearch||String(o.phone||'').slice(-3).includes(state.orderSearch)||String(o.pickup).padStart(3,'0').includes(state.orderSearch))).sort(queueCompare);return `<div class="toolbar"><div><h1>訂單管理</h1><p class="muted">${API.dateKey()} · 每秒更新</p></div><button data-action="refresh">更新</button></div>${!API.demo&&state.queueVersion!==2?'<p class="notice">排單保護尚未啟用，請先執行 reservation_protection.sql。完成前暫停新增與開始製作。</p>':''}${state.queuePlan&&!state.queuePlan.feasible?'<p class="notice">現有預約可能超過粗估產能，請先確認製作進度或與顧客協調時間。</p>':''}${metrics()}<div class="tabs">${Object.entries(labels).map(([v,l])=>`<button data-filter="${v}" class="${state.filter===v?'active':''}">${l} ${all.filter(o=>v==='all'||displayStatus(o)===v).length}</button>`).join('')}</div><div class="glass order-filters" style="margin-top:18px"><input id="order-search" type="search" placeholder="電話末三碼／取餐號碼" aria-label="搜尋今日訂單" value="${esc(state.orderSearch)}"><select id="source-filter" aria-label="訂單來源">${[['all','全部來源'],['online','線上'],['onsite','現場']].map(([v,l])=>`<option value="${v}" ${state.source===v?'selected':''}>${l}</option>`).join('')}</select><button data-action="export-today">匯出今日 CSV</button></div><div id="order-list">${list.length?queueCards(list):'<div class="glass empty">目前沒有符合條件的今日訂單。</div>'}</div>`}
function settingsPage(){const c=state.config;return `<section class="glass report"><h1>營業設定</h1>${state.featureVersion!==3?'<p class="notice">新功能尚未啟用：請先在 Supabase SQL Editor 執行 supabase/inventory_capacity.sql。既有排單仍照常使用。</p>':''}<form id="settings-form"><div class="settings-grid"><label class="field">低庫存提醒（此裝置，份）<input type="number" min="0" max="9999" name="low" value="${prep.low}" required></label><label class="field">${state.rules?'線上即時未接單上限':'未接單上限（含預約及現場）'}<input type="number" name="pendingLimit" min="1" max="50" value="${c.pendingLimit||3}" required></label><label class="field">即時單最長預估等待（分鐘）<input type="number" name="maxWait" min="3" max="180" value="${c.maxWait||30}" required></label><label class="field">每個${state.rules?"":"尖峰"}時段預約上限（份）<input type="number" name="capacity" min="1" max="100" value="${c.capacity}" required></label><label class="field">每份粗估製作分鐘<input type="number" name="minutes" min="1" max="30" value="${c.minutes}" required></label>${(state.rules?[['opens','開始營業'],['closes','結束營業']]:[]).concat([['lunchStart','午餐開始'],['lunchEnd','午餐結束'],['dinnerStart','晚餐開始'],['dinnerEnd','晚餐結束']]).map(([k,l])=>`<label class="field">${l}<input type="time" name="${k}" value="${esc(c[k])}" step="900" required></label>`).join('')}</div><p>目前每 15 分鐘最多預約 ${Math.min(c.capacity,Math.max(1,Math.floor(15/c.minutes)))} 份。每份用同一製作時間，含湯、蛋與單點。製作中同時 1 筆。預約保護、庫存與接單上限會一起檢查。</p><button class="primary" ${state.busy||state.featureVersion!==3?'disabled':''}>儲存接單設定</button></form></section>`}
const report={source:'all',from:'',to:'',metric:'sales'};
const shiftDay=(day,n)=>new Date(Date.parse(day)+86400000*n).toISOString().slice(0,10);
function bounds(){
 const now=API.dateKey();
 if(state.range==='custom')return [report.from,report.to];
 return [state.range==='today'?now:state.range==='month'?now.slice(0,7)+'-01':shiftDay(now,-6),now];
}
function period(){
 const [from,to]=bounds();
 return state.orders.filter(o=>o.day>=from&&o.day<=to&&(report.source==='all'||report.source===o.source));
}
document.addEventListener('change',e=>{
 const key=e.target.dataset.report;
 if(!key)return;
 const value=e.target.value;
 if(key==='from'||key==='to'){
  if(!value||value>API.dateKey()||value<'0001-01-01'||value.length!==10){render();return}
  [report.from,report.to]=bounds();
  state.range='custom';
  report[key]=value;
  if(report.from>report.to)report.from=report.to=value;
 }else report[key]=value;
 render();
});
function reportSelect(key,label,options){
 return `<label>${label}<select data-report="${key}">${options.map(([v,l])=>`<option value="${v}" ${report[key]===v?'selected':''}>${l}</option>`).join('')}</select></label>`;
}
function rankRows(count,unit='份'){const entries=Object.entries(count).sort((a,b)=>b[1]-a[1]);return entries.length?entries.map(([name,num])=>`<div class="rank"><span>${esc(name)}</span><strong>${num} ${unit}</strong></div>`).join(''):'<p class="empty">無資料</p>'}
function dashboard(){const list=period(),paid=list.filter(o=>o.paid&&o.status!=='cancelled'),revenue=paid.reduce((n,o)=>n+o.total,0),rank={},veg={},ingredients={};paid.forEach(o=>o.items.forEach(i=>{rank[i.name]=(rank[i.name]||0)+i.qty;ingredients[i.ingredient]=(ingredients[i.ingredient]||0)+i.qty;i.sides.forEach(s=>veg[s]=(veg[s]||0)+i.qty)}));const [from,to]=bounds();
 const days=1+(Date.parse(to)-Date.parse(from))/86400000;
 const step=days>120?7:10;
 const group=day=>day.slice(0,step);
 const totals={};
 paid.forEach(o=>totals[group(o.day)]=(totals[group(o.day)]||0)+(report.metric==='sales'?o.total:1));
 const dates=[];
 for(let d=from;d<=to;){
  dates.push(group(d));
  if(group(d)===group(to))break;
  d=step===10?shiftDay(d,1):shiftDay(d.slice(0,7)+'-01',32).slice(0,7)+'-01';
 }
 const max=Math.max(1,...Object.values(totals));
 const format=v=>report.metric==='sales'?money(v):v+' 筆';
 const weekday=new Date(API.dateKey()+'T12:00:00+08:00').getDay();const historical=state.orders.filter(o=>o.status==='completed'&&o.day<API.dateKey()&&Date.parse(o.day+'T12:00:00+08:00')>=Date.now()-28*86400000&&new Date(o.day+'T12:00:00+08:00').getDay()===weekday);const historyDays=new Set(historical.map(o=>o.day)).size,prep={};historical.forEach(o=>o.items.forEach(i=>prep[i.name]=(prep[i.name]||0)+i.qty));for(const n in prep)prep[n]=Math.ceil(prep[n]/historyDays);return `<div class="toolbar"><h1>營業分析</h1><button data-action="export-period">匯出 CSV</button></div><div class="tabs" style="margin-bottom:22px">${[['today','今日'],['7','近七天'],['month','本月']].map(([v,l])=>`<button data-range="${v}" class="${state.range===v?'active':''}">${l}</button>`).join('')}</div>
 <div class="filters">
 <label>起日<input type="date" data-report="from" value="${from}" max="${API.dateKey()}"></label>
 <label>迄日<input type="date" data-report="to" value="${to}" max="${API.dateKey()}"></label>
 ${reportSelect('source','來源',[['all','全部'],['online','線上'],['onsite','現場']])}
 </div><div class="metrics">${[['實收',money(revenue)],['已收款筆數',paid.length],['平均客單',money(paid.length?Math.round(revenue/paid.length):0)],['待收款',money(list.filter(o=>!o.paid&&o.status!=='cancelled').reduce((n,o)=>n+o.total,0))]].map(([a,b])=>`<div class="glass metric"><small>${a}</small><strong>${b}</strong></div>`).join('')}</div><div class="analytics"><section class="glass report"><div class="filters">${reportSelect('metric',step===7?'每月':'每日',[['sales','實收金額'],['count','已收款筆數']])}</div>
 <div class="bars">${dates.map(d=>`<div class="bar-col" title="${d}"><span>${format(totals[d]||0)}</span><i style="height:${(totals[d]||0)/max*145}px"></i><span>${step===7?d:d.slice(5)}</span></div>`).join('')}</div></section><section class="glass report"><h2>人氣餐點</h2>${rankRows(rank)}</section><section class="glass report"><h2>主食材需求</h2><p>按餐點份數計</p>${rankRows(ingredients)}</section><section class="glass report"><h2>配菜選擇統計</h2>${rankRows(veg)}</section><section class="glass report"><h2>今日備料參考（全店）</h2><p>固定採近 28 天同星期、有完成訂單日的平均份數。</p>${historyDays?`<p>參考 ${historyDays} 個日期。</p>${rankRows(prep)}`:'<div class="empty">尚無同星期紀錄</div>'}</section></div>`}
function staffPage(){if(!API.session())return `<section class="glass login"><h1>店家登入</h1>${API.demo?'<p>本機展示模式，不是真實帳號登入。操作與訂單只保存在這個瀏覽器。</p><button class="primary" data-action="demo-login">進入本機展示工作台</button>':`<p>請使用管理者建立並授權的店員帳號。</p><form id="login-form"><label class="field">Email<input name="email" type="email" autocomplete="username" required></label><label class="field">密碼<input name="password" type="password" autocomplete="current-password" required></label><button class="primary" type="submit" ${state.busy?'disabled':''}>登入</button></form>`}</section>`;return `<div class="staff-layout"><aside class="glass side-nav"><small>門市工作台</small>${[['pos','現場點餐'],['orders','訂單管理'],['dashboard','營業分析'],['prep','今日備料'],['settings','營業設定']].map(([v,l])=>`<button data-staff-view="${v}" class="${state.staffView===v?'active':''}">${l}</button>`).join('')}<button data-action="pause" ${state.busy||!state.loaded?'disabled':''}>${state.paused?'恢復線上接單':'暫停線上接單'}</button><button data-action="logout">登出</button></aside><section>${!state.loaded?'<div class="notice">正在連線…</div>':''}${state.staffView==='orders'?ordersPage():state.staffView==='prep'?prep.page():state.staffView==='settings'?settingsPage():state.staffView==='dashboard'?dashboard():shop(true)}</section></div>`}
function trackingWait(o){const r=state.trackingEstimate;
 if(displayStatus(o)==='accepted')return `<div class="queue-estimate"><strong>店家已接單，等待製作</strong><span>${o.slot?'預約 '+time(o.slot)+' 取餐。':''}${r?'前方預計先製作 '+r.ahead+' 筆訂單。':''}開始製作後顯示預估完成時間。</span></div>`;
 if(o.status==='pending')return `<div class="queue-estimate"><strong>等待店家接單，尚未開始製作</strong><span>${o.slot?'預約 '+time(o.slot)+' 取餐。':''}${r?'前方預計先製作 '+r.ahead+' 筆訂單。':''}開始製作後顯示預估完成時間。</span></div>`;
 if(!r||!['pending','preparing'].includes(o.status))return '';return `<div class="queue-estimate"><strong>前方預計先製作 ${r.ahead} 筆訂單</strong><span>預估製作 ${time(r.start)}–${time(r.end)}，約 ${Math.max(0,Math.ceil((Date.parse(r.end)-Date.now())/60000))} 分鐘後可取餐</span><small>依目前進度估算，非保證時間；頁面自動更新。</small></div>`}
function trackingPage(){const o=state.tracked;if(!state.track)return `<section class="glass login"><h1>訂單追蹤</h1><p>貼上送單後的追蹤連結或訂單識別碼。</p><form id="tracking-form"><label class="field">訂單追蹤碼<input name="track" required placeholder="貼上追蹤連結或識別碼"></label><button class="primary">查看訂單</button></form></section>`;if(o===undefined)return '<div class="glass empty">正在讀取訂單…</div>';if(!o)return '<div class="glass empty"><h2>找不到這筆訂單</h2><p>請檢查追蹤連結；本機展示資料僅限原瀏覽器。</p><a href="#tracking" data-action="new-tracking">輸入其他追蹤碼</a></div>';const stage=[displayStatus(o)==='accepted'?'accepted':'pending','preparing','ready','completed'];return `<section class="glass tracking"><p class="muted">${esc(o.day)} · ${o.paid?'已付款':'到店付款'}</p><h1>${o.status==='cancelled'?'這筆訂單已取消':o.status==='completed'?'謝謝你，好好享用這一餐！':o.status==='ready'?'餐點做好了，可以來取餐囉！':displayStatus(o)==='accepted'?'店家已接單':o.status==='preparing'?'餐點製作中':'訂單已送出'}</h1><div class="tracking-num">${String(o.pickup).padStart(3,'0')}</div><p>取餐號碼 · ${esc(slotText(o))}</p>${o.status==='cancelled'?`<p class="notice">取消原因：${esc(o.cancelReason||'店家已取消')}</p>`:`<div class="steps">${stage.map((v,i)=>`<div class="step ${i<=stage.indexOf(displayStatus(o))?'done':''}">${labels[v]}</div>`).join('')}</div>`}${state.view==='tracking'?trackingWait(o):''}${orderLines(o)}${o.note?`<p class="notice">備註：${esc(o.note)}</p>`:''}<div class="cart-total"><span>合計</span><strong class="price">${money(o.total)}</strong></div><small>頁面每 4 秒更新。追蹤連結可查看此筆訂單，請妥善保存。</small><div class="track-actions"><button data-action="copy-track">複製追蹤連結</button><button data-action="print">列印明細</button><button data-action="refresh">重新整理</button><a href="#customer" class="muted" data-nav="customer">繼續選餐</a></div></section>`}
function render(){document.querySelectorAll('[data-nav]').forEach(a=>a.classList.toggle('active',a.dataset.nav===state.view));$('#app').innerHTML=state.view==='staff'?staffPage():state.view==='tracking'?trackingPage():shop();$('#cart-count').textContent=portions();$('#cart-shade').hidden=!state.cartOpen||!$('#cart');document.body.style.overflow=state.cartOpen&&$('#cart')&&innerWidth<=850?'hidden':''}
// Refresh the order board without requesting slots or re-rendering unchanged controls.
function boardSignature(){
 return JSON.stringify([todayOrders(),state.paused,state.config.pendingLimit,state.pendingCount,state.queuePlan?.feasible,
  state.queuePlan?.rows?.map(r=>[r.id,r.start.slice(0,16),r.end.slice(0,16),r.atRisk,Date.parse(r.start)<=Date.now()+1000])])
}
let lastBoard='';
function readBoard(d,force){
 if(state.staffView!=='orders')return;
 const restored=!state.loaded;
 state.orders=state.orders.filter(o=>o.day<d.day).concat(d.orders);
 state.pendingCount=d.pendingCount;state.queuePlan=d.queuePlan;state.paused=d.paused;
 state.config={...state.config,...d.config,soldOut:state.config.soldOut};state.loaded=true;
 const signature=boardSignature();
 if(force||restored||lastBoard!==signature){
  const field=document.activeElement,focused=field?.id==='order-search'||field?.id==='source-filter';
  if(!force&&!restored&&focused){
   const shell=document.createElement('div');shell.innerHTML=ordersPage();
   for(const selector of ['#order-list','.metrics','.tabs'])document.querySelector('.staff-layout>section '+selector)?.replaceWith(shell.querySelector(selector));
  }else render()
 }
 lastBoard=signature
}
async function refresh(force=false){
 if(refreshTask){await refreshTask;if(force)return refresh(true);return}
 const revision=viewRevision;
 refreshTask=(async()=>{try{const staff=state.view==='staff'&&!!API.session();if(state.view==='staff'&&!staff)return;const signature=JSON.stringify([state.config,state.paused,state.inventory,state.pendingCount,state.availableSides,state.canAddSides,state.canAddPair]);const board=staff&&state.staffView==='orders'&&state.loaded;const d=await API.rpc({action:'read',staff,ordersOnly:board,track:state.view==='tracking'?state.track:null});if(revision!==viewRevision)return;if(d.ordersOnly){readBoard(d,force);return}state.queueVersion=d.queueVersion||0;state.acceptVersion=d.acceptVersion||0;state.rules=d.rulesVersion>=4;state.featureVersion=d.featureVersion||0;state.publicMenu=!staff&&Array.isArray(d.availableSides);state.availableSides=d.availableSides||[];state.canAddSides=d.canAddSides;state.canAddPair=d.canAddPair;state.inventory=d.inventory||{};const switched=state.shared!==(d.prepVersion===5);state.shared=d.prepVersion===5;prep?.sync(d);state.pendingCount=d.pendingCount||0;state.trackingEstimate=d.trackingEstimate||null;state.queuePlan=d.queuePlan||null;state.config=d.config||API.defaults;state.slots=d.slots||[];state.orders=d.orders||state.orders;state.wait=d.wait||5;state.paused=!!d.paused;state.loaded=true;if(state.view==='tracking'&&state.track)state.tracked=d.order||null;
 if(force||switched||state.view==='tracking'&&state.track||staff&&['orders','dashboard'].includes(state.staffView)&&!document.activeElement?.matches('input,select,textarea'))render();else{if(signature!==JSON.stringify([state.config,state.paused,state.inventory,state.pendingCount,state.availableSides,state.canAddSides,state.canAddPair])&&$('#prep-list'))prep.paint();if(signature!==JSON.stringify([state.config,state.paused,state.inventory,state.pendingCount,state.availableSides,state.canAddSides,state.canAddPair])&&$('#products')){$('#products').innerHTML=products(staff);$('#availability-note').innerHTML=availabilityNotice(staff);}if($('#prep-list'))prep.update();if($('#product-dialog').open)syncSides();
 if($('#pickup-slot')&&document.activeElement!==$('#pickup-slot'))$('#pickup-slot').innerHTML=slotOptions();if($('#availability-note'))$('#availability-note').innerHTML=availabilityNotice(staff);updateCheckout()}
 }catch(e){if(revision===viewRevision){state.loaded=false;prep?.update();toast(e.message);updateCheckout();if($('#availability-note'))$('#availability-note').innerHTML='<p class="notice">目前連線中斷，暫停送單。正在嘗試重新連線。</p>'}}})();
 try{await refreshTask}finally{refreshTask=null}}
async function mutate(b){if(state.busy)return null;state.busy=true;updateCheckout();try{const result=await API.rpc(b);await refresh(true);return result}catch(e){toast(e.message);return null}finally{state.busy=false;updateCheckout()}}
function route(){viewRevision++;state.view=merchantPlatform?'staff':location.hash==='#tracking'||new URLSearchParams(location.search).has('track')?'tracking':'customer';state.track=state.view==='tracking'?new URLSearchParams(location.search).get('track'):null;state.tracked=undefined;state.loaded=false;state.cartOpen=false;render();refresh(true)}
function navigate(view){const url=new URL(location.href);url.searchParams.delete('track');url.hash=view;history.pushState({},'',url);route()}
// 配菜視窗：先讓顧客確認配菜，才把推薦餐點加入購物車。
function neededSides(){if(state.shared&&product?.id===41)return 1;return !product||product.category==='單點'||noSides?0:[11,19].includes(product.id)?2:3}
function syncSides(){
 const n=neededSides(),dlg=$('#product-dialog');
 const cart=demand(state.cart);
 const free=s=>state.publicMenu?(state.availableSides.includes(s)?1:0):stock(sideId(s))-(cart[sideId(s)]||0);
 const shortage=state.shared?sides.filter(s=>free(s)>0).length<n:state.publicMenu?(n===3&&!state.canAddSides||n===2&&!state.canAddPair):state.rules&&n+(cart[41]||0)>stock(41);
 for(const el of dlg.querySelectorAll('[data-side]')){
  const left=free(el.dataset.side);
  el.disabled=!el.checked&&(shortage||chosen.length>=n||state.shared&&left<=0);
  if(state.shared)el.nextSibling.textContent=' '+el.dataset.side+(left<=0?'（售完）':state.view!=='staff'?'':'（可選 '+left+' 份）')
 }
 const info=dlg.querySelector('.choice-info');
 if(info)info.textContent=shortage?'配菜不足，請改選其他餐點或不附配菜的定食。':state.shared&&chosen.some(s=>free(s)<=0)?'已選配菜不足，請取消勾選並改選。':'請選 '+n+' 樣配菜（已選 '+chosen.length+' 樣）';
 dlg.querySelector('[data-action="add-product"]').disabled=shortage||chosen.length!==n||!enough([...state.cart,{id:product.id,qty:1,sides:chosen}]);
}
function renderProduct(){const n=neededSides();$('#product-dialog').innerHTML=`<div class="modal-head"><div><small>${esc(product.category)}</small><h2 id="product-title">${esc(product.name)}</h2></div><button data-action="close-product" aria-label="關閉配菜視窗">×</button></div>${product.category==='定食'?`<label class="field"><span><input id="no-sides" type="checkbox" ${noSides?'checked':''}> 不附配菜，折 $20</span></label>`:''}${n?`<p class="choice-info" style="margin-top:15px">請選 ${n} 樣配菜（已選 ${chosen.length} 樣）</p><div class="sides">${sides.map(s=>`<label><input type="checkbox" data-side="${s}" ${chosen.includes(s)?'checked':''} ${!chosen.includes(s)&&chosen.length>=n?'disabled':''}> ${s}</label>`).join('')}</div>`:'<p class="notice" style="margin-top:16px">此品項不需要選配菜。</p>'}<div class="modal-actions"><strong class="price">${money(product.price-(noSides?20:0))}</strong><button class="primary" data-action="add-product" ${chosen.length===n?'':'disabled'}>加入購物車</button></div>`;syncSides()}
function openProduct(id){product=menu.find(p=>p.id===id);if(!product||unavailable(product)||state.view!=='staff'&&state.paused){toast('這道餐點目前無法加入');return}chosen=[];noSides=false;returningFocus=document.activeElement;renderProduct();$('#product-dialog').showModal()}
function printSticker(o){
 if(!o)return;
 $('#sticker-print')?.remove();
 const sheet=document.createElement('div');
 sheet.id='sticker-print';
 let labelsHtml='',count=o.items.reduce((n,i)=>n+i.qty,0),n=0;for(const i of o.items)for(let q=0;q<i.qty;q++){n++;labelsHtml+=`<section class="sticker"><h2>丼物園 · ${String(o.pickup).padStart(3,'0')}</h2><b>${esc(labels[displayStatus(o)]||o.status)}${o.status==='cancelled'?' · 請勿製作':''}</b><br><b>${o.slot?'預約 '+time(o.slot)+' 取餐':'即時單'} · ${o.source==='onsite'?'現場':'線上'}</b><h3>${esc(i.name)} × 1</h3><p>${i.noSides?'不附配菜':esc(i.sides.join('、')||'單點')}</p>${o.note?`<p>備註：${esc(o.note)}</p>`:''}<p>${o.paid?'已付款':'未付款'} · 第 ${n}／${count} 盒</p><small>${esc(o.day)}</small></section>`}
 sheet.innerHTML=labelsHtml;
 document.body.append(sheet);
 window.addEventListener('afterprint',()=>sheet.remove(),{once:true});
 window.print();
}
function exportCsv(list){const safe=v=>{const s=String(v??'');return '"'+s.replace(/"/g,'""')+'"'};const rows=[['日期','取餐號碼','來源','狀態','已付款','金額'],...list.map(o=>[o.day,o.pickup,o.source==='online'?'線上':'現場',labels[displayStatus(o)],o.paid?'是':'否',o.total])];const url=URL.createObjectURL(new Blob(['\ufeff'+rows.map(r=>r.map(safe).join(',')).join('\n')],{type:'text/csv;charset=utf-8'}));const a=document.createElement('a');a.href=url;a.download=`丼物園-${API.dateKey()}.csv`;a.click();setTimeout(()=>URL.revokeObjectURL(url),1000)}
// 全站按鈕採事件代理，畫面更新後也能正常使用。
document.addEventListener('click',async e=>{const b=e.target.closest('button,a,[data-action]');if(!b)return;if(b.dataset.nav){e.preventDefault();navigate(b.dataset.nav);return}if(b.dataset.category){state.category=b.dataset.category;render();return}if(b.dataset.product!==undefined){openProduct(Number(b.dataset.product));return}if(b.dataset.staffView){const wasBoard=state.staffView==='orders';state.staffView=b.dataset.staffView;state.cartOpen=false;render();if(wasBoard||state.staffView==='orders'){viewRevision++;lastBoard='';refresh(true)}else refresh();return}if(b.dataset.filter){state.filter=b.dataset.filter;render();return}if(b.dataset.range){state.range=b.dataset.range;render();return}if(b.dataset.qty!==undefined){const i=state.cart[Number(b.dataset.qty)];i.qty=Math.min(99,i.qty+Number(b.dataset.delta));state.cart=state.cart.filter(x=>x.qty>0);updateCart();return}if(b.dataset.remove!==undefined){state.cart.splice(Number(b.dataset.remove),1);updateCart();return}if(b.dataset.paid){if(confirm('確認已收到這筆訂單的款項？')){const r=await mutate({action:'update',id:b.dataset.paid,paid:true});if(r){render();toast('已記錄收款')}}return}if(b.dataset.accept||b.dataset.early){
 const id=b.dataset.accept||b.dataset.early,early=!!b.dataset.early;
 const o=state.orders.find(x=>x.id===id);
 if(!o||early&&!confirm('預約取餐時間為 '+time(o.slot)+'，確定現在就開始製作？'))return;
 const r=await mutate({action:early?'earlyStart':'accept',id});
 if(r){state.filter='all';render();toast(early?'已提前開始製作':'已接單，保留原預約取餐時間')}
 return
}
if(b.dataset.update){const r=await mutate({action:'update',id:b.dataset.update,status:b.dataset.next});if(r){render();toast('訂單狀態已更新')}return}if(b.dataset.cancel){const o=state.orders.find(o=>o.id===b.dataset.cancel);$('#cancel-dialog').innerHTML=`<div class="modal-head"><h2 id="cancel-title">取消取餐 ${String(o.pickup).padStart(3,'0')}</h2><button data-action="close-cancel" aria-label="關閉取消視窗">×</button></div><form id="cancel-form" data-order="${o.id}"><label class="field">取消原因<textarea name="reason" required maxlength="200" placeholder="請向顧客說明原因"></textarea></label><button class="danger" style="margin-top:20px">確認取消</button></form>`;$('#cancel-dialog').showModal();return}if(b.dataset.receipt){printSticker(state.orders.find(o=>o.id===b.dataset.receipt));return}
 const action=b.dataset.action;if(!action)return;
 if(action==='pick')pick();if(action==='cart'){if(!$('#cart')){navigate(state.view==='staff'?'staff':'customer');state.staffView='pos';render()}openCart(!state.cartOpen)}if(action==='close-cart'){openCart(false);$('.cart-toggle')?.focus()}
 if(action==='close-product')$('#product-dialog').close();if(action==='close-cancel')$('#cancel-dialog').close();
 if(action==='add-product'){if(chosen.length!==neededSides())return;if(state.cart.length>=20){toast('單筆最多20筆餐點，請先整理購物車');return}const price=product.price-(noSides?20:0);state.cart.push({...product,qty:1,sides:[...chosen],noSides,price});$('#product-dialog').close();updateCart();toast(`${product.name}已加入購物車`)}
 if(action==='checkout'){if(!canSubmit())return;const staff=state.view==='staff';const r=await mutate({action:'create',prepVersion:state.shared?5:4,requestId:state.requestId,source:staff?'onsite':'online',items:state.cart,phone:staff?'':state.phone,note:state.note,slot:state.slot});if(r){state.requestId=newId();state.cart=[];state.phone='';state.note='';state.cartOpen=false;openCart(false);if(staff){state.staffView='orders';state.filter='all';state.orderSearch='';state.source='all';render();
 const created=state.orders.find(x=>x.id===r.id);
 toast(created?.status==='preparing'?'現場單已收款、接單製作':created&&displayStatus(created)==='accepted'?'現場單已收款並自動接單，排隊等候製作':'現場單已建立，請確認訂單狀態')}else{const url=new URL(location.href);url.searchParams.set('track',r.id);url.hash='tracking';history.pushState({},'',url);route();toast(API.demo?'展示訂單已建立，只保存在這個瀏覽器':'訂單已送出，請保存追蹤連結')}}}
 if(action==='demo-login'){await API.login();state.loaded=false;render();await refresh(true)}if(action==='logout'){viewRevision++;await API.logout();prep?.reset();state.changes=[];state.yesterday={};state.orders=[];state.cart=[];state.phone='';state.note='';state.loaded=false;render()}
 if(action==='pause'){const r=await mutate({action:'pause',value:!state.paused});if(r){render();toast(state.paused?'已暫停線上接單':'已恢復線上接單')}}
 if(action==='refresh')await refresh(true);if(action==='export-today')exportCsv(todayOrders());if(action==='export-period')exportCsv(period());if(action==='print')window.print();if(action==='new-tracking'){e.preventDefault();navigate('tracking')}
 if(action==='copy-track'){const url=new URL(location.href);url.searchParams.set('track',state.track);url.hash='tracking';try{await navigator.clipboard.writeText(url.href);toast('已複製追蹤連結')}catch{toast('無法自動複製，請複製網址列中的連結')}}
});
document.addEventListener('paste',e=>{
 if(e.target.id!=='phone'||!e.clipboardData)return;
 const digits=e.clipboardData.getData('text').replace(/[^0-9]/g,'');
 if(digits.length>=3){e.preventDefault();e.target.value=state.phone=digits.slice(-3);updateCheckout()}
});
document.addEventListener('input',e=>{const t=e.target;if(t.id==='phone'){t.value=t.value.replace(/[^0-9]/g,'').slice(-3);state.phone=t.value;updateCheckout()}if(t.id==='note')state.note=t.value;if(t.id==='menu-search'){state.search=t.value;$('#products').innerHTML=products(state.view==='staff')}if(t.id==='order-search'){state.orderSearch=t.value;const start=t.selectionStart;const shell=document.createElement('div');shell.innerHTML=ordersPage();$('#order-list').innerHTML=shell.querySelector('#order-list').innerHTML;t.setSelectionRange(start,start)}});
document.addEventListener('change',e=>{const t=e.target;if(t.id==='pickup-slot'){state.slot=t.value;updateCheckout()}if(t.id==='source-filter'){state.source=t.value;render()}if(t.dataset.side){if(t.checked)chosen.push(t.dataset.side);else chosen=chosen.filter(s=>s!==t.dataset.side);syncSides()}if(t.id==='no-sides'){noSides=t.checked;chosen=[];renderProduct();$('#no-sides')?.focus()}});
document.addEventListener('submit',async e=>{e.preventDefault();const f=e.target,d=new FormData(f);if(f.id==='login-form'){if(state.busy)return;state.busy=true;f.querySelector('button').disabled=true;try{await API.login(String(d.get('email')),String(d.get('password')));await refresh(true)}catch(e){toast(e.message)}finally{state.busy=false;if($('#login-form'))$('#login-form button').disabled=false}}if(f.id==='settings-form'){const r=await mutate({action:'service',opens:d.get('opens'),closes:d.get('closes'),pendingLimit:Number(d.get('pendingLimit')),maxWait:Number(d.get('maxWait')),capacity:Number(d.get('capacity')),minutes:Number(d.get('minutes')),lunchStart:d.get('lunchStart'),lunchEnd:d.get('lunchEnd'),dinnerStart:d.get('dinnerStart'),dinnerEnd:d.get('dinnerEnd'),soldOut:d.getAll('soldOut').map(Number)});if(r){prep.low=Number(d.get('low'));render();toast('營業設定已儲存')}}if(f.id==='cancel-form'){const r=await mutate({action:'update',id:f.dataset.order,status:'cancelled',reason:String(d.get('reason'))});if(r){$('#cancel-dialog').close();render();toast('訂單已取消，預約名額已釋出')}}if(f.id==='tracking-form'){let id=String(d.get('track')).trim();try{id=new URL(id).searchParams.get('track')||id}catch{}if(!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(id)){toast('請貼上完整追蹤連結或有效識別碼');return}const url=new URL(location.href);url.searchParams.set('track',id);url.hash='tracking';history.pushState({},'',url);route()}});
$('#product-dialog').addEventListener('close',()=>returningFocus?.isConnected&&returningFocus.focus());
document.addEventListener('keydown',e=>{if(e.key==='Escape'&&state.cartOpen)openCart(false);if(e.key==='Tab'&&state.cartOpen&&innerWidth<=850){const nodes=[...$('#cart').querySelectorAll('button:not(:disabled),input,textarea,select')];const first=nodes[0],last=nodes.at(-1);if(e.shiftKey&&document.activeElement===first){e.preventDefault();last.focus()}else if(!e.shiftKey&&document.activeElement===last){e.preventDefault();first.focus()}}});
window.addEventListener('popstate',route);window.addEventListener('hashchange',route);window.addEventListener('resize',()=>{if(innerWidth>850){$('#cart-shade').hidden=true;document.body.style.overflow=''}else if(state.cartOpen&&$('#cart'))openCart(true)});
$('#mode-notice').textContent=API.demo?'本機展示模式 · 訂單只保存在此瀏覽器，無法跨裝置接單':API.configured?'課程展示版 · Supabase 資料庫連線模式':'尚未設定 Supabase · 請依 README 完成連線';
const onBoard=()=>state.view==='staff'&&state.staffView==='orders'&&!!API.session();
route();
setInterval(()=>{if(!document.hidden&&!onBoard())refresh()},4000);
if(merchantPlatform){
 setInterval(()=>{if(!document.hidden&&onBoard()&&!state.busy&&!refreshTask)refresh()},1000);
 document.addEventListener('visibilitychange',()=>{if(!document.hidden&&onBoard())refresh()});
}

})();


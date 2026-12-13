/* 資料層：Supabase 連線與本機展示分開處理。顧客不需登入，店員使用 Auth。 */
(() => {
  const config = window.BENTO_CONFIG || {};
  const base = (config.supabaseUrl || '').replace(/\/$/, '');
  const key = config.supabaseKey || '';
  const configured = !!base && !!key;
  const demo = !configured && config.demoWhenUnconfigured === true;
  const defaults = {opens:"10:00",closes:"20:00",capacity:15,minutes:3,pendingLimit:3,maxWait:30,soldOut:[],lunchStart:'11:00',lunchEnd:'13:00',dinnerStart:'17:00',dinnerEnd:'19:00'};
  const dateKey = () => new Intl.DateTimeFormat('en-CA',{timeZone:'Asia/Taipei',year:'numeric',month:'2-digit',day:'2-digit'}).format(new Date());
  const localTime = () => new Intl.DateTimeFormat('en-GB',{timeZone:'Asia/Taipei',hour:'2-digit',minute:'2-digit',hour12:false}).format(new Date());
  const sessionKey='donburi-vanilla-session';
  const storeKey='donburi-vanilla-demo-v1';
  let refreshing;
  function session(){try{return JSON.parse(sessionStorage.getItem(sessionKey)||'null')}catch{return null}}
  function saveSession(value){sessionStorage.setItem(sessionKey,JSON.stringify(value))}
  async function requestJson(url,options){
    let response;try{response=await fetch(url,options)}catch{throw Error('無法連線到伺服器，請檢查網路後重試。')}
    return responseJson(response);
  }
  async function responseJson(r){
    const raw=await r.text();let data;
    try{data=JSON.parse(raw)}catch{throw Error(r.ok?'伺服器回傳格式異常，請稍後重試':`連線暫時異常（HTTP ${r.status}），請稍後重試。`)}
    if(!r.ok)throw Error(data.msg||data.error_description||data.message||`連線暫時異常（HTTP ${r.status}）`);
    return data;
  }
  async function auth(path,body){const d=await requestJson(base+'/auth/v1/'+path,{method:'POST',headers:{apikey:key,'Content-Type':'application/json'},body:JSON.stringify(body)});saveSession({...d,expires_at:Date.now()/1000+d.expires_in});return session()}
  function demoStore(){try{return JSON.parse(localStorage.getItem(storeKey))||{config:{...defaults},paused:false,orders:[]}}catch{throw Error('瀏覽器無法保存展示資料，請允許本機儲存或改用一般瀏覽模式。')}}
  function peakAt(time,c){return time>=c.lunchStart&&time<c.lunchEnd||time>=c.dinnerStart&&time<c.dinnerEnd}
  // 單一製作隊列：先從取餐期限往前預留預約區間，再把即時單放入空檔。
  function schedule(orders,minutes,at=Date.now()){
    const jobs=orders.filter(o=>o.day===dateKey()&&['pending','preparing'].includes(o.status));
    const amount=o=>Math.max(1,(o.items||[]).reduce((n,i)=>n+Number(i.qty||0),0));
    const duration=o=>amount(o)*minutes*60000;
    const byCreated=(a,b)=>Date.parse(a.created)-Date.parse(b.created)||Number(a.pickup||2147483647)-Number(b.pickup||2147483647)||String(a.id).localeCompare(String(b.id));
    let busyUntil=at, boundary=Infinity, feasible=true;const rows=[],windows=[];
    for(const o of jobs.filter(o=>o.status==='preparing').sort(byCreated)){
      const remaining=Math.max(60000,(Date.parse(o.productionStartedAt)||at)+(Number(o.productionMinutes)||amount(o)*minutes)*60000-at);
      rows.push({id:o.id,start:new Date(busyUntil).toISOString(),end:new Date(busyUntil+remaining).toISOString(),kind:'preparing',status:'preparing'});busyUntil+=remaining;
    }
    for(const o of jobs.filter(o=>o.status==='pending'&&o.slot&&o.slot!=='asap').sort((a,b)=>Date.parse(b.slot)-Date.parse(a.slot)||Date.parse(b.created)-Date.parse(a.created)||String(b.id).localeCompare(String(a.id)))){
      const end=Math.min(Date.parse(o.slot),boundary),start=end-duration(o);boundary=start;
      if(start<busyUntil)feasible=false;
      const row={id:o.id,start:new Date(start).toISOString(),end:new Date(end).toISOString(),kind:'reservation',status:'pending',atRisk:start<busyUntil};windows.push(row);rows.push(row);
    }
    windows.sort((a,b)=>Date.parse(a.start)-Date.parse(b.start));let cursor=busyUntil;
    for(const o of jobs.filter(o=>o.status==='pending'&&(!o.slot||o.slot==='asap')).sort(byCreated)){
      for(const w of windows){if(Date.parse(w.end)<=cursor)continue;if(cursor+duration(o)<=Date.parse(w.start))break;cursor=Math.max(cursor,Date.parse(w.end))}
      rows.push({id:o.id,start:new Date(cursor).toISOString(),end:new Date(cursor+duration(o)).toISOString(),kind:'immediate',status:'pending'});cursor+=duration(o);
    }
    rows.sort((a,b)=>Number(a.status!=='preparing')-Number(b.status!=='preparing')||Date.parse(a.start)-Date.parse(b.start)||String(a.id).localeCompare(String(b.id)));
    return {rows,busyUntil:new Date(busyUntil).toISOString(),feasible,asOf:new Date(at).toISOString()};
  }
  function slotCapacity(orders,minutes,slot,at=Date.now()){
    const plan=schedule(orders,minutes,at);if(!plan.feasible)return 0;
    const reserved=orders.filter(o=>o.day===dateKey()&&o.status==='pending'&&o.slot&&o.slot!=='asap');
    const boundaries=[Date.parse(slot),...reserved.map(o=>Date.parse(o.slot))].filter(t=>t>=Date.parse(slot));
    return Math.max(0,Math.min(99,...boundaries.map(t=>Math.floor((t-Date.parse(plan.busyUntil))/(minutes*60000))-reserved.filter(o=>Date.parse(o.slot)<=t).reduce((n,o)=>n+o.items.reduce((m,i)=>m+i.qty,0),0))));
  }
  const immediatePending=o=>o.source!=='onsite'&&o.day===dateKey()&&o.status==='pending'&&(!o.slot||o.slot==='asap');
  const openNow=c=>localTime()>=c.opens&&localTime()<c.closes;
  function slotsFor(s){const slots=[];if(!openNow(s.config))return slots;const day=dateKey();if(!peakAt(localTime(),s.config)&&s.orders.filter(immediatePending).length<s.config.pendingLimit)slots.push({time:'asap',remaining:null});for(let n=0;n<96;n++){const hh=String(Math.floor(n/4)).padStart(2,'0'),mm=String(n%4*15).padStart(2,'0');const time=`${day}T${hh}:${mm}:00+08:00`;if(hh+":"+mm>s.config.closes||Date.parse(time)<=Date.now())continue;const used=s.orders.filter(o=>o.day===day&&o.status!=='cancelled'&&o.source==='online'&&o.slot===time).reduce((a,o)=>a+o.items.reduce((b,i)=>b+i.qty,0),0);slots.push({time,remaining:Math.min(Math.max(0,Math.min(s.config.capacity,Math.max(1,Math.floor(15/s.config.minutes)))-used),slotCapacity(s.orders,s.config.minutes,time))})}return slots}
  function demoCall(b){const s=demoStore();s.config={...defaults,...s.config};s.inventory ||= {};const inv=s.inventory[dateKey()] ||= {};s.config.soldOut=BentoMenu.menu.filter(m=>!(inv[m.id]?.remaining>0)).map(m=>m.id);let response={ok:true};const staff=!!session()?.demo;
    if(b.action==='read'){
      if(b.ordersOnly){
        if(!staff||!b.staff)throw Error('需要店家權限');
        return {ordersOnly:true,queueVersion:2,day:dateKey(),orders:s.orders.filter(o=>o.day===dateKey()),queuePlan:schedule(s.orders,s.config.minutes),paused:s.paused,config:s.config,pendingCount:s.orders.filter(immediatePending).length};
      }
      const queue=s.orders.filter(o=>o.day===dateKey()&&['pending','preparing'].includes(o.status)&&(!o.slot||Date.parse(o.slot)<=Date.now())).reduce((a,o)=>a+o.items.reduce((n,i)=>n+i.qty,0),0);
      const plan=schedule(s.orders,s.config.minutes);const probe={id:'__estimate__',day:dateKey(),status:'pending',created:new Date().toISOString(),items:[{qty:1}],pickup:2147483647};const estimate=schedule([...s.orders,probe],s.config.minutes).rows.find(o=>o.id===probe.id);const data={config:s.config,paused:s.paused,slots:slotsFor(s),wait:Math.max(1,Math.ceil((Date.parse(estimate.end)-Date.now())/60000)),queueVersion:2,acceptVersion:1,featureVersion:3,rulesVersion:4,inventory:inv,pendingCount:s.orders.filter(immediatePending).length};
      if(b.track){const o=s.orders.find(o=>o.id===b.track);data.order=o?{...o,phone:undefined}:null;const idx=plan.rows.findIndex(r=>r.id===o?.id);if(idx>=0)data.trackingEstimate={...plan.rows[idx],ahead:idx,asOf:plan.asOf}}
      if(b.staff){if(!staff)throw Error('請先登入店家工作台');data.orders=s.orders;data.queuePlan=plan}
      if(!b.staff){
        delete data.inventory;
        data.availableSides=[];data.canAddSides=(inv[41]?.remaining||0)>=3;data.canAddPair=(inv[41]?.remaining||0)>=2;
        if(data.order){delete data.order.inventoryDay;delete data.order.reservedSides}
      }
      return data;
    }
    if(['service','pause','update','inventory','accept','earlyStart'].includes(b.action)&&!staff)throw Error('需要店家權限');
    if(b.action==='inventory'){
      const id=Number(b.itemId),n=Number(b.quantity);if(!BentoMenu.menu.some(m=>m.id===id)||!Number.isInteger(n)||n<0||n>9999)throw Error('餐點或份數錯誤');
      if(b.mode==='initial'){if(inv[id])throw Error('今日已設定備料，請使用追加或損耗');inv[id]={prepared:n,remaining:n}}
      else if(b.mode==='add'){if(!inv[id])throw Error('請先設定今日備料');inv[id].prepared+=n;inv[id].remaining+=n}
      else if(b.mode==='loss'){if(!inv[id]||inv[id].remaining<n)throw Error('損耗不得超過可售份數');inv[id].remaining-=n}
      else throw Error('無效備料操作');
    }else if(b.action==='service'){
      if(!Number.isInteger(b.pendingLimit)||b.pendingLimit<1||b.pendingLimit>50||!Number.isInteger(b.maxWait)||b.maxWait<3||b.maxWait>180)throw Error('未接單上限 1–50 筆，等待 3–180 分鐘');
      if(!Number.isInteger(b.capacity)||b.capacity<1||b.capacity>100||!Number.isInteger(b.minutes)||b.minutes<1||b.minutes>30)throw Error('份數需 1–100，每份分鐘需 1–30');
      if(![b.lunchStart,b.lunchEnd,b.dinnerStart,b.dinnerEnd].every(t=>/^([01]\d|2[0-3]):(00|15|30|45)$/.test(t))||!(b.lunchStart<b.lunchEnd&&b.lunchEnd<=b.dinnerStart&&b.dinnerStart<b.dinnerEnd))throw Error('午晚尖峰時間需依序排列，並使用15分鐘間隔');
      if(!schedule(s.orders,b.minutes).feasible)throw Error('新的製作時間會影響既有預約，請先處理衝突訂單');
      if(!(b.opens<b.closes))throw Error('營業開始時間需早於結束時間');
      s.config={opens:b.opens,closes:b.closes,pendingLimit:b.pendingLimit,maxWait:b.maxWait,capacity:b.capacity,minutes:b.minutes,soldOut:b.soldOut,lunchStart:b.lunchStart,lunchEnd:b.lunchEnd,dinnerStart:b.dinnerStart,dinnerEnd:b.dinnerEnd};
    }else if(b.action==='pause')s.paused=!!b.value;
    else if(['accept','earlyStart'].includes(b.action)){
      const o=s.orders.find(x=>x.id===b.id&&x.day===dateKey()&&x.source==='online'&&x.status==='pending'&&x.slot&&x.slot!=='asap');
      if(!o)throw Error('請選擇今日尚未製作的預約單');
      o.acceptedAt ||= new Date().toISOString();
      if(b.action==='earlyStart'){
        if(s.orders.some(r=>r.day===dateKey()&&r.status==='preparing'))throw Error('目前有餐點製作中，請先接單等候');
        o.status='preparing';o.productionStartedAt=new Date().toISOString();o.productionMinutes=o.items.reduce((n,i)=>n+i.qty,0)*s.config.minutes;
        const next=schedule(s.orders,s.config.minutes),close=Date.parse(dateKey()+'T'+s.config.closes+':00+08:00');
        if(!next.feasible||next.rows.some(r=>Date.parse(r.end)>close||r.kind==='immediate'&&Date.parse(r.end)>Date.now()+s.config.maxWait*60000))throw Error('提前製作會影響其他訂單或超出營業時間，請先接單等候');
      }
    }else if(b.action==='update'){
      const o=s.orders.find(o=>o.id===b.id);if(!o)throw Error('找不到訂單');const next=b.status||o.status;
      const allowed={pending:['preparing','cancelled'],preparing:['ready','cancelled'],ready:['completed','cancelled'],completed:[],cancelled:[]};
      if(['completed','cancelled'].includes(o.status)||next!==o.status&&!allowed[o.status].includes(next))throw Error('狀態已變更，請重新整理');
      if(next==='cancelled'){if(o.paid||b.paid)throw Error('已付款訂單暫不支援退款');if(!b.reason?.trim())throw Error('請填寫取消原因');o.cancelReason=b.reason.trim().slice(0,200)}
      if(next==='completed'&&!o.paid&&!b.paid)throw Error('請先確認收款');
      if(o.status==='pending'&&next==='preparing'){
        const plan=schedule(s.orders,s.config.minutes),first=plan.rows.find(r=>r.status==='pending');
        if(s.orders.some(r=>r.day===dateKey()&&r.status==='preparing'))throw Error('目前仍有製作中訂單，請先標記待取餐');
        if(first?.id!==o.id)throw Error('請先處理排在前面的訂單，避免影響預約取餐');
        if(Date.parse(first.start)>Date.now()+1000)throw Error('尚未到建議製作時間');
        o.productionStartedAt=new Date().toISOString();o.productionMinutes=o.items.reduce((n,i)=>n+i.qty,0)*s.config.minutes;
      }
      if(next==='cancelled'&&o.status==='pending'&&o.inventoryDay){const dayInv=s.inventory[o.inventoryDay];if(o.reservedSides)dayInv[41].remaining+=o.reservedSides;o.items.forEach(i=>{if(dayInv?.[i.id])dayInv[i.id].remaining+=i.qty})}o.status=next;if(b.paid)o.paid=1;
    }else if(b.action==='create'){
      if(s.orders.some(o=>o.id===b.requestId))return {id:b.requestId};
      const onsite=b.source==='onsite';if(onsite&&!staff)throw Error('現場點餐需要店家登入');if(!onsite&&s.paused)throw Error('目前暫停線上接單');
      const phone=onsite?'':String(b.phone??'');if(!onsite&&!/^[0-9]{3}$/.test(phone))throw Error('請輸入電話末三碼（3 位數字）');
      if(!Array.isArray(b.items)||!b.items.length||b.items.length>20)throw Error('請選擇 1–20 筆餐點');
      const items=b.items.map(i=>{const m=BentoMenu.menu.find(m=>m.id===i.id);if(!m||s.config.soldOut.includes(i.id))throw Error('有餐點已售完，請調整購物車');if(!Number.isInteger(i.qty)||i.qty<1||i.qty>99)throw Error('餐點數量錯誤');const noSides=!!i.noSides&&m.category==='定食';const needed=m.category==='單點'||noSides?0:[11,19].includes(m.id)?2:3;const sides=noSides?[]:i.sides;if(!Array.isArray(sides)||sides.length!==needed||new Set(sides).size!==needed||!sides.every(v=>BentoMenu.sides.includes(v)))throw Error('配菜數量錯誤');return {...m,price:m.price-(noSides?20:0),qty:i.qty,sides,noSides}});
      if(!openNow(s.config))throw Error("目前非營業時間");if(!onsite&&b.slot==="asap"&&s.orders.filter(immediatePending).length>=s.config.pendingLimit)throw Error('未接單已達上限，請稍後再試');const demand={};items.forEach(i=>demand[i.id]=(demand[i.id]||0)+i.qty);const reservedSides=items.reduce((n,i)=>n+i.qty*i.sides.length,0);if(reservedSides)demand[41]=(demand[41]||0)+reservedSides;for(const id in demand)if(!inv[id]||inv[id].remaining<demand[id])throw Error('庫存不足，請重新選購');
      const amount=items.reduce((n,i)=>n+i.qty,0);if(amount>99)throw Error('單筆最多99份');
      if(!onsite){const slot=slotsFor(s).find(x=>x.time===b.slot);if(!slot)throw Error('請重新選擇有效取餐時間');if(slot.remaining!==null&&slot.remaining<amount)throw Error('此時段名額不足，請選其他時段')}
      const o={reservedSides,inventoryDay:dateKey(),id:b.requestId,day:dateKey(),created:new Date().toISOString(),seq:s.orders.length+1,pickup:Math.max(0,...s.orders.filter(o=>o.day===dateKey()).map(o=>o.pickup))+1,status:'pending',paid:onsite?1:0,source:onsite?'onsite':'online',items,total:items.reduce((n,i)=>n+i.price*i.qty,0),slot:onsite||b.slot==='asap'?null:b.slot,phone,note:String(b.note||'').slice(0,300)};s.orders.push(o);const plan=schedule(s.orders,s.config.minutes);const estimate=plan.rows.find(r=>r.id===o.id);
      if(o.slot&&!plan.feasible)throw Error('此時段製作產能不足，請選較晚的預約時間');
      if(estimate&&Date.parse(estimate.end)>Date.parse(dateKey()+"T"+s.config.closes+":00+08:00"))throw Error('今日製作隊列已滿');
      if(!o.slot&&Math.ceil((Date.parse(estimate.end)-Date.now())/60000)>s.config.maxWait)throw Error('即時單預估等待超過上限，請改選預約');for(const id in demand)inv[id].remaining-=demand[id];if(onsite){
        o.acceptedAt=o.created;
        if(plan.feasible&&plan.rows[0]?.id===o.id&&Date.parse(estimate.start)<=Date.now()){
          o.status='preparing';o.productionStartedAt=o.created;o.productionMinutes=amount*s.config.minutes;
        }
      }
      response={id:o.id,queueEstimate:estimate,started:o.status==='preparing'};
    }else throw Error('無效操作');
    localStorage.setItem(storeKey,JSON.stringify(s));return response;
  }
  const dateOf=v=>new Intl.DateTimeFormat('en-CA',{timeZone:'Asia/Taipei',year:'numeric',month:'2-digit',day:'2-digit'}).format(new Date(v));
  let queueReady=demo;
  async function rpc(b){if(demo)return demoCall(b);if(!configured)throw Error('尚未設定 Supabase，請參考 README');if((b.action==='create'||b.action==='update'&&b.status==='preparing')&&!queueReady)throw Error('資料庫排單保護尚未啟用，請先執行 Supabase SQL 更新');let s=session();if(s?.expires_at<Date.now()/1000+60){refreshing ||= auth('token?grant_type=refresh_token',{refresh_token:s.refresh_token}).finally(()=>refreshing=null);try{s=await refreshing}catch{sessionStorage.removeItem(sessionKey);throw Error('登入已到期，請重新登入')}}const headers={apikey:key,'Content-Type':'application/json'};if(s?.access_token)headers.Authorization='Bearer '+s.access_token;else if(key.startsWith('eyJ'))headers.Authorization='Bearer '+key;const d=await requestJson(base+'/rest/v1/rpc/shop_api',{method:'POST',headers,body:JSON.stringify({b})});if(b.action==='read')queueReady=d.queueVersion===2;return d}
  async function login(email,password){if(demo){saveSession({demo:true});return}await auth('token?grant_type=password',{email,password});try{await rpc({action:'read',staff:true})}catch(e){sessionStorage.removeItem(sessionKey);throw e}}
  async function logout(){const s=session();sessionStorage.removeItem(sessionKey);if(configured&&s?.access_token){try{await fetch(base+'/auth/v1/logout',{method:'POST',headers:{apikey:key,Authorization:'Bearer '+s.access_token}})}catch{ /* 本機登入資訊已清除。 */ }}}
  window.BentoAPI={rpc,login,logout,session,demo,configured,defaults,dateKey,peakAt,slotsFor,schedule,slotCapacity};
})();


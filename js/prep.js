/* POS only. Keep drafts separate from the server snapshot. */
window.makePrep=({state,API,esc,toast,refresh,render,menu,sides,base})=>{
const names=['唐揚雞','燒肉','日式炸豬排','黃金雞排','脆雞','親子丼','蒲燒鯛魚','日式照燒里肌肉排','紅燒牛腩','燉雞','梅花肉片','菜飯','黑胡椒牛柳','嫩雞','原味咖哩',...sides,'貢丸蛋花湯','荷包蛋／滑蛋'];
const $=id=>document.getElementById(id);
const labels=['充足','即將售完','已售完','未設定'],colors=['#217353','#ad590d','#be5043','#63707f'],bg=['#e3f3e9','#fff0d9','#fce8e4','#edf0f4'];
const icons=['M4 7l8-4 8 4v10l-8 4-8-4z M4 7l8 4 8-4m-8 4v10M8 5l8 4','M10 4Q12 1 14 4L22 19Q23 21 20 21H4Q1 21 2 19ZM12 9v5m0 3v.2','M3 12a9 9 0 1 0 18 0a9 9 0 1 0-18 0M8 12h8','M8 5H5v16h14V5h-3M8 3h8v4H8ZM9 12h6m-6 4h4','M4 4h16v16H4zM8 2v4M16 2v4M4 9h16M8 14h8m-4-3v6','M3 4h2l3 12h10l3-9H6M10 20h.1m7 0h.1M11 11h5m-2.5-2.5v5'];
const icon=i=>'<svg viewBox="0 0 24 24"><path d="'+icons[i]+'"/></svg>';
function food(i){
 let c=['#c7732c','#be654a','#da913c','#dd9b43','#c36a27','#ebb548','#a35733','#b15e44','#914528','#d6a669','#cf7861','#75a951','#834733','#d19767','#c78c37','#77ab52','#398958','#d5be67','#ea8f36','#98553d','#f2ba29','#b38c68','#f1ad34'][i];
 let shape=i===1||[6,7,10].includes(i)?[0,1,2].map(j=>'<g transform="translate('+(j*5-5)+' '+(j*5-6)+') rotate(-22 25 25)"><rect x="10" y="17" width="28" height="14" rx="6" fill="'+c+'" stroke="#813d27"/><path d="M12 22q6-5 12 0t12 0" fill="none" stroke="#ffce98" stroke-width="3"/></g>').join(''):i===2||i===3?[0,1,2,3,4].map(j=>'<rect transform="rotate(24 25 25)" x="'+(8+j*7)+'" y="'+(11+Math.abs(2-j)*3)+'" width="7" height="'+(28-Math.abs(2-j)*6)+'" fill="'+c+'" stroke="#965329" rx="3"/>').join(''):i===22?'<ellipse cx="25" cy="25" rx="18" ry="15" fill="white"/><circle cx="25" cy="24" r="9" fill="orange"/>':[[16,20],[29,15],[35,28],[18,33],[25,25]].map(([x,y])=>'<g transform="translate('+x+' '+y+')"><path d="M-8-3Q-7-10 1-8Q10-8 9 2Q8 10-1 9Q-11 8-8-3" fill="'+c+'" stroke="#52250044" stroke-width="2"/><path d="M-5-2l4-3m4 2h1" stroke="#fff6ad" stroke-width="2.5"/></g>').join('');
 return '<svg viewBox="0 0 50 50"><circle cx="25" cy="25" r="24" fill="#f6efe1"/><path d="M12 28Q1 21 9 9Q22 12 19 26M23 26Q29 3 43 12Q44 25 23 26" fill="#77a25c"/>'+shape+'</svg>'
}
let draft={},day='',query='',group=0,filter=0,saving=false,threshold=Number(localStorage.getItem('prepLow')||5);
const reset=()=>{draft={};query='';group=filter=0;day=''};
const inventory=id=>state.inventory[id];
const items=()=>state.shared?names.map((name,j)=>({name,id:100+j,g:j<15?1:j<21?2:3})):menu.map(m=>({...m,g:m.id===41?2:m.category==='單點'?3:1})).sort((a,b)=>(b.id===41)-(a.id===41));
const status=id=>!inventory(id)?3:!inventory(id).remaining?2:inventory(id).remaining<=threshold?1:0;
function stats(){
 return labels.map((label,i)=>`<button data-pfilter="${i}" class="${filter===i?'selected':''}"><i style="background:${bg[i]};color:${colors[i]}">${icon(i)}</i><span>${i?label:'全部'}<b>${items().filter(p=>!i||status(p.id)===i).length} 項</b></span></button>`).join('')
}
function row(p){
 const {id,name}=p,v=inventory(id),s=status(id),links=state.shared?menu.filter(m=>base[m.id]===id):[];
 if((filter&&filter!==s)||(group&&group!==p.g)||![name,...links.map(m=>m.name)].some(n=>n.includes(query.trim())))return '';
 const desc=state.shared?(p.g===2?'套餐與單點':links.length>1?links.length+' 款餐點共用':'獨立備料'):id===41?'套餐與單點共用':p.category;
 return `<div data-item="${id}" class="prep-row" style="--tone:${colors[s]};--tint:${bg[s]}">
 <div class="prep-name">${food(state.shared?id-100:(base[id]||115)-100)}<div><b>${name}</b><small>${desc}</small></div></div>
 <div class="prep-qty">${v?v.prepared+' 份':`<input type="number" step="1" min="0" max="9999" aria-label="${name}今日備料" data-pqty="${id}" placeholder="份數" value="${esc(draft[id]??'')}" ${saving?'disabled':''}>`}</div>
 <div class="prep-left">剩餘 ${v?v.remaining:'—'} 份${v?`<progress max="${v.prepared||1}" value="${v.remaining}"></progress>`:''}</div>
 <span class="prep-pill">${labels[s]}</span>
 ${v?`<button data-adjust="${id}" ${saving?'disabled':''}>＋ 補料</button>`:'<small>填入後儲存</small>'}</div>`
}
const list=()=>items().map(row).join('')||'<p class="empty">目前沒有符合條件的品項。</p>';
function hint(){return Object.keys(draft).length?Object.keys(draft).length+' 項待儲存':'尚未設定的品項不開放販售'}
function page(){
 return `<section class="prep"><div class="prep-top"><div><h1>今日備料</h1><small>${API.dateKey()} · ${state.shared?'共用食材':'依餐點備料'}</small></div>
 ${state.shared?`<div><button data-prep="log">異動紀錄</button> <button data-prep="copy">${icon(4)} 套用昨日備料</button></div>`:''}</div>
 ${state.shared?'':`<p class="notice">${state.legacyUntil?'今日沿用舊庫存，明日自動切換食材備料。':'尚未啟用共用食材，請更新 inventory_capacity.sql。目前按品項逐筆儲存。'} 配菜請填「配菜（每樣）」總份數。</p>`}
 <div class="prep-stats" id="prep-stats">${stats()}</div>
 <div class="glass prep-table"><div class="prep-tools"><div>${['全部',state.shared?'主食材':'主餐','配菜','其他單點'].map((x,k)=>`<button data-pgroup="${k}" class="${group===k?'selected':''}">${x}</button>`).join('')}</div><input id="prep-search" type="search" placeholder="搜尋食材或餐點" value="${esc(query)}"></div>
 <div class="prep-row prep-head"><span>${state.shared?'食材':'餐點'}</span><span>今日備料</span><span>剩餘份數</span><span>庫存狀態</span><span>操作</span></div><div id="prep-list">${list()}</div></div>
 <div class="prep-save glass"><span id="prep-hint">${hint()}</span><button data-prep="save" class="primary" id="prep-save" ${!state.loaded||state.busy||saving||!Object.keys(draft).length?'disabled':''}>${saving?'儲存中…':'全部儲存'}</button></div></section>`
}
function sync(d){
 let next=API.dateKey()+'-'+(d.prepVersion||4);
 if(day&&day!==next){reset();$('prep-dialog')?.close()}
 day=next;state.shared=d.prepVersion===5;state.legacyUntil=d.legacyUntil;state.yesterday=d.yesterday||{};state.changes=d.changes||[];
 for(const id in draft)if(inventory(id)){delete draft[id];if(!saving)toast('此品項已設定，已同步目前庫存')}
}
function paint(){
 if(!$('prep-list'))return;
 const el=document.activeElement,id=el?.dataset.pqty;
 $('prep-stats').innerHTML=stats();$('prep-list').innerHTML=list();
 if(id)document.querySelector('[data-pqty="'+id+'"]')?.focus({preventScroll:true});
 update()
}
function update(){
 if(!$('prep-hint'))return;
 $('prep-hint').textContent=hint();$('prep-save').disabled=saving||state.busy||!state.loaded||!Object.keys(draft).length
}
function modal(title,html,action,cb){
 let dlg=$('prep-dialog');if(!dlg){dlg=document.createElement('dialog');dlg.id='prep-dialog';document.body.append(dlg)}
 dlg.innerHTML=`<div class="modal-head"><h2>${title}</h2><button aria-label="關閉" data-prep="close">×</button></div><form>${html}<p role="alert" id="prep-error"></p>${action?`<button class="primary">${action}</button>`:''}</form>`;
 dlg.querySelector('form').onsubmit=e=>{e.preventDefault();if(action)cb(new FormData(e.target))};dlg.showModal()
}
async function write(changes){
 if(saving||state.busy||!state.loaded||!changes.length)return;
 if(day!==API.dateKey()+'-'+(state.shared?5:4)){toast('日期已變更，請重新確認備料');return refresh(true)}
 saving=state.busy=true;
 $('prep-dialog')?.close();render();
 let done=0,error='';
 try{
  if(state.shared){await API.rpc({action:'prep',day:API.dateKey(),changes});done=changes.length}
  else for(const c of changes){
   await API.rpc({action:'inventory',mode:c.mode,itemId:c.id,quantity:c.qty});delete draft[c.id];done++
  }
  for(const c of changes)delete draft[c.id]
 }catch(e){error=e.message}
 finally{await refresh(true);saving=state.busy=false;render();toast(error?'已儲存 '+done+' 項，請核對庫存。'+error:'已更新 '+done+' 項備料')}
}
document.addEventListener('input',e=>{
 const id=e.target.dataset.pqty;
 if(id){if(e.target.value==='')delete draft[id];else draft[id]=e.target.value;update()}
 if(e.target.id==='prep-search'){query=e.target.value;paint()}
});
document.addEventListener('click',e=>{
 const b=e.target.closest('button');if(!b)return;
 const {pfilter,pgroup,adjust,prep}=b.dataset;
 if(prep==='close')return $('prep-dialog').close();
 if(saving||state.busy||state.view!=='staff'||!API.session())return;
 if(pfilter!==undefined){filter=+pfilter;group=0;query='';render()}
 if(pgroup!==undefined){group=+pgroup;filter=0;render()}
 if(prep==='save'){
  const changes=Object.entries(draft).map(([id,n])=>({id:+id,qty:Number(n),mode:'initial'}));
  const bad=changes.find(c=>!Number.isInteger(c.qty)||c.qty<0||c.qty>9999);
  if(bad)return toast(items().find(p=>p.id===bad.id).name+' 請填 0 到 9999 的整數');
  write(changes)
 }
 if(prep==='copy'){
  const rows=items().filter(p=>!inventory(p.id)&&!(p.id in draft)&&state.yesterday[p.id]!=null);
  if(!rows.length)return toast('昨日沒有可帶入的資料，或今日已經設定');
  modal('套用昨日備料','<p>只帶入未設定項目，確認後再按全部儲存。</p>'+rows.map(p=>'<p>'+p.name+'　'+Number(state.yesterday[p.id])+' 份</p>').join(''),'帶入草稿',()=>{
   for(const p of rows)if(!inventory(p.id))draft[p.id]=state.yesterday[p.id];query='';filter=group=0;$('prep-dialog').close();render()
  })
 }
 if(prep==='log')modal('今日異動紀錄',state.changes.map(c=>`<p>${esc(new Date(c.at_time).toLocaleTimeString('zh-TW',{timeZone:'Asia/Taipei'}))}　${esc(names[c.item-100])}　${esc(({order:'下單扣除',initial:'首次備料',cancel:'取消回補',loss:'損耗',add:'補料'})[c.kind])} ${+c.amount} 份</p>`).join('')||'今日尚無異動');
 if(adjust){
  const id=+adjust,v=inventory(id);if(!v)return;
  modal(items().find(p=>p.id===id).name,`<p>目前剩餘 ${v.remaining} 份</p><label class="field">操作<select name="mode"><option value="add">追加備料</option><option value="loss">扣除損耗</option></select></label><label class="field">異動份數<input type="number" min="1" max="9999" name="qty" required></label>`,'確認異動',form=>{
   const mode=form.get('mode'),qty=Number(form.get('qty'));
   if(mode==='loss'&&qty>v.remaining)return $('prep-error').textContent='損耗不能超過目前庫存';
   write([{id,mode,qty,expected:v.prepared,left:v.remaining}])
  })
 }
});
return {page,sync,paint,reset,update,get low(){return threshold},set low(v){threshold=v;localStorage.setItem('prepLow',v)}}
};

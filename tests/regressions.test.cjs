const {JSDOM}=require('jsdom'),fs=require('fs'),assert=require('assert');
const tick=()=>new Promise(r=>setTimeout(r,15));
function page(file='index.html',url='https://test.invalid/'+file){const dom=new JSDOM(fs.readFileSync(file,'utf8'),{url,runScripts:'outside-only'}),w=dom.window;w.setInterval=()=>0;w.BENTO_CONFIG={demoWhenUnconfigured:true};w.HTMLDialogElement.prototype.showModal=function(){this.open=true};w.HTMLDialogElement.prototype.close=function(){this.open=false};w.confirm=()=>true;for(const f of ['js/menu.js','js/api.js','js/prep.js'])w.eval(fs.readFileSync(f,'utf8'));return dom}
const app=w=>w.eval(fs.readFileSync('js/app.js','utf8'));
(async()=>{
 // All sold out, then restocked: recommendation must return without a page reload.
 {const d=page(),w=d.window;app(w);await tick();assert(w.document.querySelector('#recommend-result').textContent.includes('售完'));await w.BentoAPI.login();await w.BentoAPI.rpc({action:'inventory',itemId:41,mode:'initial',quantity:9});await w.BentoAPI.rpc({action:'inventory',itemId:0,mode:'initial',quantity:3});w.dispatchEvent(new w.Event('hashchange'));await tick();assert(w.document.querySelector('#recommend-result').textContent.includes('燒肉丼'));d.window.close()}
 // A read already in flight must not suppress the fresh read after inventory is saved.
 {const d=page('pos.html'),w=d.window;await w.BentoAPI.login();const api=w.BentoAPI,real=api.rpc;let held,blocked=false;
 api.rpc=async b=>{if(b.action==='read'&&blocked){blocked=false;const stale=await real(b);return new Promise(resolve=>held=()=>resolve(stale))}return real(b)};
 app(w);await tick();w.document.querySelector('[data-staff-view="prep"]').click();await tick();blocked=true;w.document.querySelector('[data-staff-view="prep"]').click();await tick();const f=w.document.querySelector('[data-pqty="0"]');f.value=5;f.dispatchEvent(new w.Event('input',{bubbles:true}));w.document.querySelector('#prep-save').click();await tick();held();await tick();await tick();assert(w.document.querySelector('[data-item="0"]').textContent.includes('剩餘 5 份'));d.window.close()}
 // A stale response from the previous tracking link must not replace the newly requested order.
 {const id1='00000000-0000-4000-8000-000000000001',id2='00000000-0000-4000-8000-000000000002';const d=page('index.html','https://test.invalid/index.html?track='+id1+'#tracking'),w=d.window;let release;const cfg=w.BentoAPI.defaults;
 w.BentoAPI.rpc=async b=>{const response={queueVersion:2,config:cfg,slots:[],order:{id:b.track,pickup:b.track===id1?1:2,day:'2026-12-09',status:'pending',items:[],paid:0,total:0}};if(b.track===id1)return new Promise(r=>release=()=>r(response));return response};
 app(w);await tick();w.history.pushState({},'','?track='+id2+'#tracking');w.dispatchEvent(new w.Event('popstate'));release();await tick();await tick();assert.equal(w.document.querySelector('.tracking-num').textContent,'002');d.window.close()}
 // Outage must disable checkout even when an earlier read succeeded.
 {const d=page(),w=d.window;app(w);await tick();const real=w.BentoAPI.rpc;w.BentoAPI.rpc=async()=>{throw Error('連線中斷')};w.dispatchEvent(new w.Event('hashchange'));await tick();assert(w.document.querySelector('#checkout').disabled);assert(w.document.querySelector('#availability-note').textContent.includes('連線中斷'));w.BentoAPI.rpc=real;w.dispatchEvent(new w.Event('hashchange'));await tick();assert(!w.document.querySelector('#availability-note').textContent.includes('連線中斷'));d.window.close()}
 // Plain-text 503 gateway responses should be readable to the user.
 {const d=page(),w=d.window;w.BENTO_CONFIG={supabaseUrl:'https://database.invalid',supabaseKey:'sb_publishable_test'};w.fetch=async()=>({ok:false,status:503,text:async()=> 'upstream connect error'});w.eval(fs.readFileSync('js/api.js','utf8'));await assert.rejects(()=>w.BentoAPI.rpc({action:'read'}),/HTTP 503/);w.fetch=async()=>{throw new TypeError('Failed to fetch')};await assert.rejects(()=>w.BentoAPI.rpc({action:'read'}),/檢查網路/);d.window.close()}
 console.log('PASS: recommendation recovery, mutation/read race, tracking navigation race, outage/recovery, plain-text 503');
})().catch(e=>{console.error(e);process.exit(1)});

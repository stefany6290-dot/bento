const fs=require('fs'),assert=require('assert'),{JSDOM}=require('jsdom');
module.exports=async function testPrep(call,db){
 const wait=()=>new Promise(r=>setTimeout(r,30));
 await db.exec("insert into shop_inventory values('2026-12-12',101,11,1)");
 async function page(file){
  const w=new JSDOM(fs.readFileSync(file,'utf8'),{url:'https://test.invalid/'+file,pretendToBeVisual:true,runScripts:'outside-only'}).window;
  w.setInterval=(f,ms)=>{if(ms===4000)w.poll=f};
  w.HTMLDialogElement.prototype.showModal=function(){this.open=true};
  w.HTMLDialogElement.prototype.close=function(){this.open=false};
  const D=w.Date;w.Date=class extends D{constructor(...a){super(...(a.length?a:['2026-12-13T05:05:00Z']))}static now(){return new D('2026-12-13T05:05:00Z').getTime()}};
  w.BENTO_CONFIG={demoWhenUnconfigured:true};
  for(const f of ['menu','api','prep'])w.eval(fs.readFileSync('js/'+f+'.js','utf8'));
  if(file==='pos.html')await w.BentoAPI.login();
  w.BentoAPI.rpc=call;
  w.eval(fs.readFileSync('js/app.js','utf8'));await wait();
  return w
 }
 const pos=await page('pos.html'),$=s=>pos.document.querySelector(s);
 $('[data-staff-view="prep"]').click();await wait();
 assert.equal(pos.document.querySelectorAll('[data-item]').length,23);
 assert.equal(pos.document.querySelectorAll('.prep svg').length,0);
 $('[data-prep="copy"]').click();$('#prep-dialog form button').click();
 assert.equal($('[data-pqty="101"]').value,11);
 const input=$('[data-pqty="102"]');input.value=15;input.dispatchEvent(new pos.Event('input',{bubbles:true}));
 $('#prep-save').click();await wait();await wait();
 assert($('[data-item="101"]').textContent.includes('剩餘 11 份'));
 assert($('[data-item="102"]').textContent.includes('剩餘 15 份'));
 const draft=$('[data-pqty="103"]');draft.value=8;draft.dispatchEvent(new pos.Event('input',{bubbles:true}));
 const customer=await page('index.html'),c=s=>customer.document.querySelector(s);
 assert(!c('#products').textContent.includes('剩 '));
 c('.product[data-product="41"]').click();
 assert(!c('#product-dialog').textContent.includes('可選 '));
 assert(c('[data-side="炒豆芽"]').disabled);
 c('[data-side="高麗菜"]').click();c('[data-action="add-product"]').click();
 c('.product[data-product="1"]').click();
 for(const side of ['高麗菜','花椰菜','玉米'])c('[data-side="'+side+'"]').click();
 c('[data-action="add-product"]').click();
 for(const [sel,val,event] of [['#phone','007','input'],['#pickup-slot','asap','change']]){
  c(sel).value=val;c(sel).dispatchEvent(new customer.Event(event,{bubbles:true}))
 }
 assert(!c('#checkout').disabled);c('#checkout').click();await wait();await wait();
 pos.poll();await wait();
 assert($('[data-item="100"]').textContent.includes('剩餘 6 份'));
 assert($('[data-item="115"]').textContent.includes('剩餘 4 份'));
 assert.equal($('[data-pqty="103"]').value,8);
 $('[data-adjust="100"]').click();$('#prep-dialog input').value=2;$('#prep-dialog form button').click();await wait();await wait();
 assert($('[data-item="100"]').textContent.includes('剩餘 8 份'));
 assert.equal($('[data-pqty="103"]').value,8);
 pos.close();customer.close();console.log('PASS: POS + customer UI, yesterday, batch, choices, order, polling, restock, drafts')
}

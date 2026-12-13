import os
from playwright.sync_api import sync_playwright
from pathlib import Path
with sync_playwright() as pw:
 b=pw.chromium.launch(executable_path=os.environ.get('CHROMIUM_PATH'))
 page=b.new_page(viewport={'width':1440,'height':900})
 page.set_default_timeout(3500)
 page.on('pageerror',lambda e: print('ERR',e))
 def mock(route):
  name=route.request.url.split('?')[0].split('local.test/')[-1]
  if name=='config.js':route.fulfill(content_type='application/javascript',body='window.BENTO_CONFIG={demoWhenUnconfigured:true}')
  elif Path(name).is_file():route.fulfill(path=name)
  else:route.abort()
 page.route('**/*',mock)
 page.clock.set_fixed_time('2026-12-13T05:05:00Z')
 page.goto('https://local.test/pos.html')
 page.click('[data-action="demo-login"]')
 page.click('[data-staff-view="settings"]')
 for i,n in [(0,10),(41,6)]:
  f=page.locator(f'form[data-item="{i}"]')
  f.locator('input').fill(str(n));f.locator('button').click()
  f.get_by_text('剩餘',exact=False).wait_for()
 page.goto('https://local.test/index.html')
 page.click('.product[data-product="0"]')
 cb=page.get_by_label('高麗菜')
 cb.check();cb.focus()
 page.wait_for_timeout(4400)
 assert cb.is_checked() and cb.evaluate('(el)=>document.activeElement===el')
 print('focus pass')
 for v in ['玉米','花椰菜']:page.get_by_label(v).check()
 page.click('[data-action="add-product"]')
 opts=page.locator('#pickup-slot').inner_text()
 print(opts[:110],opts[-35:]);assert '剩 2 份' in opts and '23:45' not in opts
 page.select_option('#pickup-slot','asap')
 page.fill('#phone','0900000000')
 page.click('#checkout')
 page.get_by_text('等待店家接單，尚未開始製作').wait_for()
 assert '分鐘後可取餐' not in page.locator('body').inner_text()
 print('tracking pending pass')
 url=page.url
 page.goto('https://local.test/pos.html')
 page.click('[data-staff-view="orders"]')
 page.click('[data-next="preparing"]')
 page.locator('#sticker-dialog').wait_for()
 page.goto(url)
 page.get_by_text('分鐘後可取餐').wait_for()
 print('preparing pass')
 b.close()

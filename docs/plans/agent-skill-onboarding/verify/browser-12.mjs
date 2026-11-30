import { readFile, writeFile } from 'node:fs/promises';
const directory='F:/TMP-PROJECTS/aragon-router/docs/plans/agent-skill-onboarding/verify';
const state=JSON.parse(await readFile(directory+'/browser-space.json','utf8'));
const task=await taskSpace(state.id);const page=task.page('p1');
await page.cdp('Emulation.setDeviceMetricsOverride',{width:375,height:900,
  deviceScaleFactor:1,mobile:true});
const nav=await page.evaluate(()=>[...document.querySelectorAll('[role="dialog"] a')].map((item)=>
  item.getAttribute('href')).filter((path)=>['/console/install','/console/docs','/console/settings'].includes(path)));
if(nav.join()!=='/console/install,/console/docs,/console/settings')throw new Error('mobile_nav_order');
await page.screenshot({path:directory+'/install-mobile-navigation.png'});
await page.keyboard.press('Escape');
await page.cdp('Emulation.setDeviceMetricsOverride',{width:1440,height:1000,
  deviceScaleFactor:1,mobile:false});
await page.click("loc=role:button[name='安装到另一个项目']",{label:'准备另一个项目连接'});
await page.evaluate(()=>{Object.defineProperty(navigator.clipboard,'writeText',{configurable:true,
  value:async()=>{throw new DOMException('denied','NotAllowedError');}});});
await page.click("loc=role:button[name='生成并复制给 Agent']",{label:'检查复制失败提示'});
await page.waitForSelector("loc=role:button[name='手动复制']",{state:'visible',timeout:10000});
const before=await page.evaluate(()=>window.__installRequests.filter((entry)=>entry.method==='POST').length);
await page.click("loc=role:button[name='手动复制']",{label:'打开手动复制回退'});
await page.waitForSelector('loc=css:textarea',{state:'visible',timeout:5000});
const manual=await page.evaluate(()=>({focused:document.activeElement.tagName==='TEXTAREA',
  selected:document.activeElement.selectionEnd===document.activeElement.value.length,
  hasTicket:/[a-f0-9]{32}\.[A-Za-z0-9_-]{43}/.test(document.activeElement.value)}));
await page.keyboard.press('Escape');
const after=await page.evaluate(()=>({posts:window.__installRequests.filter((entry)=>
  entry.method==='POST').length,textareas:document.querySelectorAll('textarea').length,
  ticketVisible:/[a-f0-9]{32}\.[A-Za-z0-9_-]{43}/.test(document.querySelector('main').textContent)}));
if(before!==after.posts||after.textareas||!manual.focused||!manual.selected||!manual.hasTicket)
  throw new Error('clipboard_fallback_contract');
await writeFile(directory+'/browser-copy-checks.json',JSON.stringify({nav,manual,after},null,2));
console.log({nav,manual,after});
console.log(await page.snapshot({scope:'full_page'}));

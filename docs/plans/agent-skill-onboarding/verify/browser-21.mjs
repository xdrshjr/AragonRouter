import { readFile, writeFile } from 'node:fs/promises';
const directory='F:/TMP-PROJECTS/aragon-router/docs/plans/agent-skill-onboarding/verify';
const state=JSON.parse(await readFile(directory+'/browser-space.json','utf8'));
const task=await taskSpace(state.id);const page=task.page('p1');
const login=await page.fetch('/api/admin/session',{method:'POST',headers:{'content-type':'application/json'},
  body:JSON.stringify({password:'Install-Browser-Test-Only-2026'})});
if(login.status!==200)throw new Error('test_login_failed');
await page.reload({timeout:30000});
await page.waitForSelector("loc=role:button[name='生成并复制给 Agent']",{state:'visible',timeout:10000});
await page.cdp('Emulation.setDeviceMetricsOverride',{width:1440,height:1000,
  deviceScaleFactor:1,mobile:false});
await page.evaluate(()=>{Object.defineProperty(navigator.clipboard,'writeText',{configurable:true,
  value:async()=>{}});});
await page.click("loc=role:button[name='生成并复制给 Agent']",{label:'验证倒计时不受本地墙钟影响'});
await page.waitForFunction(()=>[...document.querySelectorAll('p')].some((node)=>
  /^剩余 \d+ 秒$/.test(node.textContent)),undefined,{timeout:10000});
const before=await page.evaluate(()=>Number([...document.querySelectorAll('p')].find((node)=>
  /^剩余 \d+ 秒$/.test(node.textContent)).textContent.match(/\d+/)[0]));
await page.evaluate(()=>{window.__realNow=Date.now;const now=Date.now();Date.now=()=>now+86400000;});
await page.waitForFunction((before)=>Number([...document.querySelectorAll('p')].find((node)=>
  /^剩余 \d+ 秒$/.test(node.textContent)).textContent.match(/\d+/)[0])<before,before,{timeout:3000});
const after=await page.evaluate(()=>{
  Date.now=window.__realNow;
  return Number([...document.querySelectorAll('p')].find((node)=>/^剩余 \d+ 秒$/.test(node.textContent))
    .textContent.match(/\d+/)[0]);
});
if(after<590||before-after>5)throw new Error('wall_clock_changed_expiry');
await page.screenshot({path:directory+'/install-zh-1440-final.png'});
const dimensions=await page.evaluate(()=>({width:innerWidth,scroll:document.documentElement.scrollWidth}));
await page.evaluate(async()=>{
  const list=(await(await fetch('/api/me/skill-installs')).json()).data;
  for(const row of list.filter((item)=>['issued','claimed'].includes(item.status)))
    await fetch('/api/me/skill-installs/'+row.id,{method:'DELETE'});
});
await page.click('loc=css:button[aria-label="退出登录"]',{label:'结束测试会话'});
await page.waitForSelector("loc=role:button[name='登录并生成安装指令']",{state:'visible',timeout:10000});
await page.click('loc=css:button[aria-label="切换到英文 (English)"]',{label:'复核英文游客页面'});
await page.screenshot({path:directory+'/install-guest-en-1440.png'});
await writeFile(directory+'/browser-clock-checks.json',JSON.stringify({before,after,dimensions},null,2));
console.log({wallClockShiftDays:1,before,after,dimensions});

import { readFile, writeFile } from 'node:fs/promises';
const directory='F:/TMP-PROJECTS/aragon-router/docs/plans/agent-skill-onboarding/verify';
const state=JSON.parse(await readFile(directory+'/browser-space.json','utf8'));
const task=await taskSpace(state.id);const page=task.page('p1');
await page.waitForFunction(()=>[...document.querySelectorAll('p[aria-live]')].some((node)=>
  node.textContent==='Agent confirmed the connection'),undefined,{timeout:10000});
const confirmed=await page.evaluate(()=>({
  longKeyInDom:/ar-[a-f0-9]{32}/.test(document.documentElement.outerHTML),
  ticketInDom:/[a-f0-9]{32}\.[A-Za-z0-9_-]{43}/.test(document.documentElement.outerHTML),
  pageWidth:innerWidth,scrollWidth:document.documentElement.scrollWidth,
  generationDisabled:[...document.querySelectorAll('button')].find((button)=>
    button.textContent.includes('Generate and copy for agent'))?.disabled,
}));
if(confirmed.longKeyInDom||confirmed.ticketInDom||!confirmed.generationDisabled)
  throw new Error('confirmed_secret_gate_failed');
await page.screenshot({path:directory+'/install-confirmed-1440.png'});
await page.selectOption('loc=css:select >> nth=0','claude');
await page.click('loc=css:button[aria-label="Switch to Chinese (中文)"]',
  {label:'切换安装页为中文'});
await page.waitForFunction(()=>document.documentElement.lang==='zh-CN',undefined,{timeout:5000});
const deletes=await page.evaluate(()=>window.__installRequests.filter((entry)=>entry.method==='DELETE').length);
if(deletes!==0)throw new Error('completed_connection_was_revoked');
await page.cdp('Emulation.setDeviceMetricsOverride',{width:375,height:900,
  screenWidth:375,screenHeight:900,deviceScaleFactor:1,mobile:true});
const mobile=await page.evaluate(()=>({width:innerWidth,scroll:document.documentElement.scrollWidth}));
if(mobile.scroll>mobile.width)throw new Error('mobile_horizontal_overflow');
await page.screenshot({path:directory+'/install-zh-mobile-375.png'});
await writeFile(directory+'/browser-checks.json',JSON.stringify({confirmed,deletes,mobile},null,2));
console.log({confirmed,deletes,mobile});
console.log(await page.snapshot({scope:'full_page'}));

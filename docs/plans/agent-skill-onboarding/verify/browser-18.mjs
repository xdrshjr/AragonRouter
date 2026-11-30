import { readFile } from 'node:fs/promises';
const directory='F:/TMP-PROJECTS/aragon-router/docs/plans/agent-skill-onboarding/verify';
const state=JSON.parse(await readFile(directory+'/browser-space.json','utf8'));
const task=await taskSpace(state.id);const page=task.page('p1');
console.log(await page.evaluate(()=>({dialogs:[...document.querySelectorAll('[role="dialog"][aria-modal="true"]')]
  .map((node)=>node.querySelector('h2')?.textContent),
  status:[...document.querySelectorAll('p[aria-live]')].map((node)=>node.textContent)})));
await page.evaluate(async()=>{
  const list=await(await fetch('/api/me/skill-installs')).json();
  for(const item of list.data.filter((record)=>['issued','claimed'].includes(record.status))) {
    const result=await fetch('/api/me/skill-installs/'+item.id,{method:'DELETE'});
    if(result.status!==200)throw new Error('bodyless_delete_'+result.status);
  }
});
await page.reload({timeout:30000});
await page.waitForSelector("loc=role:button[name='生成并复制给 Agent']",{state:'visible',timeout:10000});
await page.evaluate(()=>{
  window.__installRequests=[];
  Object.defineProperty(navigator.clipboard,'writeText',{configurable:true,
    value:async()=>{throw new DOMException('denied','NotAllowedError');}});
  const original=window.fetch.bind(window);window.fetch=(url,options)=>{
    window.__installRequests.push({path:String(url),method:options?.method??'GET'});
    return original(url,options);};
});
await page.click("loc=role:button[name='生成并复制给 Agent']",{label:'生成供取消测试的票据'});
await page.waitForSelector("loc=role:button[name='手动复制']",{state:'visible',timeout:10000});
await page.click("loc=role:button[name='手动复制']",{label:'检查焦点归还修复'});
await page.waitForFunction(()=>document.activeElement.tagName==='TEXTAREA',undefined,{timeout:5000});
const manual=await page.evaluate(()=>({selected:document.activeElement.selectionEnd===
  document.activeElement.value.length,posts:window.__installRequests.filter((entry)=>entry.method==='POST').length}));
await page.keyboard.press('Escape');
await page.waitForFunction(()=>document.activeElement.textContent==='手动复制',undefined,{timeout:5000});
await page.selectOption('loc=css:select >> nth=0','cursor');
await page.waitForSelector("loc=role:button[name='确认']",{state:'visible',timeout:5000});
console.log({manual,focusRestored:true});
await import('./browser-16.mjs');

import { readFile, writeFile } from 'node:fs/promises';
const directory='F:/TMP-PROJECTS/aragon-router/docs/plans/agent-skill-onboarding/verify';
const state=JSON.parse(await readFile(directory+'/browser-space.json','utf8'));
const task=await taskSpace(state.id);const page=task.page('p1');
const cleanup=await page.evaluate(async()=>{
  const payload=await (await fetch('/api/me/skill-installs')).json();
  for(const item of payload.data.filter((record)=>['issued','claimed'].includes(record.status)))
    await fetch('/api/me/skill-installs/'+item.id,{method:'DELETE'});
  return payload.data.length;
});
await page.reload({timeout:30000});
await page.waitForSelector("loc=role:button[name='生成并复制给 Agent']",{state:'visible',timeout:10000});
await page.evaluate(()=>{
  window.__installRequests=[];
  Object.defineProperty(navigator.clipboard,'writeText',{configurable:true,
    value:async()=>{throw new DOMException('denied','NotAllowedError');}});
  const original=window.fetch.bind(window);
  window.fetch=(url,options)=>{window.__installRequests.push({path:String(url),method:options?.method??'GET'});
    return original(url,options);};
});
await page.click("loc=role:button[name='生成并复制给 Agent']",{label:'检查复制失败与票据复用'});
await page.waitForSelector("loc=role:button[name='手动复制']",{state:'visible',timeout:10000});
await page.click("loc=role:button[name='手动复制']",{label:'检查输入框焦点与全选'});
await page.waitForFunction(()=>document.activeElement.tagName==='TEXTAREA',undefined,{timeout:5000});
const manual=await page.evaluate(()=>({focused:document.activeElement.tagName==='TEXTAREA',
  selected:document.activeElement.selectionEnd===document.activeElement.value.length,
  hasTicket:/[a-f0-9]{32}\.[A-Za-z0-9_-]{43}/.test(document.activeElement.value),
  posts:window.__installRequests.filter((entry)=>entry.method==='POST').length}));
await page.keyboard.press('Escape');
const closed=await page.evaluate(()=>({textareas:document.querySelectorAll('textarea').length,
  focusReturned:document.activeElement.textContent==='手动复制'}));
if(!manual.focused||!manual.selected||!manual.hasTicket||manual.posts!==1||closed.textareas)
  throw new Error('manual_copy_failed');
await writeFile(directory+'/browser-copy-checks.json',JSON.stringify({manual,closed},null,2));
await page.selectOption('loc=css:select >> nth=0','cursor');
await page.waitForSelector("loc=role:dialog[name='取消正在进行的安装？']",
  {state:'visible',timeout:5000});
console.log({manual,closed,cleanup});
console.log(await page.snapshot());

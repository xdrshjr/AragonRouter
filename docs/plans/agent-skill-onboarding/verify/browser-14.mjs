import { readFile, writeFile } from 'node:fs/promises';
const directory='F:/TMP-PROJECTS/aragon-router/docs/plans/agent-skill-onboarding/verify';
const state=JSON.parse(await readFile(directory+'/browser-space.json','utf8'));
const task=await taskSpace(state.id);const page=task.page('p1');
await page.click("loc=role:button[name='手动复制']",{label:'验证修复后的复制焦点'});
await page.waitForFunction(()=>document.activeElement.tagName==='TEXTAREA',undefined,{timeout:5000});
const manual=await page.evaluate(()=>({focused:document.activeElement.tagName==='TEXTAREA',
  selected:document.activeElement.selectionEnd===document.activeElement.value.length,
  hasTicket:/[a-f0-9]{32}\.[A-Za-z0-9_-]{43}/.test(document.activeElement.value),
  posts:window.__installRequests.filter((entry)=>entry.method==='POST').length}));
await page.keyboard.press('Escape');
const closed=await page.evaluate(()=>({textareas:document.querySelectorAll('textarea').length,
  focusReturned:document.activeElement.textContent==='手动复制'}));
if(!manual.focused||!manual.selected||!manual.hasTicket||closed.textareas)
  throw new Error('manual_copy_failed');
await writeFile(directory+'/browser-copy-checks.json',JSON.stringify({manual,closed},null,2));
console.log({manual,closed});
await page.selectOption('loc=css:select >> nth=0','cursor');
await page.waitForSelector("loc=role:dialog[name='取消正在进行的安装？']",
  {state:'visible',timeout:5000});
console.log(await page.snapshot());

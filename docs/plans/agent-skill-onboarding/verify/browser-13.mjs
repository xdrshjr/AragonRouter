import { readFile } from 'node:fs/promises';
const directory='F:/TMP-PROJECTS/aragon-router/docs/plans/agent-skill-onboarding/verify';
const state=JSON.parse(await readFile(directory+'/browser-space.json','utf8'));
const task=await taskSpace(state.id);const page=task.page('p1');
console.log(await page.evaluate(()=>({beforePosts:window.__installRequests.filter((entry)=>
  entry.method==='POST').length,manualOpen:document.querySelectorAll('textarea').length,
  canManual:[...document.querySelectorAll('button')].some((button)=>button.textContent==='手动复制')})));
await page.click("loc=role:button[name='手动复制']",{label:'复核手动复制焦点'});
await page.waitForSelector('loc=css:textarea',{state:'visible',timeout:5000});
console.log(await page.evaluate(()=>({active:document.activeElement.tagName,
  selected:document.activeElement.tagName==='TEXTAREA'?
    document.activeElement.selectionEnd===document.activeElement.value.length:false,
  posts:window.__installRequests.filter((entry)=>entry.method==='POST').length,
  hasTicket:/[a-f0-9]{32}\.[A-Za-z0-9_-]{43}/.test(document.querySelector('textarea').value)})));
await page.keyboard.press('Escape');

import { readFile, writeFile } from 'node:fs/promises';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
const directory='F:/TMP-PROJECTS/aragon-router/docs/plans/agent-skill-onboarding/verify';
const state=JSON.parse(await readFile(directory+'/browser-space.json','utf8'));
const task=await taskSpace(state.id);const page=task.page('p1');
await page.evaluate(()=>{
  Object.defineProperty(navigator.clipboard,'writeText',{configurable:true,
    value:async(value)=>{window.__aragonCopied=value;}});
});
await page.click("loc=role:button[name='生成并复制给 Agent']",{label:'检查时钟偏差与过期状态'});
await page.waitForFunction(()=>[...document.querySelectorAll('p[aria-live]')].some((node)=>
  node.textContent==='等待 Agent 执行'),undefined,{timeout:10000});
const installationId=await page.evaluate(async()=>{
  const data=(await(await fetch('/api/me/skill-installs')).json()).data;
  return data.find((item)=>item.status==='issued').id;
});
const clock=await page.evaluate(()=>{
  window.__realNow=Date.now;const before=Date.now();Date.now=()=>before+86400000;
  return {remaining:document.querySelector('aside .mono')?.textContent};
});
await page.evaluate(()=>{Date.now=window.__realNow;window.__hidden=true;
  Object.defineProperty(document,'hidden',{configurable:true,get:()=>window.__hidden});
  document.dispatchEvent(new Event('visibilitychange'));});
const before=await page.evaluate((id)=>window.__installRequests.filter((entry)=>
  entry.path==='/api/me/skill-installs/'+id).length,installationId);
await new Promise((done)=>setTimeout(done,2600));
const hidden=await page.evaluate((id)=>window.__installRequests.filter((entry)=>
  entry.path==='/api/me/skill-installs/'+id).length,installationId);
if(hidden!==before)throw new Error('hidden_polling_did_not_pause');
await page.evaluate(()=>{window.__hidden=false;document.dispatchEvent(new Event('visibilitychange'));});
await page.waitForFunction(({id,before})=>window.__installRequests.filter((entry)=>
  entry.path==='/api/me/skill-installs/'+id).length>before,{id:installationId,before},{timeout:5000});
const script="const {DatabaseSync}=require('node:sqlite');const db=new DatabaseSync(process.argv[1]);"
  +"db.prepare('UPDATE skill_installations SET created_at=?,expires_at=? WHERE id=?')"
  +".run(Date.now()-600001,Date.now()-1,process.argv[2]);db.close();";
await promisify(execFile)('node.exe',['-e',script,directory+'/browser-test.db',installationId],
  {windowsHide:true,timeout:10000});
await page.waitForFunction(()=>[...document.querySelectorAll('p[aria-live]')].some((node)=>
  node.textContent==='安装已过期'),undefined,{timeout:10000});
const expired=await page.evaluate(()=>({disabled:[...document.querySelectorAll('button')].find((button)=>
  button.textContent==='生成并复制给 Agent').disabled,ticketInDom:document.documentElement.outerHTML
    .includes(window.__aragonCopied.match(/[a-f0-9]{32}\.[A-Za-z0-9_-]{43}/)[0])}));
if(!expired.disabled||expired.ticketInDom)throw new Error('expired_copy_gate');
await page.screenshot({path:directory+'/install-expired.png'});
await page.click('loc=css:button[aria-label="退出登录"]',{label:'验证退出后的票据清理'});
await page.waitForSelector("loc=role:button[name='登录并生成安装指令']",
  {state:'visible',timeout:10000});
const logout=await page.evaluate(()=>({historyVisible:document.querySelector('main').textContent
  .includes('最近的连接'),actualTicketPresent:document.documentElement.outerHTML
    .includes(window.__aragonCopied.match(/[a-f0-9]{32}\.[A-Za-z0-9_-]{43}/)[0])}));
await page.evaluate(()=>{delete window.__aragonCopied;delete document.hidden;});
await writeFile(directory+'/browser-lifecycle-checks.json',JSON.stringify({
  clock,hiddenPollingPaused:true,expired,logout},null,2));
console.log({clock,hiddenPollingPaused:true,expired,logout});

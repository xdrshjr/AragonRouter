import { readFile, mkdtemp, writeFile } from 'node:fs/promises';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
const directory='F:/TMP-PROJECTS/aragon-router/docs/plans/agent-skill-onboarding/verify';
const state=JSON.parse(await readFile(directory+'/browser-space.json','utf8'));
const task=await taskSpace(state.id);const page=task.page('p1');
await page.keyboard.press('Escape');
const login=await page.fetch('/api/admin/session',{method:'POST',
  headers:{'content-type':'application/json'},body:JSON.stringify({
    password:'Install-Browser-Test-Only-2026'})});
if(login.status!==200)throw new Error('test_login_failed_'+login.status);
await page.reload({timeout:30000});
await page.waitForSelector("loc=role:button[name='Generate and copy for agent']",
  {state:'visible',timeout:15000});
await page.evaluate(()=>{
  window.__aragonCopied='';window.__installRequests=[];
  Object.defineProperty(navigator.clipboard,'writeText',{configurable:true,
    value:async(value)=>{window.__aragonCopied=value;}});
  const original=window.fetch.bind(window);
  window.fetch=(url,options)=>{window.__installRequests.push({
    path:String(url),method:options?.method??'GET'});return original(url,options);};
});
await page.click("loc=role:button[name='Copy command']",{label:'复制终端安装指令'});
await page.waitForFunction(()=>window.__aragonCopied.length>0,undefined,{timeout:15000});
const command=await page.evaluate(()=>window.__aragonCopied);
const project=await mkdtemp(directory+'/browser-project-');
const result=await promisify(execFile)('powershell.exe',['-NoProfile','-NonInteractive',
  '-EncodedCommand',Buffer.from(command,'utf16le').toString('base64')],
  {cwd:project,windowsHide:true,timeout:30000});
const installed=JSON.parse(result.stdout.trim());
if(installed.connection!=='confirmed')throw new Error('connection_not_confirmed');
state.project=project;state.installationId=installed.installationId;
await writeFile(directory+'/browser-space.json',JSON.stringify(state));
await page.waitForFunction(()=>document.querySelector('aside')?.innerText
  .includes('Agent confirmed the connection'),undefined,{timeout:10000});
const checks=await page.evaluate(()=>({
  longKeyInDom:/ar-[a-f0-9]{32}/.test(document.documentElement.outerHTML),
  ticketInDom:/[a-f0-9]{32}\.[A-Za-z0-9_-]{43}/.test(document.documentElement.outerHTML),
  pageWidth:innerWidth,scrollWidth:document.documentElement.scrollWidth,
  generationDisabled:[...document.querySelectorAll('button')].find((button)=>
    button.textContent.includes('Generate and copy for agent'))?.disabled,
}));
if(checks.longKeyInDom||checks.ticketInDom||!checks.generationDisabled)throw new Error('ui_secret_gate');
await page.screenshot({path:directory+'/install-confirmed-1440.png'});
console.log({login:login.status,installation:installed.connection,...checks});
console.log(await page.snapshot({scope:'full_page'}));

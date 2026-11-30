import { readFile, writeFile } from 'node:fs/promises';
import { spawn } from 'node:child_process';
const directory='F:/TMP-PROJECTS/aragon-router/docs/plans/agent-skill-onboarding/verify';
const state=JSON.parse(await readFile(directory+'/browser-space.json','utf8'));
const task=await taskSpace(state.id);const page=task.page('p1');
await page.click("loc=role:button[name='确认']",{label:'确认取消后切换目标'});
await page.waitForFunction(()=>document.querySelector('select')?.value==='cursor'
  &&!document.querySelector('[role="dialog"][aria-modal="true"]'),undefined,{timeout:10000});
await page.click("loc=role:button[name='吊销此连接']",{label:'吊销已确认的测试连接'});
await page.waitForSelector("loc=role:dialog[name='吊销此连接？']",{state:'visible',timeout:5000});
await page.click("loc=role:button[name='确认']",{label:'确认独立吊销专属密钥'});
await page.waitForFunction(()=>!document.querySelector('[role="dialog"][aria-modal="true"]'),
  undefined,{timeout:10000});
const record=await page.evaluate(async(id)=>(await(await fetch('/api/me/skill-installs/'+id)).json()).data,
  state.installationId);
if(record.status!=='revoked'||!record.key.revokedAt)throw new Error('revoke_did_not_persist');
const doctor=await new Promise((done,reject)=>{
  const child=spawn(process.execPath,[state.project+'/.agents/skills/aragon-router-api/scripts/aragon.mjs',
    'doctor'],{windowsHide:true,stdio:['ignore','ignore','ignore']});
  child.on('error',reject);child.on('close',done);
});
if(doctor!==3)throw new Error('revoked_connection_still_works');
await page.evaluate(()=>{
  const original=window.fetch.bind(window);window.__recoveryBase=original;
  window.__failList=true;window.__unknownPosts=0;
  window.fetch=async(url,options)=>{
    if(String(url)==='/api/me/skill-installs'&&options?.method==='POST') {
      window.__unknownPosts++;await original(url,options);throw new TypeError('response_lost');
    }
    if(String(url)==='/api/me/skill-installs'&&(!options?.method||options.method==='GET')
      &&window.__failList)throw new TypeError('list_unavailable');
    return original(url,options);
  };
});
await page.click("loc=role:button[name='生成并复制给 Agent']",{label:'模拟创建响应丢失'});
await page.waitForFunction(()=>[...document.querySelectorAll('p[aria-live]')].some((node)=>
  node.textContent==='暂时无法确认'),undefined,{timeout:10000});
await page.evaluate(()=>{window.__failList=false;});
await page.click("loc=role:button[name='重新检查']",{label:'恢复无票据的安装记录'});
await page.waitForSelector("loc=role:button[name='取消安装']",{state:'visible',timeout:10000});
await page.click("loc=role:button[name='取消安装']",{label:'取消无法恢复秘密的安装'});
await page.waitForSelector("loc=role:button[name='确认']",{state:'visible',timeout:5000});
await page.click("loc=role:button[name='确认']",{label:'确认取消遗留票据'});
await page.waitForFunction(()=>[...document.querySelectorAll('button')].some((button)=>
  button.textContent==='生成并复制给 Agent'&&!button.disabled),undefined,{timeout:10000});
const recovery=await page.evaluate(()=>({posts:window.__unknownPosts,
  activeDialog:!!document.querySelector('[role="dialog"][aria-modal="true"]')}));
await page.evaluate(()=>{window.fetch=window.__recoveryBase;});
await writeFile(directory+'/browser-recovery-checks.json',JSON.stringify({
  revoked:record.status,doctorExit:doctor,recovery},null,2));
console.log({revoked:record.status,doctorExit:doctor,recovery});
console.log(await page.snapshot({scope:'full_page'}));

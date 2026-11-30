import { readFile, writeFile } from 'node:fs/promises';
import { spawn } from 'node:child_process';
const directory='F:/TMP-PROJECTS/aragon-router/docs/plans/agent-skill-onboarding/verify';
const state=JSON.parse(await readFile(directory+'/browser-space.json','utf8'));
const task=await taskSpace(state.id);const page=task.page('p1');
const doctor=await new Promise((done,reject)=>{
  const child=spawn('node.exe',[state.project+'/.agents/skills/aragon-router-api/scripts/aragon.mjs',
    'doctor'],{windowsHide:true,stdio:['ignore','pipe','pipe']});
  let stderr='';child.stdout.resume();child.stderr.on('data',(bytes)=>{stderr+=bytes;});
  child.on('error',reject);child.on('close',(code)=>done({code,diagnostic:stderr.trim()}));
});
console.log({doctor});
if(doctor.code!==3)throw new Error('revoked_doctor_exit_'+doctor.code);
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
  revoked:true,doctorExit:doctor.code,recovery},null,2));
console.log({revoked:true,doctorExit:doctor.code,recovery});
console.log(await page.snapshot({scope:'full_page'}));

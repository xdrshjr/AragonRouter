import { readFile } from 'node:fs/promises';
const directory='F:/TMP-PROJECTS/aragon-router/docs/plans/agent-skill-onboarding/verify';
const {id}=JSON.parse(await readFile(directory+'/browser-space.json','utf8'));
const task=await taskSpace(id);const page=task.page('p1');
await page.click("loc=role:button[name='Sign in to generate instructions']",
  {label:'打开安装登录入口'});
console.log(await page.snapshot());

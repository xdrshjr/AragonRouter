import { readFile, writeFile } from 'node:fs/promises';
const directory='F:/TMP-PROJECTS/aragon-router/docs/plans/agent-skill-onboarding/verify';
const {origin}=JSON.parse(await readFile(directory+'/browser-server.json','utf8'));
const task=await taskSpace('Agent Skill 安装配置验收');
const page=task.page('p1');
await writeFile(directory+'/browser-space.json',JSON.stringify({id:task.spaceId,page:page.label}));
await page.cdp('Emulation.setDeviceMetricsOverride',{width:1440,height:1000,
  deviceScaleFactor:1,mobile:false});
await page.goto(origin+'/console/install',{timeout:30000});
await page.waitForSelector('loc=css:h1',{state:'visible',timeout:15000});
console.log({space:task.spaceId,page:page.label,origin});
console.log(await page.snapshot({scope:'full_page'}));
await page.screenshot({path:directory+'/install-guest-1440.png'});

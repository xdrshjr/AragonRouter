import { readFile } from 'node:fs/promises';
const directory='F:/TMP-PROJECTS/aragon-router/docs/plans/agent-skill-onboarding/verify';
const state=JSON.parse(await readFile(directory+'/browser-space.json','utf8'));
const task=await taskSpace(state.id);const page=task.page('p1');
await page.cdp('Emulation.setDeviceMetricsOverride',{width:375,height:900,
  deviceScaleFactor:1,mobile:true});
await page.waitForSelector('loc=css:button[aria-label="打开导航"]',
  {state:'visible',timeout:5000});
await import('./browser-09.mjs');

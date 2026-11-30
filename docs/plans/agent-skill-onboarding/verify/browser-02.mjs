import { readFile } from 'node:fs/promises';
const directory='F:/TMP-PROJECTS/aragon-router/docs/plans/agent-skill-onboarding/verify';
const {id}=JSON.parse(await readFile(directory+'/browser-space.json','utf8'));
const task=await taskSpace(id);const page=task.page('p1');
console.log(await page.snapshot({scope:'full_page'}));
await page.screenshot({path:directory+'/install-guest-1440.png'});

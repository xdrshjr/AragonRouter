import { readFile } from 'node:fs/promises';
const directory='F:/TMP-PROJECTS/aragon-router/docs/plans/agent-skill-onboarding/verify';
const {id}=JSON.parse(await readFile(directory+'/browser-space.json','utf8'));
const task=await taskSpace(id);
await task.finish({keep:[]});
console.log('浏览器验收空间已关闭。');

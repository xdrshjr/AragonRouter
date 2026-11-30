import { readFile } from 'node:fs/promises';
const directory='F:/TMP-PROJECTS/aragon-router/docs/plans/agent-skill-onboarding/verify';
const state=JSON.parse(await readFile(directory+'/browser-space.json','utf8'));
const task=await taskSpace(state.id);const page=task.page('p1');
console.log(await page.evaluate(()=>({width:innerWidth,locale:document.documentElement.lang,
  menu:document.querySelector('button[aria-label="打开导航"]')?.getBoundingClientRect().width,
  state:[...document.querySelectorAll('p[aria-live]')].map((node)=>node.textContent),
  newProject:[...document.querySelectorAll('button')].some((button)=>
    button.textContent==='安装到另一个项目')})));

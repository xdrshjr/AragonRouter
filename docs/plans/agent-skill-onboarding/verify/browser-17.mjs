import { readFile } from 'node:fs/promises';
const directory='F:/TMP-PROJECTS/aragon-router/docs/plans/agent-skill-onboarding/verify';
const state=JSON.parse(await readFile(directory+'/browser-space.json','utf8'));
const task=await taskSpace(state.id);const page=task.page('p1');
console.log(await page.evaluate(()=>({
  target:document.querySelector('select')?.value,
  dialogs:[...document.querySelectorAll('[role="dialog"][aria-modal="true"]')]
    .map((node)=>node.querySelector('h2')?.textContent),
  state:[...document.querySelectorAll('p[aria-live]')].map((node)=>node.textContent),
  unknownPosts:window.__unknownPosts,
  alerts:[...document.querySelectorAll('[role="alert"]')].map((node)=>node.textContent),
})));

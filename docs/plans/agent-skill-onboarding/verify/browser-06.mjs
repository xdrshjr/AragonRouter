import { readFile } from 'node:fs/promises';
const directory='F:/TMP-PROJECTS/aragon-router/docs/plans/agent-skill-onboarding/verify';
const state=JSON.parse(await readFile(directory+'/browser-space.json','utf8'));
const task=await taskSpace(state.id);const page=task.page('p1');
console.log(await page.evaluate(()=>({
  longKeyInDom:/ar-[a-f0-9]{32}/.test(document.documentElement.outerHTML),
  ticketInDom:/[a-f0-9]{32}\.[A-Za-z0-9_-]{43}/.test(document.documentElement.outerHTML),
  generatedButton:[...document.querySelectorAll('button')].filter((button)=>
    button.textContent.includes('Generate and copy')).map((button)=>({disabled:button.disabled,
      text:button.textContent})),
  state:[...document.querySelectorAll('p[aria-live]')].map((node)=>node.textContent),
  locale:document.documentElement.lang,
}))); 

import { readFile } from 'node:fs/promises';
const directory='F:/TMP-PROJECTS/aragon-router/docs/plans/agent-skill-onboarding/verify';
const state=JSON.parse(await readFile(directory+'/browser-space.json','utf8'));
const task=await taskSpace(state.id);const page=task.page('p1');
console.log(await page.evaluate(()=>{
  const html=document.documentElement.outerHTML;
  const pattern=/[a-f0-9]{32}\.[A-Za-z0-9_-]{43}/g;
  const ticket=window.__aragonCopied.match(pattern)?.[0];
  const matches=html.match(pattern)??[];
  const sources=[...document.querySelectorAll('*')].filter((node)=>
    [...node.childNodes].some((child)=>child.nodeType===3&&pattern.test(child.textContent)))
    .map((node)=>({tag:node.tagName,id:node.id,role:node.getAttribute('role')}));
  return {actualTicketPresent:ticket?html.includes(ticket):false,
    matches:matches.map((value)=>({isCaptured:value===ticket,isPlaceholder:value.startsWith('0'.repeat(32))})),
    sources};
}));

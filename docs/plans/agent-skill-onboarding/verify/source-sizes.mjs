import ts from 'typescript';
import { readFileSync,existsSync,writeFileSync } from 'node:fs';
import {execFileSync} from 'node:child_process';
const plan=readFileSync('docs/plans/agent-skill-onboarding/spec.md','utf8');
const paths=[...plan.matchAll(/^\| \d+ \| [^|]+ \| `([^`]+)`/gm)].map((match)=>match[1]);
const failures=[];
for(const path of paths.filter((path)=>/^(src\/|public\/)/.test(path)&&/\.(tsx?|mjs)$/.test(path))) {
  const source=readFileSync(path,'utf8').replace(/\r\n/g,'\n');
  let baseline='';
  try {baseline=execFileSync('git',['show','HEAD:'+path],{encoding:'utf8',stdio:['ignore','pipe','ignore']});}
  catch { /* New files have no baseline. */ }
  if(source.split('\n').length>1001)failures.push({path,kind:'file',lines:source.split('\n').length});
  if(!path.startsWith('src/i18n/'))source.split('\n').forEach((line,index)=>{
    if(line.length>100&&!baseline.split(/\r?\n/).includes(line)) {
      failures.push({path,kind:'line',line:index+1,length:line.length});
    }
  });
  const parsed=ts.createSourceFile(path,source,ts.ScriptTarget.Latest,true,
    path.endsWith('tsx')?ts.ScriptKind.TSX:path.endsWith('mjs')?ts.ScriptKind.JS:ts.ScriptKind.TS);
  function walk(node){
    if(ts.isFunctionDeclaration(node)&&node.body){
      const start=parsed.getLineAndCharacterOfPosition(node.getStart()).line;
      const end=parsed.getLineAndCharacterOfPosition(node.end).line;
      if(end-start+1>60)failures.push({path,kind:'function',name:node.name?.text,lines:end-start+1});
    }
    ts.forEachChild(node,walk);
  }
  if(path.includes('skill-install')||path.includes('/install/')||path.endsWith('install.mjs'))walk(parsed);
}
console.log(failures);
writeFileSync('docs/plans/agent-skill-onboarding/verify/source-sizes.json',JSON.stringify(failures,null,2));
console.log({planned:paths.length,missing:paths.filter((path)=>!existsSync(path))});
process.exitCode=failures.length?1:0;

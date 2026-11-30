import { spawn } from 'node:child_process';
import { createWriteStream, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
const [label,program,...args] = process.argv.slice(2);
if (!/^[a-z0-9-]+$/.test(label ?? '') || !program) throw new Error('Check name required');
const directory = resolve('docs/plans/agent-skill-onboarding/verify');
const output = createWriteStream(resolve(directory,label+'.log'),{encoding:'utf8'});
const started = Date.now();
console.log('Running '+label);
const child = spawn(process.execPath,[program,...args],{windowsHide:true,env:{...process.env,
  NO_COLOR:'1',NEXT_TELEMETRY_DISABLED:'1',...(label.startsWith('build') ? {
    DATABASE_PATH:resolve(directory,'build-test.db'),ENCRYPTION_KEY:'123456789abcdef0'.repeat(4),
    ADMIN_PASSWORD:'Install-Build-Test-Only-2026',SESSION_SECRET:'build-test-session-secret-000000000',
    CREDENTIAL_PATROL:'off',POOL_ALERTS:'off',AIRPORT_PATROL:'off',AIRPORT_SYNC_ENABLED:'off',
    AIRPORT_CORE:'off',MEDIA_JOBS:'off',
  } : {})}});
child.stdout.on('data',(bytes) => output.write(bytes));
child.stderr.on('data',(bytes) => output.write(bytes));
const heartbeat = setInterval(() => console.log(label+' running '+Math.round((Date.now()-started)/1000)+'s'),20000);
child.on('error',(error) => { console.error(error.name); process.exitCode=1; });
child.on('close',(code) => {
  clearInterval(heartbeat);output.end();
  const result={label,exitCode:code,elapsedMs:Date.now()-started};
  writeFileSync(resolve(directory,label+'.json'),JSON.stringify(result,null,2)+'\n');
  console.log(result);process.exitCode=code ?? 1;
});

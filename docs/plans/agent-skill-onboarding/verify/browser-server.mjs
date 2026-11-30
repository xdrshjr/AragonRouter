import { spawn } from 'node:child_process';
import { createServer } from 'node:net';
import { createWriteStream, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
const directory=resolve('docs/plans/agent-skill-onboarding/verify');
const probe=createServer();
await new Promise((done)=>probe.listen(0,'127.0.0.1',done));
const port=probe.address().port;
await new Promise((done)=>probe.close(done));
const stream=createWriteStream(resolve(directory,'browser-server.log'));
const child=spawn(process.execPath,['node_modules/next/dist/bin/next','dev','--hostname',
  '127.0.0.1','--port',String(port)],{windowsHide:true,env:{...process.env,
  ENCRYPTION_KEY:'123456789abcdef0'.repeat(4),ADMIN_PASSWORD:'Install-Browser-Test-Only-2026',
  SESSION_SECRET:'browser-test-session-secret-only-000000000000',
  DATABASE_PATH:resolve(directory,'browser-test.db'),COOKIE_SECURE:'0',MEDIA_JOBS:'off',
  CREDENTIAL_PATROL:'off',POOL_ALERTS:'off',AIRPORT_PATROL:'off',AIRPORT_SYNC_ENABLED:'off',
  AIRPORT_CORE:'off',NEXT_TELEMETRY_DISABLED:'1'}});
child.stdout.on('data',(bytes)=>stream.write(bytes));
child.stderr.on('data',(bytes)=>stream.write(bytes));
writeFileSync(resolve(directory,'browser-server.json'),JSON.stringify({pid:child.pid,
  parentPid:process.pid,origin:'http://127.0.0.1:'+port}));
console.log('Isolated browser server: http://127.0.0.1:'+port+' pid='+child.pid);
const heartbeat=setInterval(()=>console.log('Browser test server active'),20000);
child.on('close',(code)=>{clearInterval(heartbeat);stream.end();process.exitCode=code??1;});

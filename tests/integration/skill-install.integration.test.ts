import { createServer, type Server, type IncomingMessage, type ServerResponse } from 'node:http';
import { spawn, execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { resolve, dirname } from 'node:path';
import { beforeAll, afterAll, describe, expect, it } from 'vitest';
import * as installs from '@/app/api/me/skill-installs/route';
import * as ownInstall from '@/app/api/me/skill-installs/[id]/route';
import * as redeem from '@/app/api/skill/install/redeem/route';
import * as complete from '@/app/api/skill/install/complete/route';
import * as runtime from '@/app/api/docs/runtime/route';
import * as manifest from '@/app/api/docs/manifest/route';
import * as skill from '@/app/api/docs/skill/route';
import * as reference from '@/app/api/docs/reference/route';
import * as capabilities from '@/app/api/v1/capabilities/route';
import * as messages from '@/app/api/v1/messages/route';
import * as chat from '@/app/api/v1/chat/completions/route';
import { prepareTestEnv, createMemberUser, bootstrapAdmin } from '../unit/test-helpers';
import { createSession } from '@/lib/sessions';
import { queryAll } from '@/lib/db';
import { createProvider } from '@/lib/providers';
import { upsertModel } from '@/lib/model-catalog';
import { buildConnectedInstallCommand } from '@/shared/skill-install/commands';
import type { AgentTarget } from '@/shared/api-docs/types';
import type { IssuedInstallation, InstallSummary } from '@/shared/skill-install/types';

const exec = promisify(execFile);
const installer = resolve('public/api-docs/install.mjs');
const roots = {codex:'.agents',claude:'.claude',cursor:'.cursor',generic:'.aragon'};
let gateway: Server;
let upstream: Server;
let origin: string;
let directory: string;
let cookie: string;
let ownerId: string;
let accountToken: string;
let lastVersion: string | undefined;
type Handler = (request: Request) => Response | Promise<Response>;

async function serve(request: IncomingMessage,response: ServerResponse) {
  const url = new URL(request.url!,origin);
  if (url.pathname === '/api-docs/install.mjs') {
    response.writeHead(200,{'content-type':'text/javascript'});
    response.end(await readFile(installer)); return;
  }
  const routes: Record<string,Handler> = {
    'GET /api/docs/runtime':runtime.GET,'GET /api/docs/manifest':manifest.GET,
    'GET /api/docs/skill':skill.GET,'GET /api/docs/reference':reference.GET,
    'GET /api/me/skill-installs':installs.GET,'POST /api/me/skill-installs':installs.POST,
    'POST /api/skill/install/redeem':redeem.POST,'POST /api/skill/install/complete':complete.POST,
    'GET /api/v1/capabilities':capabilities.GET,'POST /api/v1/messages':messages.POST,
    'POST /api/v1/chat/completions':chat.POST,
  };
  const chunks: Buffer[] = [];
  for await (const chunk of request) chunks.push(chunk);
  const incoming = new Request(url,{method:request.method,
    headers:request.headers as HeadersInit,...(chunks.length ? {body:Buffer.concat(chunks)} : {})});
  let result: Response;
  const id = url.pathname.match(/^\/api\/me\/skill-installs\/([a-f0-9]{32})$/)?.[1];
  if (id && ['GET','DELETE'].includes(request.method!)) {
    result = await ownInstall[request.method as 'GET'|'DELETE'](incoming,
      {params:Promise.resolve({id})});
  } else {
    const handler = routes[request.method+' '+url.pathname];
    if (!handler) {response.writeHead(404).end();return;}
    result = await handler(incoming);
  }
  response.writeHead(result.status,Object.fromEntries(result.headers));
  response.end(Buffer.from(await result.arrayBuffer()));
}

async function listen(server: Server) {
  await new Promise<void>((done) => server.listen(0,'127.0.0.1',done));
  return `http://127.0.0.1:${(server.address() as {port:number}).port}`;
}

beforeAll(async () => {
  prepareTestEnv();
  await mkdir('docs/plans/agent-skill-onboarding/verify',{recursive:true});
  directory = await mkdtemp(resolve('docs/plans/agent-skill-onboarding/verify/end-to-end-'));
  ownerId = createMemberUser('install-member').id;
  const session = createSession(ownerId);
  accountToken = session.token; cookie = 'aragon_session='+session.token;
  upstream = createServer(async (request,response) => {
    for await (const _chunk of request) { /* Consume the actual relay request. */ }
    lastVersion = request.headers['anthropic-version'] as string | undefined;
    response.setHeader('content-type','application/json');
    response.end(JSON.stringify(request.url?.includes('messages')
      ? {id:'msg_test',type:'message',role:'assistant',content:[{type:'text',text:'connected'}],
        model:'install-model',stop_reason:'end_turn',usage:{input_tokens:1,output_tokens:1}}
      : {id:'chat_test',choices:[{message:{role:'assistant',content:'connected'}}],
        usage:{prompt_tokens:1,completion_tokens:1}}));
  });
  const upstreamUrl = await listen(upstream);
  for (const protocol of ['anthropic','openai']) createProvider({name:protocol,protocol,
    baseUrl:upstreamUrl,apiKey:'local-test-provider-credential'});
  upsertModel({modelId:'install-model'});
  gateway = createServer((request,response) => { void serve(request,response).catch(() => {
    response.writeHead(500).end();
  }); });
  origin = await listen(gateway);
});
afterAll(async () => {
  await Promise.all([gateway,upstream].map((server) =>
    new Promise<void>((done) => server.close(() => done()))));
  await rm(directory,{recursive:true,force:true});
});

async function issue(target: AgentTarget = 'codex', headers: HeadersInit = {cookie}) {
  const response = await fetch(origin+'/api/me/skill-installs',{method:'POST',
    headers:{...headers,'content-type':'application/json'},
    body:JSON.stringify({target,locale:'en',baseUrl:origin})});
  expect(response.status,await response.clone().text()).toBe(201);
  return (await response.json() as {data:IssuedInstallation}).data;
}

function run(args: string[], input = '', cwd = directory) {
  return new Promise<{code:number|null;out:string;err:string}>((done,reject) => {
    const env = {...process.env}; delete env.ARAGON_API_KEY; delete env.ARAGON_BASE_URL;
    const child = spawn(process.execPath,args,{cwd,env,windowsHide:true});
    let out='';let err='';
    child.stdout.on('data',(chunk) => {out+=chunk;});
    child.stderr.on('data',(chunk) => {err+=chunk;});
    child.on('error',reject); child.on('close',(code) => done({code,out,err}));
    child.stdin.end(input);
  });
}

describe('real session, installer, key and local runtime', () => {
  it.each(Object.keys(roots) as AgentTarget[])('connects %s with no environment setup', async (target) => {
    const issued = await issue(target);
    const project = resolve(directory,target); await mkdir(project);
    const result = await run([installer,'--base-url',origin,'--target',target,'--lang','en',
      '--project-dir',project,'--ticket-stdin','--upgrade'],issued.ticket+'\n');
    expect(result.code,result.err).toBe(0);
    expect(JSON.parse(result.out).connection).toBe('confirmed');
    const script = resolve(project,roots[target],'skills/aragon-router-api/scripts/aragon.mjs');
    expect((await run([script,'doctor'])).out).toContain('connected');
    const body = resolve(project,'request.json');
    await writeFile(body,JSON.stringify({model:'install-model',max_tokens:32,
      messages:[{role:'user',content:'hello'}]}));
    const called = await run([script,'request','--method','POST','--path','/api/v1/messages',
      '--json-file',body]);
    expect(called.code,called.err).toBe(0);
    expect(called.out).toContain('connected');
    expect(lastVersion).toBe('2023-06-01');
    const row = queryAll<{owner_user_id:string;credential_enc:string|null}>(
      'SELECT owner_user_id,credential_enc FROM skill_installations WHERE id=?',
      [issued.installation.id])[0];
    expect(row).toEqual({owner_user_id:ownerId,credential_enc:null});
  },30000);

  it.each(['powershell','posix'] as const)('runs the copied %s command with stdin tickets',
    async (shell) => {
      const issued = await issue('codex');
      const project = resolve(directory,shell); await mkdir(project);
      const command = buildConnectedInstallCommand({target:'codex',shell,locale:'en',
        origin,ticket:issued.ticket});
      const script = resolve(project,shell === 'powershell' ? 'install.ps1':'install.sh');
      await writeFile(script,(shell === 'powershell' ? '\ufeff':'')+command);
      const executable = shell === 'powershell' ? 'powershell.exe' : process.platform === 'win32'
        ? resolve(dirname((await exec('where.exe',['git'])).stdout.trim().split(/\r?\n/)[0]!),
          '../bin/bash.exe') : '/bin/sh';
      const args = shell === 'powershell'
        ? ['-NoProfile','-ExecutionPolicy','Bypass','-File',script] : [script.replaceAll('\\','/')];
      const result = await exec(executable,args,{cwd:project,windowsHide:true,timeout:30000});
      expect(JSON.parse(result.stdout).connection).toBe('confirmed');
    },30000);
});

describe('HTTP boundaries', () => {
  it('serializes concurrent redemption and never revives a cancelled connection', async () => {
    const issued=await issue();
    const before=queryAll('SELECT id FROM api_keys').length;
    const responses=await Promise.all(Array.from({length:4},()=>fetch(
      origin+'/api/skill/install/redeem',{method:'POST',headers:{
        'x-aragon-install-ticket':issued.ticket,'content-type':'application/json'},
        body:JSON.stringify({target:'codex',locale:'en',baseUrl:origin})})));
    const connections=await Promise.all(responses.map(async(response)=>{
      expect(response.status).toBe(200);
      return (await response.json()).data;
    }));
    expect(connections.every((value)=>value.apiKey===connections[0].apiKey)).toBe(true);
    expect(queryAll('SELECT id FROM api_keys').length-before).toBe(1);
    const [confirmed,cancelled]=await Promise.all([
      fetch(origin+'/api/skill/install/complete',{method:'POST',headers:{
        authorization:'Bearer '+connections[0].apiKey,'content-type':'application/json'},
        body:JSON.stringify({installationId:issued.installation.id})}),
      fetch(origin+'/api/me/skill-installs/'+issued.installation.id,{method:'DELETE',headers:{cookie}}),
    ]);
    expect([200,401,410]).toContain(confirmed.status);expect(cancelled.status).toBe(200);
    const row=await fetch(origin+'/api/me/skill-installs/'+issued.installation.id,{headers:{cookie}});
    expect((await row.json()).data.status).toBe('revoked');
  });
  it('decorates unauthorized, malformed, oversized and invalid-origin responses', async () => {
    const inputs: {headers: Record<string,string>; body: string; status: number}[] = [
      {headers:{},body:'{}',status:401},
      {headers:{cookie,'content-type':'application/json'},body:'{bad',status:400},
      {headers:{cookie,'content-type':'application/json'},body:' '.repeat(4097),status:413},
      {headers:{cookie,'content-type':'application/json'},
        body:JSON.stringify({target:'codex',locale:'en',baseUrl:'http://remote.example'}),status:400},
    ];
    for (const input of inputs) {
      const response = await fetch(origin+'/api/me/skill-installs',{method:'POST',
        headers:input.headers,body:input.body});
      expect(response.status).toBe(input.status);
      expect(response.headers.get('cache-control')).toBe('no-store');
      expect(response.headers.get('x-content-type-options')).toBe('nosniff');
    }
  });
  it('refuses session credentials and x-api-key at the CLI confirmation boundary', async () => {
    const credentials: Record<string,string>[] = [{cookie},{authorization:'Bearer '+accountToken},
      {authorization:'Bearer ar-'+'0'.repeat(32),'x-api-key':'ar-'+'0'.repeat(32)}];
    for (const headers of credentials) {
      const response = await fetch(origin+'/api/skill/install/complete',{method:'POST',
        headers:{...headers,'content-type':'application/json'},
        body:JSON.stringify({installationId:'0'.repeat(32)})});
      expect(response.status).toBe(401);
      expect((await response.json() as {error:{code:string}}).error.code)
        .toBe('authentication_error');
    }
  });
  it('keeps administrator history personal and foreign ids indistinguishable from missing', async () => {
    const admin = bootstrapAdmin();
    const adminCookie = 'aragon_session='+createSession(admin.id).token;
    const response = await fetch(origin+'/api/me/skill-installs',{headers:{cookie:adminCookie}});
    expect((await response.json() as {data:InstallSummary[]}).data).toEqual([]);
    const other = await issue('generic',{cookie:adminCookie});
    const foreign = await fetch(origin+'/api/me/skill-installs/'+other.installation.id,{headers:{cookie}});
    const missing = await fetch(origin+'/api/me/skill-installs/'+'0'.repeat(32),{headers:{cookie}});
    expect(foreign.status).toBe(404); expect(await foreign.text()).toBe(await missing.text());
  });
});

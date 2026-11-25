import { createServer, type Server } from 'node:http';
import { createHash } from 'node:crypto';
import { mkdtemp, mkdir, readFile, rm, stat, writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { execFile, spawn } from 'node:child_process';
import { pathToFileURL } from 'node:url';
import { promisify } from 'node:util';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { buildDocManifest } from '@/lib/api-docs/artifacts';
import { renderSkillMarkdown } from '@/shared/api-docs/skill';
import { renderReferenceMarkdown } from '@/shared/api-docs/markdown';
import { renderSkillRuntimeSource } from '@/shared/api-docs/runtime-source';

/**
 * These cases spawn `public/api-docs/install.mjs` with a real `node` child, and every child
 * downloads the runtime, the skill and the reference from the loopback server. The default
 * 15 s budget is machine-speed dependent once the whole 360-file suite runs in parallel; the
 * assertions below are unchanged, only the budget is honest about the work.
 */
vi.setConfig({ testTimeout: 60_000 });

const exec = promisify(execFile);
const installerPath = resolve('public/api-docs/install.mjs');
let server: Server;
let project: string;
let origin: string;
let redeemed: number;
let confirmed: number;
let confirmMode: number;
let manifestMode: number;
const ticket = 'a'.repeat(32) + '.' + 'b'.repeat(43);
const apiKey = 'ar-' + 'c'.repeat(32);
beforeEach(async () => {
  redeemed = 0; confirmed = 0; confirmMode = 200; manifestMode = 200;
  await mkdir('docs/plans/agent-skill-onboarding/verify', { recursive: true });
  project = await mkdtemp(resolve('docs/plans/agent-skill-onboarding/verify/connected-'));
  server = createServer((request, response) => {
    const path = new URL(request.url!, 'http://localhost').pathname;
    if (path === '/api/docs/manifest') {
      response.writeHead(manifestMode, { 'content-type': 'application/json' });
      response.end(JSON.stringify(buildDocManifest('en')));
    } else if (path === '/api/docs/runtime') {
      response.setHeader('content-type', 'text/javascript'); response.end(renderSkillRuntimeSource());
    } else if (path === '/api/docs/skill' || path === '/api/docs/reference') {
      response.setHeader('content-type', 'text/markdown');
      response.end(path.endsWith('skill') ? renderSkillMarkdown('en') : renderReferenceMarkdown('en'));
    } else if (path.endsWith('/redeem')) {
      redeemed++;
      const id=String(request.headers['x-aragon-install-ticket']).slice(0,32);
      const connectionKey=id===ticket.slice(0,32)?apiKey:'ar-'+id;
      response.setHeader('content-type', 'application/json');
      response.end(JSON.stringify({ data: { installationId: id, target: 'codex',
        locale: 'en', baseUrl: origin, apiKey:connectionKey, keyId: 'd'.repeat(32),
        keyPrefix:connectionKey.slice(0,10),
        expiresAt: new Date(Date.now()+600000).toISOString() } }));
    } else if (path.endsWith('/complete')) {
      confirmed++;
      response.writeHead(confirmMode, { 'content-type': 'application/json' });
      response.end(JSON.stringify({ data: { status: 'completed',
        confirmedAt: '2026-01-01T00:00:00.000Z' } }));
    } else {
      response.setHeader('content-type','application/json'); response.end('{"data":[]}');
    }
  });
  await new Promise<void>((done) => server.listen(0,'127.0.0.1',done));
  origin = `http://127.0.0.1:${(server.address() as { port: number }).port}`;
});
afterEach(async () => {
  await new Promise<void>((done) => server.close(() => done()));
  await rm(project, { recursive: true, force: true });
});
async function install(extra: Record<string, unknown> = {}) {
  const module = await import(/* @vite-ignore */ installerPath);
  return module.installSkill({ baseUrl: origin, target:'codex', lang:'en', projectDir:project,
    ticketStdin:true, ticket, upgrade:true, ...extra });
}
it('configures credentials, protects files and repeats without downloading or rewriting', async () => {
  const result = await install();
  expect(result.connection).toBe('confirmed');
  expect(redeemed).toBe(1);
  const path = resolve(project,'.agents/skills/aragon-router-api');
  const before = await stat(resolve(path,'connection.json'));
  const credentials = JSON.parse(await readFile(resolve(path,'.local/credentials.json'),'utf8'));
  expect(credentials.apiKey).toBe(apiKey);
  expect(credentials.confirmedAt).toBeTruthy();
  expect(JSON.stringify(result)).not.toContain(apiKey);
  manifestMode = 503;
  expect((await install()).status).toBe('unchanged');
  expect(redeemed).toBe(1); expect(confirmed).toBe(1);
  expect((await stat(resolve(path,'connection.json'))).mtimeMs).toBe(before.mtimeMs);
});
it('dry-run neither redeems nor creates any project files', async () => {
  expect((await install({dryRun:true})).status).toBe('dry-run');
  expect(redeemed).toBe(0);
});
it('keeps the new public runtime package usable without a ticket', async () => {
  const options = {ticketStdin:false,ticket:undefined,upgrade:false};
  expect((await install(options)).connection).toBe('not-configured');
  expect((await install(options)).status).toBe('unchanged');
  expect(redeemed).toBe(0);
});
it('retains pending configuration and resumes confirmation with the same key', async () => {
  confirmMode = 503;
  await expect(install()).rejects.toMatchObject({exitCode:5});
  expect(redeemed).toBe(1);
  confirmMode = 200; manifestMode = 503;
  expect((await install()).connection).toBe('confirmed');
  expect(redeemed).toBe(1);
});
it('rejects modified public content and a different installation before redemption', async () => {
  await install();
  await expect(install({ticket:'e'.repeat(32)+'.'+'f'.repeat(43)})).rejects.toThrow(/conflict/i);
  await writeFile(resolve(project,'.agents/skills/aragon-router-api/SKILL.md'),'custom');
  await expect(install()).rejects.toThrow(/conflict/i);
  expect(redeemed).toBe(1);
});
it('preserves a complete private backup until confirmation and restores a rejected replacement',
  async () => {
    await install();
    const path=resolve(project,'.agents/skills/aragon-router-api/.local/credentials.json');
    const previous=await readFile(path,'utf8');
    const replacement={ticket:'e'.repeat(32)+'.'+'f'.repeat(43),replaceCredentials:true};
    confirmMode=503;
    await expect(install(replacement)).rejects.toMatchObject({exitCode:5});
    const backup=resolve(project,'.agents/.aragon-router-api-install/backup-'+
      'e'.repeat(32)+'/.local/credentials.json');
    expect(await readFile(backup,'utf8')).toBe(previous);
    confirmMode=401;
    await expect(install(replacement)).rejects.toMatchObject({exitCode:3});
    expect(await readFile(path,'utf8')).toBe(previous);
    manifestMode=503;
    expect((await install()).connection).toBe('confirmed');
    expect(redeemed).toBe(2);
  },30000);
it('git add cannot stage credentials or recovery material', async () => {
  await exec('git',['init',project],{windowsHide:true});
  const nested=resolve(project,'project[项目]');await mkdir(nested);
  await install({projectDir:nested});
  await exec('git',['-C',project,'add','.'],{windowsHide:true});
  const {stdout} = await exec('git',['-C',project,'ls-files'],{windowsHide:true});
  expect(stdout).not.toContain('credentials.json');
  expect(stdout).not.toContain('journal.json');
  expect(stdout).toContain('SKILL.md');
  expect((await install({projectDir:nested})).status).toBe('unchanged');
  await exec('git',['-C',project,'--literal-pathspecs','add','-f','--',
    'project[项目]/.agents/skills/aragon-router-api/.local/credentials.json'],{windowsHide:true});
  await expect(install({projectDir:nested})).rejects.toMatchObject({exitCode:4});
},30000);

async function seedLegacy() {
  const path=resolve(project,'.agents/skills/aragon-router-api');
  await mkdir(resolve(path,'references'),{recursive:true});
  const skill='---\nname: aragon-router-api\ndescription: API access\n'
    +'metadata:\n  version: "1.0.0"\n---\n';
  const reference='# API reference\n\ndocsVersion: 1.0.0\n';
  await writeFile(resolve(path,'SKILL.md'),skill);
  await writeFile(resolve(path,'references/api-reference.md'),reference);
  const digest=(value:string)=>createHash('sha256').update(value).digest('hex');
  await writeFile(resolve(path,'connection.json'),JSON.stringify({schemaVersion:1,
    baseUrl:origin,locale:'en',docsVersion:'1.0.0',
    artifactSha256:{skill:digest(skill),reference:digest(reference)}}));
}

const CRASH_HOOK=String.raw`
import fs from 'node:fs/promises';
import {syncBuiltinESMExports} from 'node:module';
const stop=process.env.ARAGON_TEST_STOP;
const originalOpen=fs.open;
fs.open=async function(path,...args) {
  const handle=await originalOpen(path,...args);
  const originalWrite=handle.writeFile.bind(handle);
  handle.writeFile=async function(bytes,...rest) {
    const name=String(path).replaceAll('\\','/');
    if (stop==='partial-credential' && name.endsWith('/.local/credentials.json')) {
      await originalWrite(bytes.subarray(0,12)); process.exit(88);
    }
    let phase;
    if (name.endsWith('/journal.json.tmp')) phase=JSON.parse(bytes.toString()).phase;
    if (stop==='journal-'+phase+'-before') process.exit(88);
    const result=await originalWrite(bytes,...rest);
    if (stop==='journal-'+phase+'-after') process.exit(88);
    if (stop==='complete-stage' && name.includes('/stage-') && name.endsWith('/SKILL.md')) {
      process.exit(88);
    }
    return result;
  };
  return handle;
};
const originalRename=fs.rename;
let transientFailures=0;
fs.rename=async function(from,to) {
  const source=String(from).replaceAll('\\','/');
  const dest=String(to).replaceAll('\\','/');
  if(stop==='transient-rename' && source.includes('/stage-')
    &&dest.endsWith('/aragon-router-api')&&transientFailures++<2) {
    const error=new Error('temporary file lock');error.code='EPERM';throw error;
  }
  const point=dest.includes('/backup-') ? 'backup'
    : source.includes('/stage-') && dest.endsWith('/aragon-router-api') ? 'promote'
    : source.includes('/.credentials-') ? 'confirmation' : '';
  if (stop===point+'-before') process.exit(88);
  const result=await originalRename(from,to);
  if (stop===point+'-after') process.exit(88);
  return result;
};
const originalUnlink=fs.unlink;
fs.unlink=async function(path) {
  const result=await originalUnlink(path);
  if (stop==='cleanup-after' && String(path).includes('backup-')
    && String(path).endsWith('SKILL.md')) process.exit(88);
  return result;
};
syncBuiltinESMExports();
`;

function crashInstall(hook: string,point: string,connected = true) {
  return new Promise<number|null>((done,reject) => {
    const child=spawn(process.execPath,['--import',pathToFileURL(hook).href,installerPath,
      '--base-url',origin,'--target','codex','--lang','en','--project-dir',project,
      ...(connected?['--ticket-stdin']:[]),'--upgrade'],
      {windowsHide:true,env:{...process.env,ARAGON_TEST_STOP:point},
      stdio:['pipe','ignore','pipe']});
    child.stderr.resume(); child.on('error',reject);child.on('close',done);
    child.stdin.end(connected?ticket+'\n':'');
  });
}

it('resumes a docs-only staging interruption without requiring a ticket',async()=>{
  await seedLegacy();
  const hook=resolve(project,'crash-hook.mjs');await writeFile(hook,CRASH_HOOK);
  expect(await crashInstall(hook,'journal-staging-after',false)).toBe(88);
  expect((await install({ticketStdin:false,ticket:undefined})).connection).toBe('not-configured');
  expect(redeemed).toBe(0);
},30000);
it('retries a temporary Windows directory rename lock without creating another key',async()=>{
  await seedLegacy();
  const hook=resolve(project,'crash-hook.mjs');await writeFile(hook,CRASH_HOOK);
  expect(await crashInstall(hook,'transient-rename')).toBe(0);
  expect(redeemed).toBe(1);
},30000);

it('refuses to alter a pending connected recovery from docs-only mode',async()=>{
  confirmMode=503;
  await expect(install()).rejects.toMatchObject({exitCode:5});
  const path=resolve(project,'.agents/skills/aragon-router-api/.local/credentials.json');
  const before=await readFile(path);const calls=confirmed;
  await expect(install({ticketStdin:false,ticket:undefined})).rejects.toMatchObject({exitCode:2});
  expect((await readFile(path)).equals(before)).toBe(true);
  expect(confirmed).toBe(calls);
},30000);

it.each(['journal-staging-before','journal-staging-after','partial-credential','complete-stage',
  'journal-prepared-before','journal-prepared-after','backup-before','backup-after',
  'journal-backed-up-before','journal-backed-up-after','journal-promoted-before',
  'journal-promoted-after','journal-confirmed-before','journal-confirmed-after',
  'promote-before','promote-after','confirmation-before','confirmation-after','cleanup-after'])
  ('recovers a real process termination at %s without replacing the key',async (point) => {
    await seedLegacy();
    const hook=resolve(project,'crash-hook.mjs');await writeFile(hook,CRASH_HOOK);
    expect(await crashInstall(hook,point)).toBe(88);
    const before=redeemed;
    if (!['journal-staging-before','journal-staging-after','partial-credential'].includes(point)) {
      manifestMode=503;
    }
    expect((await install()).connection).toBe('confirmed');
    const saved=JSON.parse(await readFile(resolve(project,
      '.agents/skills/aragon-router-api/.local/credentials.json'),'utf8'));
    expect(saved.apiKey).toBe(apiKey);
    if (before && point!=='partial-credential') expect(redeemed).toBe(before);
  },30000);

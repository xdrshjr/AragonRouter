import { mkdtemp, mkdir, writeFile, readFile, rm } from 'node:fs/promises';
import { pathToFileURL } from 'node:url';
import { resolve } from 'node:path';
import { spawn } from 'node:child_process';
import { createServer, type Server } from 'node:http';
import { beforeEach, afterEach, expect, it } from 'vitest';
import { renderSkillRuntimeSource } from '@/shared/api-docs/runtime-source';

let project: string;
let server: Server;
let origin: string;
let mode: string;
const key = 'ar-' + '1'.repeat(32);
beforeEach(async () => {
  await mkdir('docs/plans/agent-skill-onboarding/verify', { recursive: true });
  project = await mkdtemp(resolve('docs/plans/agent-skill-onboarding/verify/runtime-'));
  mode = 'json';
  server = createServer((request, response) => {
    if (request.headers.authorization !== `Bearer ${key}`) { response.writeHead(401).end(); return; }
    if (request.url === '/api/v1/capabilities') {
      response.setHeader('content-type', 'application/json');
      response.end(JSON.stringify({ data: [] }));
    } else if (mode === 'sse-error') {
      response.setHeader('content-type', 'text/event-stream');
      response.end('data: {"error":{"message":"failed"}}\r\rdata: [DONE]\r\r');
    } else if (mode === 'sse-incomplete') {
      response.setHeader('content-type', 'text/event-stream');
      response.end('data: {"choices":[]}\n\n');
    } else if (mode === 'sse-ok') {
      response.setHeader('content-type', 'text/event-stream');
      response.end('data: {"choices":[]}\r\n\r\ndata: [DONE]\r\n\r\n');
    } else if (mode === 'html') {
      response.setHeader('content-type','text/html'); response.end('<html>login</html>');
    } else if (mode === 'broken-json') {
      response.setHeader('content-type','application/json'); response.end('{broken');
    } else if (mode === 'invalid-utf8') {
      response.setHeader('content-type','application/json'); response.end(Buffer.from([0xff]));
    } else if (mode === '304') response.writeHead(304).end();
    else { response.setHeader('content-type', 'application/json'); response.end('{"ok":true}'); }
  });
  await new Promise<void>((done) => server.listen(0, '127.0.0.1', done));
  origin = `http://127.0.0.1:${(server.address() as { port: number }).port}`;
  await mkdir(resolve(project, 'scripts'));
  await mkdir(resolve(project, '.local'));
  await writeFile(resolve(project, 'scripts/aragon.mjs'), renderSkillRuntimeSource());
  await writeFile(resolve(project, 'connection.json'), JSON.stringify({ schemaVersion: 2,
    baseUrl: origin, locale: 'en', docsVersion: '1.2.0', target: 'codex',
    credentialsFile: '.local/credentials.json', artifactSha256: {
      skill: '0'.repeat(64), reference: '0'.repeat(64), runtime: '0'.repeat(64),
      gitignore: '0'.repeat(64) } }));
  await writeFile(resolve(project, '.local/credentials.json'), JSON.stringify({ schemaVersion: 1,
    installationId: 'a'.repeat(32), baseUrl: origin, apiKey: key, keyId: 'b'.repeat(32),
    keyPrefix: key.slice(0, 10), target: 'codex', confirmedAt: new Date().toISOString() }));
});
afterEach(async () => {
  await new Promise<void>((done) => server.close(() => done()));
  await rm(project, { recursive: true, force: true });
});
function run(args: string[], loader?: string) {
  return new Promise<{ code: number | null; out: string; err: string }>((done) => {
    const child = spawn(process.execPath, [...(loader ? ['--import',pathToFileURL(loader).href] : []),
      resolve(project, 'scripts/aragon.mjs'), ...args],
      { cwd: resolve('.'), env: { ...process.env, ARAGON_BASE_URL: 'http://127.0.0.1:1',
        ARAGON_API_KEY: 'wrong' }, windowsHide: true });
    let out = ''; let err = '';
    child.stdout.on('data', (chunk) => { out += chunk; });
    child.stderr.on('data', (chunk) => { err += chunk; });
    child.on('close', (code) => done({ code, out, err }));
  });
}
async function streamHook(event: string, split: number | null) {
  const hook = resolve(project, 'stream-response.mjs');
  await writeFile(resolve(project, 'stream.bin'), event + '\n\ndata: [DONE]\n\n');
  await writeFile(hook, `import {readFile} from 'node:fs/promises';
    const bytes = await readFile(new URL('./stream.bin', import.meta.url));
    const width = ${split ?? 'bytes.length'};
    globalThis.fetch = async () => new Response(new ReadableStream({start(controller) {
      for (let offset = 0; offset < bytes.length; offset += width) {
        controller.enqueue(bytes.subarray(offset, offset + width));
      }
      controller.close();
    }}), {headers: {'content-type': 'text/event-stream'}});`);
  return hook;
}
it('reads the local pair independently of cwd and environment without exposing its key', async () => {
  const result = await run(['doctor']);
  expect(result.code).toBe(0);
  expect(result.out).toContain('connected');
  expect(result.out + result.err).not.toContain(key);
});
it('fails closed for corrupt credentials instead of falling back to environment', async () => {
  await writeFile(resolve(project, '.local/credentials.json'), '{broken');
  expect((await run(['doctor'])).code).not.toBe(0);
});
it('rejects URLs, unlisted paths, query strings and body on GET', async () => {
  for (const path of ['https://evil.example', '/api/admin/keys',
    '/api/v1/models?apiKey=x', '/api/v1/../admin/keys']) {
    expect((await run(['request', '--method', 'GET', '--path', path])).code).not.toBe(0);
  }
});
it('detects HTTP-200 SSE failures and missing termination while accepting valid CRLF', async () => {
  const payload = resolve(project, 'body.json');
  await writeFile(payload, '{"stream":true}');
  const args = ['request', '--method', 'POST', '--path', '/api/v1/chat/completions',
    '--json-file', payload];
  mode = 'sse-error'; expect((await run(args)).code).not.toBe(0);
  mode = 'sse-incomplete'; expect((await run(args)).code).not.toBe(0);
  mode = 'sse-ok'; expect((await run(args)).code).toBe(0);
});
it.each([null, 32768])('rejects a complete oversized SSE event split at %s bytes', async (split) => {
  const event = 'data: ' + JSON.stringify({choices: [{delta: {content: 'x'.repeat(200000)}}]});
  const hook = await streamHook(event, split);
  const result = await run(['request', '--method', 'POST',
    '--path', '/api/v1/chat/completions'], hook);
  expect(result.code).not.toBe(0);
  expect(result.err).toContain('stream_event_too_large');
});
it.each([65536, 65537])('enforces the SSE event limit in UTF-8 bytes at %s', async (size) => {
  const empty = 'data: ' + JSON.stringify({choices: [{delta: {content: ''}}]});
  const remaining = size - Buffer.byteLength(empty);
  const content = '\u754c'.repeat(Math.floor(remaining / 3)) + 'x'.repeat(remaining % 3);
  const event = 'data: ' + JSON.stringify({choices: [{delta: {content}}]});
  expect(Buffer.byteLength(event)).toBe(size);
  const hook = await streamHook(event, 32768);
  const result = await run(['request', '--method', 'POST',
    '--path', '/api/v1/chat/completions'], hook);
  expect(result.code).toBe(size === 65536 ? 0 : 2);
  if (size > 65536) expect(result.err).toContain('stream_event_too_large');
});
it('accepts asset 304 and checks output conflicts before sending a request', async () => {
  mode = '304';
  const args = ['request', '--method', 'GET', '--path', '/api/v1/media/assets/' + 'c'.repeat(32)];
  expect((await run(args)).code).toBe(0);
  const output = resolve(project, 'existing');
  await writeFile(output, 'preserve');
  expect((await run([...args, '--output', output])).code).not.toBe(0);
});
it('treats HTML, broken JSON and invalid UTF-8 in HTTP 200 as protocol failures', async () => {
  for (const kind of ['html','broken-json','invalid-utf8']) {
    mode=kind;
    const result=await run(['request','--method','GET','--path','/api/v1/models']);
    expect(result.code).not.toBe(0);
  }
});
it('writes complete chunks when the filesystem performs short writes', async () => {
  const hook=resolve(project,'short-write.mjs');
  await writeFile(hook, `import fs from 'node:fs/promises';
    import {syncBuiltinESMExports} from 'node:module';
    const open=fs.open;fs.open=async(...args)=>{
      const handle=await open(...args);const write=handle.write.bind(handle);
      handle.write=(buffer,offset=0,length=buffer.length)=>
        write(buffer,offset,Math.max(1,Math.ceil(length/2)));
      return handle;
    };syncBuiltinESMExports();`);
  const output=resolve(project,'complete.json');
  const result=await run(['request','--method','GET','--path','/api/v1/models','--output',output],hook);
  expect(result.code).toBe(0);
  expect(await readFile(output,'utf8')).toBe('{"ok":true}');
});

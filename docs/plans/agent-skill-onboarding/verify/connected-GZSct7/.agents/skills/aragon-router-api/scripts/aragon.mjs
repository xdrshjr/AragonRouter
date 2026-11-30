#!/usr/bin/env node
import { lstat, open, realpath, unlink } from 'node:fs/promises';
import { dirname, resolve, relative, isAbsolute } from 'node:path';
import { fileURLToPath } from 'node:url';
import { once } from 'node:events';
export const ARAGON_RUNTIME_VERSION = 1;
const OPERATIONS = [{"method":"GET","path":"/api/v1/skills","successStatuses":[200],"contentTypes":["application/json"]},{"method":"GET","path":"/api/v1/skills/{slug}","successStatuses":[200,304],"contentTypes":["text/markdown"]},{"method":"GET","path":"/api/v1/models","successStatuses":[200],"contentTypes":["application/json"]},{"method":"GET","path":"/api/v1/plan","successStatuses":[200],"contentTypes":["application/json"]},{"method":"POST","path":"/api/v1/chat/completions","successStatuses":[200],"contentTypes":["application/json","text/event-stream"]},{"method":"POST","path":"/api/v1/messages","successStatuses":[200],"contentTypes":["application/json","text/event-stream"]},{"method":"GET","path":"/api/v1/agent","successStatuses":[200],"contentTypes":["application/json"]},{"method":"GET","path":"/api/v1/capabilities/{id}/guide","successStatuses":[200],"contentTypes":["text/markdown"]},{"method":"GET","path":"/api/v1/capabilities","successStatuses":[200],"contentTypes":["application/json"]},{"method":"POST","path":"/api/v1/media/images/generations","successStatuses":[200],"contentTypes":["application/json"]},{"method":"POST","path":"/api/v1/media/videos/generations","successStatuses":[202],"contentTypes":["application/json"]},{"method":"POST","path":"/api/v1/media/audio/speech","successStatuses":[200],"contentTypes":["application/json","audio/mpeg"]},{"method":"POST","path":"/api/v1/media/search/images","successStatuses":[200],"contentTypes":["application/json"]},{"method":"POST","path":"/api/v1/media/search/videos","successStatuses":[200],"contentTypes":["application/json"]},{"method":"POST","path":"/api/v1/media/search/sounds","successStatuses":[200],"contentTypes":["application/json"]},{"method":"GET","path":"/api/v1/media/jobs/{id}","successStatuses":[200],"contentTypes":["application/json"]},{"method":"POST","path":"/api/v1/media/jobs/{id}/cancel","successStatuses":[202],"contentTypes":["application/json"]},{"method":"GET","path":"/api/v1/media/assets/{id}","successStatuses":[200,206,304],"contentTypes":["image/png","image/jpeg","image/webp","image/gif","video/mp4","video/webm","audio/mpeg","audio/wav","audio/ogg"]},{"method":"DELETE","path":"/api/v1/media/assets/{id}","successStatuses":[204],"contentTypes":[]},{"method":"POST","path":"/api/v1/media/ingest","successStatuses":[201],"contentTypes":["application/json"]}];
const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const PRIVATE = '.local/credentials.json';
const ID = /^[a-f0-9]{32}$/;
const KEY = /^ar-[a-f0-9]{32}$/;
const controller = new AbortController();
const timer = setTimeout(() => controller.abort(), 120000);
process.once('SIGINT', () => controller.abort());
function fail(code) { throw new Error(code); }
function shape(value, keys) {
  if (!value || typeof value !== 'object' || Array.isArray(value)
    || Object.keys(value).sort().join() !== keys.slice().sort().join()) {
    fail('invalid_configuration');
  }
}
function date(value) {
  return typeof value === 'string' && Number.isFinite(Date.parse(value))
    && new Date(value).toISOString() === value;
}
function origin(value) {
  let url;
  try { url = new URL(value); } catch { fail('invalid_origin'); }
  if (!/^https?:\/\/[^/]+\/?$/.test(value) || /[\s\\?#]/.test(value)
    || url.username || url.password || url.origin !== value) fail('invalid_origin');
  if (url.protocol === 'http:' && !['localhost','127.0.0.1','[::1]'].includes(url.hostname)) {
    fail('insecure_origin');
  }
  return value;
}
async function readSafe(name, maximum) {
  const path = resolve(ROOT, name);
  const suffix = relative(ROOT, path);
  if (isAbsolute(suffix) || suffix.startsWith('..')) fail('unsafe_configuration_path');
  let parent = ROOT;
  for (const part of relative(ROOT, dirname(path)).split(/[\\/]/).filter(Boolean)) {
    parent = resolve(parent, part);
    const entry = await lstat(parent);
    if (!entry.isDirectory() || entry.isSymbolicLink()) fail('unsafe_configuration_path');
  }
  if (await realpath(ROOT) !== ROOT) fail('unsafe_configuration_path');
  const entry = await lstat(path);
  if (!entry.isFile() || entry.isSymbolicLink() || entry.nlink !== 1
    || entry.size > maximum) fail('unsafe_configuration_file');
  const handle = await open(path, 'r');
  try {
    const stat = await handle.stat();
    if (entry.ino !== stat.ino || entry.dev !== stat.dev || stat.nlink !== 1) fail('file_changed');
    return JSON.parse(new TextDecoder('utf-8', { fatal: true })
      .decode(await readBounded(handle.createReadStream({ autoClose: false }), maximum)));
  } finally { await handle.close(); }
}
async function exists(path) {
  try { await lstat(path); return true; }
  catch (error) { if (error.code === 'ENOENT') return false; throw error; }
}
async function connection() {
  const publicConfig = await readSafe('connection.json', 4096);
  if (![1,2].includes(publicConfig.schemaVersion)) fail('unsupported_configuration');
  if (publicConfig.schemaVersion === 2) {
    shape(publicConfig, ['schemaVersion','baseUrl','locale','docsVersion','target',
      'credentialsFile','artifactSha256']);
    if (!['codex','claude','cursor','generic'].includes(publicConfig.target)
      || !['en','zh-CN'].includes(publicConfig.locale)
      || !/^\d+\.\d+\.\d+$/.test(publicConfig.docsVersion)) fail('invalid_configuration');
    shape(publicConfig.artifactSha256, ['skill','reference','runtime','gitignore']);
    if (!Object.values(publicConfig.artifactSha256).every((v) => /^[a-f0-9]{64}$/.test(v))) {
      fail('invalid_configuration');
    }
    if (publicConfig.credentialsFile === PRIVATE) return privateConnection(publicConfig);
    if (publicConfig.credentialsFile !== null) fail('invalid_credentials_path');
  }
  if (await exists(resolve(ROOT, PRIVATE))) fail('credentials_conflict');
  const apiKey = process.env.ARAGON_API_KEY;
  if (!KEY.test(apiKey ?? '')) fail('configure_connection_at_install_page');
  return { apiKey, baseUrl: origin(process.env.ARAGON_BASE_URL ?? publicConfig.baseUrl),
    keyPrefix: apiKey.slice(0,10) };
}
async function privateConnection(publicConfig) {
  const saved = await readSafe(PRIVATE, 4096);
  shape(saved, ['schemaVersion','installationId','baseUrl','apiKey','keyId',
    'keyPrefix','target','confirmedAt']);
  if (saved.schemaVersion !== 1 || !ID.test(saved.installationId) || !ID.test(saved.keyId)
    || !KEY.test(saved.apiKey) || saved.keyPrefix !== saved.apiKey.slice(0,10)
    || saved.target !== publicConfig.target || saved.baseUrl !== publicConfig.baseUrl
    || (saved.confirmedAt !== null && !date(saved.confirmedAt))) fail('invalid_credentials');
  origin(saved.baseUrl);
  return saved;
}
function options(args) {
  const result = { command: args[0] };
  if (!['doctor','request'].includes(result.command)) fail('usage_doctor_or_request');
  const names = ['--method','--path','--json-file','--json-stdin','--output',
    '--range','--if-none-match'];
  for (let index = 1; index < args.length; index++) {
    const flag = args[index];
    if (!names.includes(flag) || Object.hasOwn(result, flag)) fail('invalid_option');
    if (flag === '--json-stdin') result[flag] = true;
    else {
      const value = args[++index];
      if (!value || value.startsWith('--')) fail('missing_option_value');
      result[flag] = value;
    }
  }
  if (result.command === 'doctor' && args.length !== 1) fail('doctor_takes_no_options');
  return result;
}
function operation(method, path) {
  if (typeof path !== 'string' || !path.startsWith('/api/v1/')
    || /[%\\?#]/.test(path) || path.includes('//')
    || path.split('/').some((part) => part === '.' || part === '..')) fail('path_not_allowed');
  const found = OPERATIONS.find((entry) => entry.method === method && entry.path.split('/')
    .every((part,index) => part.startsWith('{') || part.startsWith(':')
      ? ID.test(path.split('/')[index] ?? '') : part === path.split('/')[index])
    && entry.path.split('/').length === path.split('/').length);
  if (!found) fail('operation_not_allowed');
  return found;
}
async function readBounded(stream, maximum) {
  const chunks = []; let size = 0;
  const aborted = () => stream.destroy?.(new Error('request_aborted'));
  controller.signal.addEventListener('abort', aborted, { once: true });
  try {
    for await (const chunk of stream) {
      if (controller.signal.aborted) fail('request_aborted');
      size += chunk.length;
      if (size > maximum) { stream.destroy?.(); fail('body_too_large'); }
      chunks.push(chunk);
    }
    return Buffer.concat(chunks, size);
  } finally { controller.signal.removeEventListener('abort', aborted); }
}
async function jsonBody(opts) {
  if (opts['--json-file'] && opts['--json-stdin']) fail('conflicting_json_sources');
  if (!opts['--json-file'] && !opts['--json-stdin']) return undefined;
  if (opts['--method'] !== 'POST') fail('body_requires_post');
  let bytes;
  if (opts['--json-stdin']) bytes = await readBounded(process.stdin, 32 * 1024 * 1024);
  else {
    const handle = await open(opts['--json-file'], 'r');
    try { bytes = await readBounded(handle.createReadStream({autoClose:false}), 32*1024*1024); }
    finally { await handle.close(); }
  }
  return JSON.stringify(JSON.parse(new TextDecoder('utf-8', {fatal:true}).decode(bytes)));
}
function headersFor(saved, opts, body) {
  const headers = { Authorization: 'Bearer ' + saved.apiKey };
  if (body !== undefined) headers['Content-Type'] = 'application/json';
  if (opts['--path'] === '/api/v1/messages') headers['anthropic-version'] = '2023-06-01';
  if (body && JSON.parse(body).stream === true) headers.Accept = 'text/event-stream';
  const asset = opts['--method'] === 'GET'
    && /^\/api\/v1\/media\/assets\/[a-f0-9]{32}$/.test(opts['--path']);
  for (const [flag,header] of [['--range','Range'],['--if-none-match','If-None-Match']]) {
    if (!opts[flag]) continue;
    if (!asset || /[\r\n]/.test(opts[flag])) fail('invalid_asset_header');
    headers[header] = opts[flag];
  }
  if (opts['--range'] && !/^bytes=(?:\d+-\d*|-\d+)$/.test(opts['--range'])) fail('invalid_range');
  if (opts['--if-none-match'] && !/^(?:\*|(?:W\/)?"[^"\r\n]{1,200}")$/
    .test(opts['--if-none-match'])) fail('invalid_etag');
  return headers;
}
function sseValidator() {
  let pending = ''; let completed = false;
  const decoder = new TextDecoder('utf-8', {fatal:true});
  function event(text) {
    if (Buffer.byteLength(text) > 65536) fail('stream_event_too_large');
    const lines = text.split('\n');
    const data = lines.filter((line) => line.startsWith('data:'))
      .map((line) => line.slice(5).trimStart()).join('\n');
    const kind = lines.find((line) => line.startsWith('event:'))?.slice(6).trim();
    if (kind === 'error') fail('stream_error');
    if (!data) return;
    if (data.trim() === '[DONE]') { completed = true; return; }
    const value = JSON.parse(data);
    if (value.error || value.type === 'error') fail('stream_error');
    if (value.type === 'message_stop' || kind === 'message_stop') completed = true;
  }
  function drain(final) {
    pending = pending.replace(/\r\n/g, '\n').replace(/\r(?!$)/g, '\n');
    if (final) pending = pending.replace(/\r$/, '\n');
    let boundary;
    while ((boundary = pending.indexOf('\n\n')) >= 0) {
      const next = pending.slice(0,boundary); pending = pending.slice(boundary+2); event(next);
    }
    if (Buffer.byteLength(pending) > 65536) fail('stream_event_too_large');
  }
  return { push(bytes) { pending += decoder.decode(bytes,{stream:true}); drain(false); },
    end() { pending += decoder.decode(); drain(true);
      if (pending.trim() || !completed) fail('stream_incomplete'); } };
}
async function writeChunk(destination, chunk) {
  if (destination) {
    let offset=0;
    while (offset<chunk.length) {
      const {bytesWritten}=await destination.write(chunk,offset,chunk.length-offset);
      if (!bytesWritten) fail('output_write_failed');
      offset+=bytesWritten;
    }
    return;
  }
  if (!process.stdout.write(chunk)) await once(process.stdout,'drain');
}
async function outputResponse(response, destination, entry) {
  if ([204,304].includes(response.status)) return;
  const mime = (response.headers.get('content-type') ?? '').split(';')[0].trim().toLowerCase();
  if (!entry.contentTypes.includes(mime)) fail('unexpected_response_type');
  const sse = mime === 'text/event-stream';
  const validator = sse ? sseValidator() : null;
  const decoder = mime === 'application/json' ? new TextDecoder('utf-8',{fatal:true}) : null;
  let text = ''; let size = 0;
  if (response.body) for await (const chunk of response.body) {
    validator?.push(chunk);
    if (decoder) {
      size += chunk.length;
      if (size > 32*1024*1024) fail('response_too_large');
      text += decoder.decode(chunk,{stream:true});
    }
    await writeChunk(destination,chunk);
  }
  validator?.end();
  if (decoder) JSON.parse(text+decoder.decode());
}
async function doctor(saved) {
  const response = await fetch(saved.baseUrl + '/api/v1/capabilities', {
    headers: { Authorization: 'Bearer ' + saved.apiKey },
    redirect:'error', signal:controller.signal });
  if (response.status === 401) fail('authentication_error');
  if (response.status !== 200) fail('discovery_warning');
  const bytes = await readBounded(response.body, 1024*1024);
  const body = JSON.parse(new TextDecoder('utf-8',{fatal:true}).decode(bytes));
  if (!Array.isArray(body.data)) fail('discovery_warning');
  process.stdout.write(JSON.stringify({ status:'connected', origin:saved.baseUrl,
    keyPrefix:saved.keyPrefix, capabilities:body.data.map((entry) => ({
      id:entry.id, available:entry.available === true })) }) + '\n');
}
async function request(saved, opts) {
  const entry = operation(opts['--method'],opts['--path']);
  const body = await jsonBody(opts);
  const headers = headersFor(saved,opts,body);
  let destination; let created = false; let success = false;
  try {
    if (opts['--output']) { destination = await open(opts['--output'],'wx',0o600); created = true; }
    const response = await fetch(saved.baseUrl + opts['--path'], { method:opts['--method'],
      headers, body, redirect:'error', signal:controller.signal });
    const extra = opts['--method'] === 'GET'
      && /^\/api\/v1\/media\/assets\//.test(opts['--path']) && [206,304].includes(response.status);
    if (!entry.successStatuses.includes(response.status) && !extra) {
      await response.body?.cancel();
      fail(response.status === 401 ? 'authentication_error' : 'request_http_' + response.status);
    }
    await outputResponse(response,destination,entry); success = true;
  } finally {
    await destination?.close();
    if (created && !success) await unlink(opts['--output']);
  }
}
try {
  const opts = options(process.argv.slice(2));
  const saved = await connection();
  if (opts.command === 'doctor') await doctor(saved); else await request(saved,opts);
} catch (error) {
  const safe = /^[a-z0-9_]+$/.test(error.message ?? '')
    ? error.message : 'connection_or_request_failed';
  process.stderr.write('AragonRouter: ' + safe + '\n');
  process.exitCode = safe === 'authentication_error' ? 3 : 2;
} finally { clearTimeout(timer); }

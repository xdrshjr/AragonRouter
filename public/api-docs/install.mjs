#!/usr/bin/env node
import { createHash } from 'node:crypto';
import { lstat, realpath, mkdir, open, rename as renameNative,
  unlink, rmdir, readdir } from 'node:fs/promises';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { resolve, relative, isAbsolute, dirname, join } from 'node:path';
import { pathToFileURL } from 'node:url';

const TARGETS = Object.freeze({ codex: '.agents', claude: '.claude',
  cursor: '.cursor', generic: '.aragon' });
const LIMITS = { manifest: 16384, skill: 32768, reference: 262144, connection: 4096,
  runtime: 65536 };
const exec = promisify(execFile);
const PRIVATE = '.local/credentials.json';
const IGNORE = Buffer.from('/.local/\n');
const TICKET = /^[a-f0-9]{32}\.[A-Za-z0-9_-]{43}$/;
const ID = /^[a-f0-9]{32}$/;
const hash = (bytes) => createHash('sha256').update(bytes).digest('hex');
const winTool = (name) => join(process.env.SystemRoot ?? 'C:/Windows','System32',name);
async function rename(from,to) {
  for (let attempt=0;;attempt++) {
    try { return await renameNative(from,to); }
    catch (error) {
      if (attempt>=2 || !['EPERM','EBUSY'].includes(error.code)) throw error;
      await new Promise((done)=>setTimeout(done,100*(attempt+1)));
    }
  }
}
const HELP = 'node install.mjs --base-url <origin> --target <codex|claude|cursor|generic> '
  + '[--lang <en|zh-CN>] [--project-dir <directory>] [--dry-run] '
  + '[--ticket-stdin] [--upgrade] [--replace-credentials]';

class InstallError extends Error {
  constructor(message, exitCode = 2) {
    super(message);
    this.exitCode = exitCode;
  }
}

/** Parse a closed option set; repeated or unknown flags are errors. */
export function parseOptions(args) {
  const names = { '--base-url': 'baseUrl', '--target': 'target', '--lang': 'lang',
    '--project-dir': 'projectDir', '--dry-run': 'dryRun', '--help': 'help',
    '--ticket-stdin': 'ticketStdin', '--upgrade': 'upgrade',
    '--replace-credentials': 'replaceCredentials' };
  const options = {};
  for (let index = 0; index < args.length; index += 1) {
    if (!Object.hasOwn(names, args[index])) throw new InstallError('Unknown option');
    const name = names[args[index]];
    if (!name || Object.hasOwn(options, name)) throw new InstallError('Unknown or repeated option');
    if (['dryRun','help','ticketStdin','upgrade','replaceCredentials'].includes(name)) {
      options[name] = true;
    }
    else {
      const value = args[++index];
      if (!value || value.startsWith('--')) throw new InstallError('Missing option value');
      options[name] = value;
    }
  }
  if (options.replaceCredentials && !options.ticketStdin) {
    throw new InstallError('Replacement requires --ticket-stdin');
  }
  return options;
}

/** Accept an explicit HTTP origin without credentials, query or fragment. */
export function validateOrigin(value) {
  let url;
  try { url = new URL(value); } catch { throw new InstallError('Expected a pure HTTP(S) origin'); }
  if (!['https:', 'http:'].includes(url.protocol) || url.username || url.password
    || url.pathname !== '/' || url.search || url.hash || /[\s\\?#]/.test(value)
    || !/^https?:\/\/[^/]+\/?$/.test(value)) {
    throw new InstallError('Expected a pure HTTP(S) origin');
  }
  return url.origin;
}

function assertInside(project, path) {
  const suffix = relative(project, path);
  if (suffix === '..' || suffix.startsWith('../') || suffix.startsWith('..\\')
    || isAbsolute(suffix)) throw new InstallError('Path escapes project');
}

async function getStat(path) {
  try { return await lstat(path); }
  catch (error) { if (error.code === 'ENOENT') return null; throw error; }
}

async function checkDirectory(project, path) {
  assertInside(project, path);
  const entry = await getStat(path);
  if (!entry) return false;
  if (entry.isSymbolicLink() || !entry.isDirectory()) {
    throw new InstallError('Path conflict: expected a normal directory');
  }
  assertInside(project, await realpath(path));
  return true;
}

async function checkParents(project, target) {
  const parts = relative(project, target).split(/[\\/]/);
  let current = project;
  for (const part of parts) {
    current = join(current, part);
    if (!(await checkDirectory(project, current))) return;
  }
}

async function download(url, maximum, mime) {
  const response = await fetch(url, { redirect: 'error', signal: AbortSignal.timeout(15000) });
  if (response.status !== 200 || !mime.test(response.headers.get('content-type') ?? '')) {
    await response.body?.cancel();
    throw new InstallError('Unexpected documentation HTTP status or Content-Type');
  }
  const reader = response.body?.getReader();
  if (!reader) throw new InstallError('Empty documentation response');
  const chunks = [];
  let size = 0;
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      size += value.byteLength;
      if (size > maximum) throw new InstallError('Documentation exceeds size limit');
      chunks.push(value);
    }
  } finally { await reader.cancel(); }
  return Buffer.concat(chunks, size);
}

function validateManifest(manifest, lang) {
  if (!manifest || manifest.schemaVersion !== 1 || manifest.locale !== lang
    || !/^\d+\.\d+\.\d+$/.test(manifest.docsVersion)) {
    throw new InstallError('Invalid documentation manifest version or locale');
  }
  if (!manifest.artifacts
    || Object.keys(manifest.artifacts).sort().join(',') !== 'reference,skill') {
    throw new InstallError('Manifest must contain exactly two artifacts');
  }
  const files = { skill: 'SKILL.md', reference: 'references/api-reference.md' };
  for (const name of Object.keys(files)) {
    const artifact = manifest.artifacts[name];
    const path = `/api/docs/${name === 'skill' ? 'skill' : 'reference'}?lang=${lang}`;
    if (!artifact || artifact.file !== files[name] || artifact.path !== path
      || !Number.isSafeInteger(artifact.bytes) || artifact.bytes <= 0
      || artifact.bytes > LIMITS[name] || !/^[a-f0-9]{64}$/.test(artifact.sha256)) {
      throw new InstallError('Invalid manifest artifact path, size or digest');
    }
  }
  return manifest;
}

function decodeArtifact(bytes, artifact) {
  const digest = createHash('sha256').update(bytes).digest('hex');
  if (bytes.length !== artifact.bytes || digest !== artifact.sha256) {
    throw new InstallError('Documentation version changed or digest mismatch; rerun installation');
  }
  let text;
  try { text = new TextDecoder('utf-8', { fatal: true }).decode(bytes); }
  catch { throw new InstallError('Documentation is not valid UTF-8'); }
  if (/^\s*<(?:!doctype|html)/i.test(text)) throw new InstallError('Documentation contains HTML');
  return text;
}

async function loadPackage(baseUrl, lang) {
  const bytes = await download(`${baseUrl}/api/docs/manifest?lang=${lang}`,
    LIMITS.manifest, /^application\/json(?:;|$)/i);
  let manifest;
  try { manifest = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(bytes)); }
  catch { throw new InstallError('Invalid JSON manifest'); }
  validateManifest(manifest, lang);
  const contents = {};
  for (const name of ['skill', 'reference']) {
    const entry = manifest.artifacts[name];
    contents[name] = await download(baseUrl + entry.path, LIMITS[name], /^text\/markdown(?:;|$)/i);
    const text = decodeArtifact(contents[name], entry);
    if (name === 'skill') validateSkill(text, manifest.docsVersion);
    else if (text.split(/\r?\n/).filter((line) => line.startsWith('docsVersion: ')).join('')
      !== `docsVersion: ${manifest.docsVersion}`) {
      throw new InstallError('Reference docsVersion mismatch');
    }
  }
  if (manifest.runtime !== undefined) {
    const entry = manifest.runtime;
    if (!entry || entry.schemaVersion !== 1 || entry.file !== 'scripts/aragon.mjs'
      || entry.path !== '/api/docs/runtime' || !Number.isSafeInteger(entry.bytes)
      || entry.bytes <= 0 || entry.bytes > LIMITS.runtime || !/^[a-f0-9]{64}$/.test(entry.sha256)) {
      throw new InstallError('Invalid runtime artifact');
    }
    contents.runtime = await download(baseUrl + '/api/docs/runtime', LIMITS.runtime,
      /^(?:text|application)\/javascript(?:;|$)/i);
    const source = decodeArtifact(contents.runtime, entry);
    if (!source.includes('ARAGON_RUNTIME_VERSION = 1;')) {
      throw new InstallError('Unsupported runtime version');
    }
  }
  return { manifest, contents };
}

function validateSkill(text, version) {
  const frontmatter = text.match(/^---\r?\n([\s\S]*?)\r?\n---(?:\r?\n|$)/)?.[1];
  if (!frontmatter || !/^name: aragon-router-api\s*$/m.test(frontmatter)) {
    throw new InstallError('Invalid Skill frontmatter name');
  }
  const versionPattern = /^metadata:\r?\n[ \t]+version: ["']?(\d+\.\d+\.\d+)["']?\s*$/m;
  const declared = frontmatter.match(versionPattern)?.[1];
  if (declared !== version) throw new InstallError('Skill metadata.version mismatch');
}

async function readExisting(project, path, maximum) {
  await checkParents(project, dirname(path));
  const entry = await getStat(path);
  if (!entry || !entry.isFile() || entry.isSymbolicLink() || entry.size > maximum
    || entry.nlink !== 1) {
    throw new InstallError('Installation conflict: missing, linked or oversized file');
  }
  const handle = await open(path, 'r');
  try {
    const opened = await handle.stat();
    if (!opened.isFile() || opened.ino !== entry.ino || opened.dev !== entry.dev
      || opened.nlink !== 1) {
      throw new InstallError('Installation conflict: file changed while opening');
    }
    const contents = Buffer.alloc(maximum + 1);
    let total = 0;
    while (total <= maximum) {
      const { bytesRead } = await handle.read(contents, total, maximum + 1 - total, total);
      if (bytesRead === 0) break;
      total += bytesRead;
    }
    if (total > maximum) throw new InstallError('Installation conflict: oversized file');
    return contents.subarray(0, total);
  } finally { await handle.close(); }
}

async function compareExisting(project, target, files) {
  if (!(await checkDirectory(project, target))) return false;
  for (const [name, bytes] of Object.entries(files)) {
    const maximum = name === 'SKILL.md' ? LIMITS.skill
      : name === 'connection.json' ? LIMITS.connection : LIMITS.reference;
    const existing = await readExisting(project, join(target, name), maximum);
    if (!existing.equals(bytes)) {
      throw new InstallError('Installation conflict: existing content differs');
    }
  }
  return true;
}

async function createParents(project, path, created) {
  if (path === project) return;
  await createParents(project, dirname(path), created);
  await checkParents(project, dirname(path));
  try { await mkdir(path); created.push(path); }
  catch (error) { if (error.code !== 'EEXIST') throw error; }
  await checkDirectory(project, path);
}

async function cleanup(project, files, directories) {
  for (const path of files.reverse()) {
    await checkParents(project, dirname(path));
    try { await unlink(path); } catch (error) { if (error.code !== 'ENOENT') throw error; }
  }
  for (const path of directories.reverse()) {
    await checkParents(project, path);
    try { await rmdir(path); }
    catch (error) { if (!['ENOENT', 'ENOTEMPTY', 'EEXIST'].includes(error.code)) throw error; }
  }
}

async function writePackage(project, target, files) {
  const created = [];
  const written = [];
  try {
    await createParents(project, dirname(target), created);
    await checkParents(project, target);
    try { await mkdir(target); created.push(target); }
    catch (error) {
      if (error.code !== 'EEXIST') throw error;
      await compareExisting(project, target, files);
      return 'unchanged';
    }
    await createParents(project, join(target, 'references'), created);
    for (const name of ['references/api-reference.md', 'connection.json', '.SKILL.md.tmp']) {
      await checkParents(project, target);
      const path = join(target, name);
      await checkParents(project, dirname(path));
      const handle = await open(path, 'wx');
      written.push(path);
      try { await handle.writeFile(files[name === '.SKILL.md.tmp' ? 'SKILL.md' : name]); }
      finally { await handle.close(); }
    }
    await checkParents(project, target);
    if (await getStat(join(target, 'SKILL.md'))) {
      throw new InstallError('Skill entry appeared concurrently');
    }
    await rename(join(target, '.SKILL.md.tmp'), join(target, 'SKILL.md'));
    written[written.length - 1] = join(target, 'SKILL.md');
    return 'installed';
  } catch (error) {
    await cleanup(project, written, created);
    throw error;
  }
}

/** Install the verified Skill bundle, allowing explicit upgrades and recoverable connections. */
export async function installSkill(options) {
  const [major, minor] = process.versions.node.split('.').map(Number);
  if (major < 22 || (major === 22 && minor < 5)) throw new InstallError('Node.js >=22.5 required');
  const baseUrl = validateOrigin(options.baseUrl);
  const root = TARGETS[options.target];
  if (!Object.hasOwn(TARGETS, options.target)) throw new InstallError('Unknown target');
  const lang = options.lang ?? 'en';
  if (!['en', 'zh-CN'].includes(lang)) throw new InstallError('Unsupported language');
  const project = await realpath(options.projectDir ?? process.cwd());
  await checkDirectory(project, project);
  const target = resolve(project, root, 'skills/aragon-router-api');
  await checkParents(project, target);
  if (options.ticketStdin) {
    if (!TICKET.test(options.ticket ?? '')) throw new InstallError('Invalid install ticket', 3);
    requireSecureOrigin(baseUrl);
  }
  if (options.replaceCredentials && !options.ticketStdin) {
    throw new InstallError('Replacement requires --ticket-stdin');
  }
  const context = { options, project, target, baseUrl, lang, root,
    recovery: resolve(project, root, '.aragon-router-api-install') };
  if (options.ticketStdin || options.upgrade || await getStat(join(target,'scripts'))) {
    return installManaged(context);
  }
  const { manifest, contents } = await loadPackage(baseUrl, lang);
  if (manifest.runtime) return installManaged(context, { manifest, contents });
  const connection = { schemaVersion: 1, baseUrl, locale: lang, docsVersion: manifest.docsVersion,
    artifactSha256: { skill: manifest.artifacts.skill.sha256,
      reference: manifest.artifacts.reference.sha256 } };
  const files = { 'SKILL.md': contents.skill, 'references/api-reference.md': contents.reference,
    'connection.json': Buffer.from(JSON.stringify(connection, null, 2) + '\n') };
  const isExisting = await compareExisting(project, target, files);
  const status = isExisting ? 'unchanged' : options.dryRun ? 'dry-run'
    : await writePackage(project, target, files);
  return { status, target: options.target, path: target, docsVersion: manifest.docsVersion,
    connection: 'not-configured' };
}

function requireSecureOrigin(baseUrl) {
  const url = new URL(baseUrl);
  if (url.protocol === 'http:' && !['localhost','127.0.0.1','[::1]'].includes(url.hostname)) {
    throw new InstallError('Use HTTPS for credential installation', 3);
  }
}

async function readTicketStdin() {
  const chunks = []; let size = 0;
  const timer = setTimeout(() => process.stdin.destroy(new Error('stdin_timeout')), 10000);
  try {
    for await (const chunk of process.stdin) {
      size += chunk.length;
      if (size > 256) throw new InstallError('Invalid install ticket', 3);
      chunks.push(chunk);
    }
    const text = new TextDecoder('utf-8',{fatal:true}).decode(Buffer.concat(chunks,size))
      .replace(/\r?\n$/, '');
    if (!TICKET.test(text)) throw new InstallError('Invalid install ticket',3);
    return text;
  } finally { clearTimeout(timer); }
}

function closed(value, keys) {
  if (!value || typeof value !== 'object' || Array.isArray(value)
    || Object.keys(value).sort().join() !== keys.slice().sort().join()) {
    throw new InstallError('Invalid connection response or local configuration');
  }
}

function validDate(value) {
  return typeof value === 'string' && Number.isFinite(Date.parse(value))
    && new Date(value).toISOString() === value;
}

async function requestJson(context, kind, credential, body) {
  const deadline = Date.now()+31000;
  for (let attempt = 0; attempt < 2; attempt++) {
    let response;
    try {
      response = await fetch(context.baseUrl + '/api/skill/install/' + kind, {
        method:'POST', redirect:'error',
        signal:AbortSignal.timeout(Math.min(15000,deadline-Date.now())),
        headers:{'Content-Type':'application/json', ...(kind === 'redeem'
          ? {'X-Aragon-Install-Ticket':credential} : {Authorization:'Bearer '+credential})},
        body:JSON.stringify(body) });
      const bytes = await boundedResponse(response,4096);
      if (response.status === 200) {
        if (!/^application\/json(?:;|$)/i.test(response.headers.get('content-type') ?? '')) {
          throw new Error('invalid_mime');
        }
        return JSON.parse(new TextDecoder('utf-8',{fatal:true}).decode(bytes)).data;
      }
      if (![408,429].includes(response.status) && response.status < 500) {
        throw new InstallError('Installation credential unavailable; generate a new command',3);
      }
    } catch (error) { if (error instanceof InstallError) throw error; }
    if (attempt === 1) break;
    const seconds = Number(response?.headers.get('retry-after') ?? 1);
    const delay = Math.max(1000, Number.isFinite(seconds) ? seconds*1000 : 1000);
    if (Date.now()+delay+1 >= deadline) break;
    await new Promise((done) => setTimeout(done,delay));
  }
  throw new InstallError(kind === 'complete'
    ? 'Connection saved; rerun the same command to confirm'
    : 'Redemption unknown; rerun same command',
  kind === 'complete' ? 5 : 1);
}

async function boundedResponse(response, maximum) {
  const reader = response.body?.getReader();
  if (!reader) throw new Error('empty_response');
  const chunks = []; let size = 0;
  try {
    for (;;) {
      const {done,value} = await reader.read();
      if (done) break;
      size += value.byteLength;
      if (size > maximum) throw new Error('oversized_response');
      chunks.push(value);
    }
    return Buffer.concat(chunks,size);
  } finally { await reader.cancel(); }
}

async function getSid() {
  const {stdout} = await exec(winTool('whoami.exe'),['/user','/fo','csv','/nh'],
    {windowsHide:true,timeout:10000});
  const matches = stdout.match(/S-1-[0-9-]+/g);
  if (matches?.length !== 1) throw new InstallError('Cannot identify Windows account',4);
  return matches[0];
}

async function verifyAcl(path, sid) {
  const encodedPath = Buffer.from(path,'utf8').toString('base64');
  const command = '$p=[Text.Encoding]::UTF8.GetString([Convert]::FromBase64String("'
    + encodedPath + '")); $a=Get-Acl -LiteralPath $p; '
    + '$rules=@($a.Access | ForEach-Object { [PSCustomObject]@{'
    + 'sid=$_.IdentityReference.Translate([Security.Principal.SecurityIdentifier]).Value; '
    + 'allow=($_.AccessControlType -eq "Allow"); rights=[int]$_.FileSystemRights} }); '
    + 'ConvertTo-Json -Compress -InputObject @{protected=$a.AreAccessRulesProtected;rules=$rules}';
  const {stdout} = await exec(winTool('WindowsPowerShell/v1.0/powershell.exe'),
    ['-NoProfile','-NonInteractive','-EncodedCommand',
    Buffer.from(command,'utf16le').toString('base64')],{windowsHide:true,timeout:10000});
  const acl = JSON.parse(stdout.replace(/^\uFEFF/,''));
  if (!acl.protected || acl.rules.length !== 1 || acl.rules[0].sid !== sid
    || !acl.rules[0].allow || (acl.rules[0].rights & 2032127) !== 2032127) {
    throw new InstallError('Cannot verify restricted Windows ACL',4);
  }
}

async function privateDirectory(context, path) {
  await checkParents(context.project,dirname(path));
  const exists = await checkDirectory(context.project,path);
  if (!exists) await mkdir(path,{mode:0o700});
  try {
    if (process.platform === 'win32') {
      const sid = await getSid();
      if (!exists) await exec(winTool('icacls.exe'),
        [path,'/inheritance:r','/grant:r',`*${sid}:(OI)(CI)F`],
        {windowsHide:true,timeout:10000});
      await verifyAcl(path,sid);
    } else if (((await lstat(path)).mode & 0o077) !== 0) {
      throw new InstallError('Private directory permissions are too broad',4);
    }
  } catch { throw new InstallError('Cannot ensure private file protection',4); }
}

async function gitRoot(project) {
  let current = project;
  for (;;) {
    if (await getStat(join(current,'.git'))) {
      try {
        const {stdout} = await exec('git',['-C',project,'rev-parse','--show-toplevel'],
          {windowsHide:true,timeout:10000});
        return await realpath(stdout.trim());
      } catch { throw new InstallError('Cannot verify Git tracking',4); }
    }
    const parent = dirname(current);
    if (parent === current) return null;
    current = parent;
  }
}

async function checkGit(context, paths, ignored = false) {
  const root = await gitRoot(context.project);
  if (!root) return;
  for (const path of paths) {
    const file = relative(root,path).replaceAll('\\','/');
    try {
      const {stdout} = await exec('git',
        ['-C',root,'--literal-pathspecs','ls-files','-z','--',file],
        {windowsHide:true,timeout:10000});
      const publicIgnore=relative(root,join(context.recovery,'.gitignore')).replaceAll('\\','/');
      const tracked=stdout.split('\0').filter(Boolean);
      if (tracked.some((name)=>path!==context.recovery || name!==publicIgnore)) {
        throw new Error('tracked');
      }
      if (ignored) await exec('git',['-C',root,'check-ignore','--no-index','--',file],
        {windowsHide:true,timeout:10000});
    } catch { throw new InstallError('Credential paths must be untracked and ignored by Git',4); }
  }
}

async function writeNew(context,path,contents,mode = 0o600) {
  await checkParents(context.project,dirname(path));
  const file = await open(path,'wx',mode);
  try { await file.writeFile(contents); }
  finally { await file.close(); }
}

async function atomicJson(context,path,value) {
  const temporary = path.endsWith(PRIVATE.replaceAll('/',process.platform === 'win32' ? '\\':'/'))
    ? join(dirname(path),`.credentials-${value.installationId}.tmp`) : path+'.tmp';
  if (await getStat(temporary)) {
    throw new InstallError('Installation conflict: temporary file exists');
  }
  await writeNew(context,temporary,Buffer.from(JSON.stringify(value,null,2)+'\n'));
  if (await getStat(path)) await readExisting(context.project,path,16384);
  await rename(temporary,path);
}

async function acquireLock(context) {
  const path = join(context.recovery,'install.lock');
  if (await getStat(path)) {
    const entry = await lstat(path);
    let lock;
    try { lock = JSON.parse(await readExisting(context.project,path,4096)); }
    catch { throw new InstallError('Installation conflict: invalid lock'); }
    if (!Number.isSafeInteger(lock.pid) || lock.pid <= 0) throw new InstallError('Invalid lock');
    try {
      process.kill(lock.pid,0); throw new InstallError('Installation conflict: installer active');
    } catch (error) {
      if (error.code !== 'ESRCH') throw new InstallError('Installation lock is active');
    }
    const current = await lstat(path);
    if (entry.ino !== current.ino || entry.dev !== current.dev) {
      throw new InstallError('Lock changed');
    }
    await unlink(path);
  }
  await writeNew(context,path,Buffer.from(JSON.stringify({pid:process.pid,
    installationId:context.options.ticket?.slice(0,32) ?? null})));
  const entry = await lstat(path);
  return async () => {
    const current = await getStat(path);
    if (current?.ino === entry.ino && current?.dev === entry.dev) await unlink(path);
  };
}

async function verifyTree(context,path,allowed) {
  await checkDirectory(context.project,path);
  async function visit(directory,prefix = '') {
    for (const name of await readdir(directory)) {
      const file = prefix+name; const location = join(directory,name);
      const entry = await lstat(location);
      if (entry.isSymbolicLink()) throw new InstallError('Installation conflict: linked file');
      if (entry.isDirectory() && allowed.some((known) => known.startsWith(file+'/'))) {
        await visit(location,file+'/');
      } else if (!entry.isFile() || !allowed.includes(file)) {
        throw new InstallError('Installation conflict: unknown additional file');
      }
    }
  }
  await visit(path);
}

async function readInstalled(context,path) {
  if (!await checkDirectory(context.project,path)) return null;
  let config;
  try {
    config = JSON.parse(await readExisting(context.project,join(path,'connection.json'),4096));
  }
  catch { throw new InstallError('Installation conflict: invalid connection'); }
  const v2 = config.schemaVersion === 2;
  if (!v2 && config.schemaVersion !== 1) throw new InstallError('Unsupported local schema');
  closed(config,v2 ? ['schemaVersion','baseUrl','locale','docsVersion','target',
    'credentialsFile','artifactSha256']
    : ['schemaVersion','baseUrl','locale','docsVersion','artifactSha256']);
  if (!/^1\.\d+\.\d+$/.test(config.docsVersion)
    || !['en','zh-CN'].includes(config.locale)) throw new InstallError('Unsupported local version');
  validateOrigin(config.baseUrl);
  const names = {skill:'SKILL.md',reference:'references/api-reference.md',
    ...(v2 ? {runtime:'scripts/aragon.mjs',gitignore:'.gitignore'} : {})};
  const allowed = [...Object.values(names),'connection.json'];
  if (v2 && config.credentialsFile === PRIVATE) allowed.push(PRIVATE);
  if (v2 && ![PRIVATE,null].includes(config.credentialsFile)) {
    throw new InstallError('Invalid path');
  }
  closed(config.artifactSha256,Object.keys(names));
  await verifyTree(context,path,allowed);
  for (const [kind,name] of Object.entries(names)) {
    const bytes = await readExisting(context.project,join(path,name),LIMITS[kind] ?? 4096);
    if (hash(bytes) !== config.artifactSha256[kind]) {
      throw new InstallError('Installation conflict: existing content differs');
    }
  }
  if (v2 && (config.target !== context.options.target || !['en','zh-CN'].includes(config.locale))) {
    throw new InstallError('Installation conflict: target or locale');
  }
  let saved = null;
  if (v2 && config.credentialsFile === PRIVATE) {
    saved = JSON.parse(await readExisting(context.project,join(path,PRIVATE),4096));
    validateSaved(saved,config);
  }
  return {config,saved};
}

function validateSaved(saved,config) {
  closed(saved,['schemaVersion','installationId','baseUrl','apiKey','keyId',
    'keyPrefix','target','confirmedAt']);
  if (saved.schemaVersion !== 1 || !ID.test(saved.installationId) || !ID.test(saved.keyId)
    || !/^ar-[a-f0-9]{32}$/.test(saved.apiKey) || saved.keyPrefix !== saved.apiKey.slice(0,10)
    || saved.baseUrl !== config.baseUrl || saved.target !== config.target
    || (saved.confirmedAt !== null && !validDate(saved.confirmedAt))) {
    throw new InstallError('Installation conflict: invalid private configuration');
  }
  requireSecureOrigin(validateOrigin(saved.baseUrl));
}

function packageFiles(context,bundle) {
  const {manifest,contents} = bundle;
  if (context.options.ticketStdin && !manifest.runtime) {
    throw new InstallError('Server does not support automatic connection');
  }
  const artifacts = {skill:manifest.artifacts.skill.sha256,
    reference:manifest.artifacts.reference.sha256,
    runtime:manifest.runtime.sha256,gitignore:hash(IGNORE)};
  const config = {schemaVersion:2,baseUrl:context.baseUrl,locale:context.lang,
    docsVersion:manifest.docsVersion,target:context.options.target,
    credentialsFile:context.options.ticketStdin ? PRIVATE : null,artifactSha256:artifacts};
  return {'SKILL.md':contents.skill,'references/api-reference.md':contents.reference,
    'scripts/aragon.mjs':contents.runtime,'.gitignore':IGNORE,
    'connection.json':Buffer.from(JSON.stringify(config,null,2)+'\n')};
}

async function removePackage(context,path,expected) {
  assertInside(context.recovery,path);
  const allowed = ['SKILL.md','references/api-reference.md','scripts/aragon.mjs',
    'connection.json','.gitignore',PRIVATE];
  await verifyTree(context,path,allowed);
  const kinds = {'SKILL.md':'skill','references/api-reference.md':'reference',
    'scripts/aragon.mjs':'runtime','.gitignore':'gitignore'};
  for (const name of allowed) {
    const file = join(path,name);
    if (!await getStat(file)) continue;
    const bytes = await readExisting(context.project,file,LIMITS.reference);
    if (expected && kinds[name] && expected[kinds[name]] !== hash(bytes)) {
      throw new InstallError('Installation conflict: recovery content changed');
    }
    await unlink(file);
  }
  for (const name of ['references','scripts','.local']) {
    if (await getStat(join(path,name))) await rmdir(join(path,name));
  }
  await rmdir(path);
}

async function saveJournal(context,journal) {
  await atomicJson(context,join(context.recovery,'journal.json'),journal);
}

async function finishConnection(context,installed,path) {
  const saved = installed.saved;
  if (!saved) return;
  if (!saved.confirmedAt) {
    const result = await requestJson({...context,baseUrl:saved.baseUrl},'complete',saved.apiKey,
      {installationId:saved.installationId});
    try {
      closed(result,['status','confirmedAt']);
      if (result.status !== 'completed' || !validDate(result.confirmedAt)) {
        throw new Error('invalid');
      }
    } catch { throw new InstallError('Confirmation unknown; rerun the same command',5); }
    saved.confirmedAt = result.confirmedAt;
    await atomicJson(context,join(path,PRIVATE),saved);
  }
}

async function discover(context,installed) {
  if (!installed.saved) return undefined;
  try {
    const response = await fetch(installed.saved.baseUrl+'/api/v1/capabilities', {
      redirect:'error',signal:AbortSignal.timeout(15000),
      headers:{Authorization:'Bearer '+installed.saved.apiKey}});
    if (response.status === 401) throw new InstallError('Connection is revoked; reinstall',3);
    if (response.status !== 200) { await response.body?.cancel(); return 'discovery_warning'; }
    const payload = JSON.parse(new TextDecoder('utf-8',{fatal:true})
      .decode(await boundedResponse(response,1024*1024)));
    return Array.isArray(payload.data) ? undefined : 'discovery_warning';
  } catch (error) { if (error instanceof InstallError) throw error; return 'discovery_warning'; }
}

function resultFor(context,installed,status,warning) {
  return {status,connection:installed.saved ? 'confirmed':'not-configured',
    target:context.options.target,path:context.target,docsVersion:installed.config.docsVersion,
    ...(installed.saved ? {keyPrefix:installed.saved.keyPrefix,
      installationId:installed.saved.installationId} : {}),...(warning ? {warning} : {})};
}

async function cleanJournal(context,journal) {
  for (const name of [journal.stage,journal.backup]) {
    const path = join(context.recovery,name);
    if (await getStat(path)) {
      if (name === journal.backup && journal.phase !== 'confirmed') {
        matchArtifacts(await readInstalled(context,path),journal.oldArtifacts);
      }
      await removePackage(context,path,name === journal.backup ? journal.oldArtifacts : undefined);
    }
  }
  await unlink(join(context.recovery,'journal.json'));
}

async function readJournal(context) {
  const path = join(context.recovery,'journal.json');
  const temporary = path+'.tmp';
  if (await getStat(temporary)) {
    const bytes = await readExisting(context.project,temporary,16384);
    try {
      const pending = JSON.parse(bytes);
      if (pending.schemaVersion !== 1 || !ID.test(pending.installationId)) {
        throw new InstallError('Installation conflict: invalid journal intent');
      }
      await rename(temporary,path);
    } catch (error) {
      if (error instanceof InstallError) throw error;
      if (!await getStat(path) && (await readdir(context.recovery))
        .some((name) => name.startsWith('stage-') || name.startsWith('backup-'))) throw error;
      await unlink(temporary);
    }
  }
  if (!await getStat(path)) return null;
  const journal = JSON.parse(await readExisting(context.project,path,16384));
  closed(journal,['schemaVersion','installationId','target','stage','backup','phase','artifacts',
    'oldArtifacts','hasCredentials']);
  if (journal.schemaVersion !== 1 || !ID.test(journal.installationId)
    || typeof journal.hasCredentials!=='boolean'
    || journal.target !== context.options.target
    || journal.stage !== 'stage-'+journal.installationId
    || journal.backup !== 'backup-'+journal.installationId
    || !['staging','prepared','backed-up','promoted','confirmed'].includes(journal.phase)) {
    throw new InstallError('Installation conflict: invalid journal');
  }
  return journal;
}

async function recoverStageIntent(context,journal,stage) {
  if (journal.phase === 'staging' && await getStat(stage)) {
    await verifyTree(context,stage,['SKILL.md','references/api-reference.md','scripts/aragon.mjs',
      'connection.json','.gitignore',PRIVATE]);
    let staged;
    try { staged = await readInstalled(context,stage); } catch { staged = null; }
    if (staged) {
      matchArtifacts(staged,journal.artifacts);
      if (!journal.hasCredentials && staged.saved) throw new InstallError('Recovery mode conflict');
      if (staged.saved && staged.saved.installationId !== journal.installationId) {
        throw new InstallError('Installation conflict: stage identity changed');
      }
      journal.phase = 'prepared'; await saveJournal(context,journal);
    }
  }
}

async function recoverJournal(context,journal) {
  const stage = join(context.recovery,journal.stage);
  const backup = join(context.recovery,journal.backup);
  await recoverConfirmationFile(context,journal);
  await recoverStageIntent(context,journal,stage);
  let installed = await readInstalled(context,context.target);
  const isCurrent = installed?.saved?.installationId === journal.installationId
    || (!installed?.saved && installed && journal.phase === 'confirmed');
  if (!isCurrent && await getStat(stage) && journal.phase !== 'staging') {
    const staged = await readInstalled(context,stage);
    matchArtifacts(staged,journal.artifacts);
    if (staged?.saved && staged.saved.installationId !== journal.installationId) {
      throw new InstallError('Installation conflict: inconsistent stage');
    }
    if (installed) matchArtifacts(installed,journal.oldArtifacts);
    if (installed && !await getStat(backup)) await rename(context.target,backup);
    if (!await getStat(context.target)) await rename(stage,context.target);
    installed = await readInstalled(context,context.target);
  } else if (!isCurrent && journal.phase === 'staging') {
    if (journal.hasCredentials && context.options.ticket?.slice(0,32) !== journal.installationId
      && !context.options.replaceCredentials) {
      throw new InstallError('Pending installation conflict');
    }
    await cleanJournal(context,journal); return null;
  }
  if (!installed && await getStat(backup)) {
    matchArtifacts(await readInstalled(context,backup),journal.oldArtifacts);
    await rename(backup,context.target);
    await cleanJournal(context,journal); return null;
  }
  if (!installed) throw new InstallError('Installation conflict: incomplete recovery');
  matchArtifacts(installed,journal.artifacts);
  try { await finishConnection(context,installed,context.target); }
  catch (error) {
    if (error.exitCode === 3 && await getStat(backup)) {
      matchArtifacts(await readInstalled(context,backup),journal.oldArtifacts);
      if (await getStat(stage)) throw new InstallError('Installation conflict: occupied stage');
      await rename(context.target,stage); await rename(backup,context.target);
      await cleanJournal(context,journal);
      if (context.options.replaceCredentials
        && context.options.ticket?.slice(0,32) !== journal.installationId) return null;
    } else if (error.exitCode === 3 && context.options.replaceCredentials
      && context.options.ticket?.slice(0,32) !== journal.installationId) {
      if (await getStat(stage)) throw new InstallError('Installation conflict: occupied stage');
      await rename(context.target,stage); await cleanJournal(context,journal); return null;
    }
    throw error;
  }
  journal.phase = 'confirmed'; await saveJournal(context,journal);
  await cleanJournal(context,journal);
  return installed;
}

function matchArtifacts(installed,expected) {
  if (!installed || !expected || Object.keys(installed.config.artifactSha256).some((key) =>
    installed.config.artifactSha256[key] !== expected[key])) {
    throw new InstallError('Installation conflict: journal digest mismatch');
  }
}

async function recoverConfirmationFile(context,journal) {
  const temporary = join(context.target,'.local',`.credentials-${journal.installationId}.tmp`);
  if (!await getStat(temporary)) return;
  const bytes = await readExisting(context.project,temporary,4096);
  const config = JSON.parse(await readExisting(context.project,
    join(context.target,'connection.json'),4096));
  let pending;
  try { pending = JSON.parse(bytes); validateSaved(pending,config); }
  catch { await unlink(temporary); return; }
  if (pending.installationId !== journal.installationId || !pending.confirmedAt) {
    throw new InstallError('Installation conflict: invalid confirmation intent');
  }
  await rename(temporary,join(context.target,PRIVATE));
}

async function preflight(context) {
  await checkParents(context.project,context.recovery);
  await checkGit(context,[join(context.target,PRIVATE),context.recovery]);
  if (process.platform === 'win32') {
    try {
      await getSid(); await exec(winTool('icacls.exe'),['/?'],{windowsHide:true,timeout:10000});
    }
    catch { throw new InstallError('Windows credential protection tools unavailable',4); }
  }
}

async function prepareRecovery(context) {
  await createParents(context.project,dirname(context.recovery),[]);
  await privateDirectory(context,context.recovery);
  const ignore = join(context.recovery,'.gitignore');
  const content = Buffer.from('/*\n!/.gitignore\n');
  if (!await getStat(ignore)) await writeNew(context,ignore,content);
  else if (!(await readExisting(context.project,ignore,4096)).equals(content)) {
    throw new InstallError('Recovery ignore conflict',4);
  }
}

async function installManaged(context,bundle) {
  await preflight(context);
  if (context.options.dryRun) {
    if (await getStat(join(context.recovery,'journal.json'))) {
      throw new InstallError('Pending recovery: rerun without --dry-run');
    }
    const installed = await readInstalled(context,context.target);
    assertReplacement(context,installed);
    const files = packageFiles(context,bundle ?? await loadPackage(context.baseUrl,context.lang));
    return {status:'dry-run',connection:'not-configured',target:context.options.target,
      path:context.target,docsVersion:JSON.parse(files['connection.json']).docsVersion};
  }
  await prepareRecovery(context);
  const release = await acquireLock(context);
  try { return await installLocked(context,bundle); }
  finally { await release(); }
}

function assertReplacement(context,installed) {
  if (!installed) return;
  if (installed.saved && (!context.options.ticketStdin
    || (installed.saved.installationId !== context.options.ticket.slice(0,32)
      && !context.options.replaceCredentials))) {
    throw new InstallError('Installation conflict: use explicit credential replacement');
  }
}

async function installLocked(context,bundle) {
  const journal = await readJournal(context);
  if (journal?.hasCredentials && !context.options.ticketStdin) {
    throw new InstallError('Installation conflict: connected recovery requires '
      + 'the original command');
  }
  if (journal) await recoverJournal(context,journal);
  const installed = await readInstalled(context,context.target);
  assertReplacement(context,installed);
  if (installed?.saved && context.options.ticketStdin
    && installed.saved.installationId === context.options.ticket?.slice(0,32)) {
    if (installed.saved.baseUrl !== context.baseUrl) throw new InstallError('Origin conflict');
    await finishConnection(context,installed,context.target);
    return resultFor(context,installed,'unchanged',await discover(context,installed));
  }
  const loaded = bundle ?? await loadPackage(context.baseUrl,context.lang);
  if (!loaded.manifest.runtime) throw new InstallError('Server runtime upgrade required');
  const files = packageFiles(context,loaded);
  if (installed && !context.options.upgrade) {
    await compareExisting(context.project,context.target,files);
    return resultFor(context,installed,'unchanged');
  }
  return replacePackage(context,files,installed);
}

async function prepareStage(context,files,journal) {
  const stage = join(context.recovery,journal.stage);
  await privateDirectory(context,stage);
  for (const name of ['references','scripts']) await mkdir(join(stage,name),{mode:0o700});
  if (context.options.ticketStdin) await privateDirectory(context,join(stage,'.local'));
  for (const [name,bytes] of Object.entries(files).filter(([name]) => name !== 'SKILL.md')) {
    await writeNew(context,join(stage,name),bytes);
  }
  await createParents(context.project,dirname(context.target),[]);
  if ((await lstat(dirname(context.target))).dev !== (await lstat(stage)).dev) {
    throw new InstallError('Recovery and target must share a filesystem');
  }
  if (context.options.ticketStdin) {
    await checkGit(context,[join(stage,PRIVATE),
      join(context.recovery,journal.backup,PRIVATE)],true);
    const response = await requestJson(context,'redeem',context.options.ticket,
      {target:context.options.target,locale:context.lang,baseUrl:context.baseUrl});
    validateRedemption(context,response);
    const saved = {schemaVersion:1,installationId:response.installationId,
      baseUrl:response.baseUrl,apiKey:response.apiKey,keyId:response.keyId,
      keyPrefix:response.keyPrefix,target:response.target,confirmedAt:null};
    await writeNew(context,join(stage,PRIVATE),Buffer.from(JSON.stringify(saved,null,2)+'\n'));
  }
  await writeNew(context,join(stage,'SKILL.md'),files['SKILL.md']);
  await readInstalled(context,stage);
}

function validateRedemption(context,response) {
  closed(response,['installationId','target','locale','baseUrl','apiKey',
    'keyId','keyPrefix','expiresAt']);
  if (response.installationId !== context.options.ticket.slice(0,32)
    || response.target !== context.options.target || response.locale !== context.lang
    || response.baseUrl !== context.baseUrl || !/^ar-[a-f0-9]{32}$/.test(response.apiKey)
    || !ID.test(response.keyId) || response.keyPrefix !== response.apiKey.slice(0,10)
    || !validDate(response.expiresAt) || Date.parse(response.expiresAt) <= Date.now()) {
    throw new InstallError('Invalid redemption response; rerun same command',1);
  }
}

async function replacePackage(context,files,previous) {
  const id = context.options.ticket?.slice(0,32) ?? createHash('sha256')
    .update(String(Date.now())+process.pid).digest('hex').slice(0,32);
  const journal = {schemaVersion:1,installationId:id,target:context.options.target,
    stage:'stage-'+id,backup:'backup-'+id,phase:'staging',
    artifacts:JSON.parse(files['connection.json']).artifactSha256,
    oldArtifacts:previous?.config.artifactSha256 ?? null,
    hasCredentials:!!context.options.ticketStdin};
  await saveJournal(context,journal);
  await prepareStage(context,files,journal);
  journal.phase = 'prepared'; await saveJournal(context,journal);
  const stage = join(context.recovery,journal.stage);
  const backup = join(context.recovery,journal.backup);
  if (await getStat(context.target)) await rename(context.target,backup);
  journal.phase = 'backed-up'; await saveJournal(context,journal);
  try { await rename(stage,context.target); }
  catch (error) {
    if (await getStat(backup)) await rename(backup,context.target);
    throw error;
  }
  journal.phase = 'promoted'; await saveJournal(context,journal);
  if (context.options.ticketStdin) await checkGit(context,[join(context.target,PRIVATE)],true);
  const installed = await recoverJournal(context,journal);
  return resultFor(context,installed,'installed',await discover(context,installed));
}

async function main() {
  try {
    const options = parseOptions(process.argv.slice(2));
    if (options.help) { process.stdout.write(HELP + '\n'); return; }
    if (options.ticketStdin) options.ticket = await readTicketStdin();
    process.stdout.write(JSON.stringify(await installSkill(options)) + '\n');
  } catch (error) {
    const diagnostic = /^[A-Z0-9_]+$/.test(error.code ?? '') ? ` (${error.code})` : '';
    process.stderr.write(`AragonRouter: ${error instanceof InstallError
      ? error.message : 'Installation IO or network failure; rerun safely'+diagnostic}\n`);
    process.exitCode = error instanceof InstallError ? error.exitCode : 1;
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  await main();
}

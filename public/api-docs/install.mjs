#!/usr/bin/env node
import { createHash } from 'node:crypto';
import { lstat, realpath, mkdir, open, rename, unlink, rmdir } from 'node:fs/promises';
import { resolve, relative, isAbsolute, dirname, join } from 'node:path';
import { pathToFileURL } from 'node:url';

const TARGETS = Object.freeze({ codex: '.agents', claude: '.claude',
  cursor: '.cursor', generic: '.aragon' });
const LIMITS = { manifest: 16384, skill: 32768, reference: 262144, connection: 4096 };
const HELP = 'node install.mjs --base-url <origin> --target <codex|claude|cursor|generic> '
  + '[--lang <en|zh-CN>] [--project-dir <directory>] [--dry-run]';

class InstallError extends Error {
  constructor(message, exitCode = 2) {
    super(message);
    this.exitCode = exitCode;
  }
}

/** Parse a closed option set; repeated or unknown flags are errors. */
export function parseOptions(args) {
  const names = { '--base-url': 'baseUrl', '--target': 'target', '--lang': 'lang',
    '--project-dir': 'projectDir', '--dry-run': 'dryRun', '--help': 'help' };
  const options = {};
  for (let index = 0; index < args.length; index += 1) {
    if (!Object.hasOwn(names, args[index])) throw new InstallError('Unknown option');
    const name = names[args[index]];
    if (!name || Object.hasOwn(options, name)) throw new InstallError('Unknown or repeated option');
    if (name === 'dryRun' || name === 'help') options[name] = true;
    else {
      const value = args[++index];
      if (!value || value.startsWith('--')) throw new InstallError('Missing option value');
      options[name] = value;
    }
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
  if (!entry || !entry.isFile() || entry.isSymbolicLink() || entry.size > maximum) {
    throw new InstallError('Installation conflict: missing, linked or oversized file');
  }
  const handle = await open(path, 'r');
  try {
    const opened = await handle.stat();
    if (!opened.isFile() || opened.ino !== entry.ino || opened.dev !== entry.dev) {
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

/** Validate and install two public documents into one fixed project target; never overwrite. */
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
  const { manifest, contents } = await loadPackage(baseUrl, lang);
  const connection = { schemaVersion: 1, baseUrl, locale: lang, docsVersion: manifest.docsVersion,
    artifactSha256: { skill: manifest.artifacts.skill.sha256,
      reference: manifest.artifacts.reference.sha256 } };
  const files = { 'SKILL.md': contents.skill, 'references/api-reference.md': contents.reference,
    'connection.json': Buffer.from(JSON.stringify(connection, null, 2) + '\n') };
  const isExisting = await compareExisting(project, target, files);
  const status = isExisting ? 'unchanged' : options.dryRun ? 'dry-run'
    : await writePackage(project, target, files);
  return { status, target: options.target, path: target, docsVersion: manifest.docsVersion };
}

async function main() {
  try {
    const options = parseOptions(process.argv.slice(2));
    if (options.help) { process.stdout.write(HELP + '\n'); return; }
    process.stdout.write(JSON.stringify(await installSkill(options)) + '\n');
  } catch (error) {
    process.stderr.write(`AragonRouter: ${error.message}\n`);
    process.exitCode = error instanceof InstallError ? error.exitCode : 1;
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  await main();
}

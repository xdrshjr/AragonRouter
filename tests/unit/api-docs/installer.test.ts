import { createHash } from 'node:crypto';
import { createServer, type Server } from 'node:http';
import { mkdtemp, mkdir, readFile, readdir, rm, stat, symlink, writeFile }
  from 'node:fs/promises';
import { resolve } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

const installerPath = resolve('public/api-docs/install.mjs');
const skill = '---\nname: aragon-router-api\ndescription: API access\n'
  + 'metadata:\n  version: "1.0.0"\n---\n';
const reference = '# API reference\n\ndocsVersion: 1.0.0\n';
const targets = { codex: '.agents', claude: '.claude', cursor: '.cursor', generic: '.aragon' };
let project: string;
let server: Server;
let origin: string;
let isCorrupt = false;
let referenceContent = reference;
let manifestPatch: (manifest: Record<string, any>) => void = () => undefined;

function artifact(file: string, path: string, content: string) {
  return { file, path, bytes: Buffer.byteLength(content),
    sha256: createHash('sha256').update(content).digest('hex') };
}

beforeEach(async () => {
  await mkdir('docs/plans/api-invocation-docs/verify', { recursive: true });
  project = await mkdtemp(resolve('docs/plans/api-invocation-docs/verify/installer-'));
  isCorrupt = false;
  referenceContent = reference;
  manifestPatch = () => undefined;
  server = createServer((request, response) => {
    const path = new URL(request.url!, 'http://localhost').pathname;
    const lang = new URL(request.url!, 'http://localhost').searchParams.get('lang');
    if (path === '/api/docs/manifest') {
      response.setHeader('Content-Type', 'application/json');
      const manifest = { schemaVersion: 1, docsVersion: '1.0.0', locale: lang,
        artifacts: {
          skill: artifact('SKILL.md', `/api/docs/skill?lang=${lang}`, skill),
          reference: artifact('references/api-reference.md',
            `/api/docs/reference?lang=${lang}`, referenceContent),
        } };
      manifestPatch(manifest);
      response.end(JSON.stringify(manifest));
    } else {
      response.setHeader('Content-Type', 'text/markdown; charset=utf-8');
      response.end(path.endsWith('skill') ? skill : referenceContent + (isCorrupt ? 'bad' : ''));
    }
  });
  await new Promise<void>((done) => server.listen(0, '127.0.0.1', done));
  const address = server.address();
  if (!address || typeof address === 'string') throw new Error('listener missing');
  origin = `http://127.0.0.1:${address.port}`;
});

afterEach(async () => {
  await new Promise<void>((done) => server.close(() => done()));
  await rm(project, { recursive: true, force: true });
});

async function install(extra: Record<string, unknown> = {}) {
  // The public CLI is also importable without executing its main entry.
  const module = await import(/* @vite-ignore */ installerPath);
  return module.installSkill({ baseUrl: origin, target: 'codex', lang: 'en',
    projectDir: project, ...extra });
}

describe('project-only Skill installer', () => {
  it('accepts connected flags and rejects duplicate or credential argument flags', async () => {
    const module = await import(/* @vite-ignore */ installerPath);
    expect(module.parseOptions(['--ticket-stdin','--upgrade','--replace-credentials']))
      .toMatchObject({ticketStdin:true,upgrade:true,replaceCredentials:true});
    for (const flags of [['--ticket-stdin','--ticket-stdin'],['--api-key','unsafe'],
      ['--replace-credentials']]) expect(() => module.parseOptions(flags)).toThrow();
  });
  it('rejects inherited option names as unknown arguments', async () => {
    const module = await import(/* @vite-ignore */ installerPath);
    for (const flag of ['toString', 'constructor', '__proto__']) {
      expect(() => module.parseOptions(['--base-url', origin, '--target', 'codex', flag, 'x']))
        .toThrow(/option/i);
    }
  });
  it.each(Object.entries(targets))('reuses %s without writes', async (target, root) => {
    expect((await install({ target })).status).toBe('installed');
    const entry = resolve(project, root, 'skills/aragon-router-api/SKILL.md');
    const before = await stat(entry);
    expect(await readFile(entry, 'utf8')).toBe(skill);
    expect((await install({ target })).status).toBe('unchanged');
    expect((await stat(entry)).mtimeMs).toBe(before.mtimeMs);
  });

  it('validates every download before creating directories', async () => {
    isCorrupt = true;
    await expect(install()).rejects.toThrow(/digest|version|摘要/i);
    expect(await readdir(project)).toEqual([]);
  });

  it('compares the entire reference version instead of accepting a version prefix', async () => {
    referenceContent = '# API reference\n\ndocsVersion: 1.0.01\n';
    await expect(install()).rejects.toThrow(/version/i);
    expect(await readdir(project)).toEqual([]);
  });

  it('dry-run validates the package while leaving the project untouched', async () => {
    expect((await install({ dryRun: true })).status).toBe('dry-run');
    expect(await readdir(project)).toEqual([]);
  });

  it('reports conflicts without changing the original installation', async () => {
    await install();
    const entry = resolve(project, '.agents/skills/aragon-router-api/SKILL.md');
    await writeFile(entry, 'owned by user');
    await expect(install()).rejects.toThrow(/conflict/i);
    expect(await readFile(entry, 'utf8')).toBe('owned by user');
  });

  it('rejects credentials, query strings, non-origin URLs and unknown targets', async () => {
    for (const baseUrl of ['https://user:pass@example.com', origin + '/other', origin + '?key=x']) {
      await expect(install({ baseUrl })).rejects.toThrow(/origin/i);
    }
    await expect(install({ target: '../../outside' })).rejects.toThrow(/target/i);
  });

  it('rejects manifest path escapes and oversized artifact declarations', async () => {
    manifestPatch = (manifest) => { manifest.artifacts.skill.file = '../../SKILL.md'; };
    await expect(install()).rejects.toThrow(/artifact/i);
    manifestPatch = (manifest) => { manifest.artifacts.reference.bytes = 300000; };
    await expect(install()).rejects.toThrow(/artifact/i);
    expect(await readdir(project)).toEqual([]);
  });

  it('refuses real junction parents and linked existing documents', async () => {
    const outside = resolve(project, 'outside');
    await mkdir(outside);
    await symlink(outside, resolve(project, '.agents'), 'junction');
    await expect(install()).rejects.toThrow(/conflict/i);
    expect(await readdir(outside)).toEqual([]);
  });

  it('refuses oversized or partial installations without altering them', async () => {
    const target = resolve(project, '.agents/skills/aragon-router-api');
    await mkdir(target, { recursive: true });
    await writeFile(resolve(target, 'SKILL.md'), 'x'.repeat(40000));
    await expect(install()).rejects.toThrow(/conflict/i);
    expect((await stat(resolve(target, 'SKILL.md'))).size).toBe(40000);
  });
});

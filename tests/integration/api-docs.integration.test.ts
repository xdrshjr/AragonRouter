import { createServer, type Server } from 'node:http';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { mkdir, mkdtemp, readFile, readdir, rm, writeFile } from 'node:fs/promises';
import { dirname, resolve } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import * as referenceRoute from '@/app/api/docs/reference/route';
import * as skillRoute from '@/app/api/docs/skill/route';
import * as manifestRoute from '@/app/api/docs/manifest/route';
import * as runtimeRoute from '@/app/api/docs/runtime/route';
import * as imagesRoute from '@/app/api/v1/media/images/generations/route';
import * as videosRoute from '@/app/api/v1/media/videos/generations/route';
import * as speechRoute from '@/app/api/v1/media/audio/speech/route';
import * as imageSearchRoute from '@/app/api/v1/media/search/images/route';
import * as videoSearchRoute from '@/app/api/v1/media/search/videos/route';
import * as soundSearchRoute from '@/app/api/v1/media/search/sounds/route';
import * as jobRoute from '@/app/api/v1/media/jobs/[id]/route';
import * as assetRoute from '@/app/api/v1/media/assets/[id]/route';
import { getDocOperations } from '@/shared/api-docs/catalog';
import { renderReferenceMarkdown } from '@/shared/api-docs/markdown';
import { buildDocSnippet } from '@/shared/api-docs/snippets';
import { buildSkillInstallCommand } from '@/shared/api-docs/install-command';
import type { DocExample } from '@/shared/api-docs/types';
import { createMember, provisionUpstream, send, useMediaWorld } from './media-harness';

const run = promisify(execFile);

describe('public documentation over real HTTP and the real installer CLI', () => {
  let server: Server;
  let origin: string;
  let project: string;
  beforeAll(async () => {
    await mkdir('docs/plans/api-invocation-docs/verify', { recursive: true });
    project = await mkdtemp(resolve('docs/plans/api-invocation-docs/verify/http-install-'));
    server = createServer(async (request, response) => {
      const url = new URL(request.url!, origin);
      if (url.pathname === '/api-docs/install.mjs') {
        response.writeHead(200, { 'Content-Type': 'text/javascript' });
        response.end(await readFile('public/api-docs/install.mjs'));
        return;
      }
      const handlers: Record<string, (request: Request) => Response | Promise<Response>> = {
        '/api/docs/reference': referenceRoute.GET,
        '/api/docs/skill': skillRoute.GET,
        '/api/docs/manifest': manifestRoute.GET,
        '/api/docs/runtime': runtimeRoute.GET,
      };
      const handler = handlers[url.pathname];
      if (!handler) { response.writeHead(404); response.end(); return; }
      const result = await handler(new Request(url, { headers: request.headers as HeadersInit }));
      response.writeHead(result.status, Object.fromEntries(result.headers));
      response.end(Buffer.from(await result.arrayBuffer()));
    });
    await new Promise<void>((done) => server.listen(0, '127.0.0.1', done));
    const address = server.address();
    if (!address || typeof address === 'string') throw new Error('Missing listener');
    origin = `http://127.0.0.1:${address.port}`;
  });
  afterAll(async () => {
    await new Promise<void>((done) => server.close(() => done()));
    await rm(project, { recursive: true, force: true });
  });

  it('returns identical public bytes for anonymous and credentialed requests', async () => {
    for (const lang of ['en', 'zh-CN'] as const) {
      const url = `${origin}/api/docs/reference?lang=${lang}`;
      const anonymous = await fetch(url);
      expect(anonymous.status).toBe(200);
      expect(anonymous.headers.get('cache-control')).toContain('no-store');
      expect(await anonymous.text()).toBe(renderReferenceMarkdown(lang));
      const credentialed = await fetch(url, { headers: {
        Cookie: 'aragon_session=not-a-session', Authorization: 'Bearer ar-not-a-key',
      } });
      expect(await credentialed.text()).toBe(renderReferenceMarkdown(lang));
    }
    expect((await fetch(`${origin}/api/docs/manifest?lang=invalid`)).status).toBe(400);
  });

  it('installs a verified UTF-8 package and reports unchanged on a second run', async () => {
    const args = [resolve('public/api-docs/install.mjs'), '--base-url', origin,
      '--target', 'generic', '--lang', 'zh-CN', '--project-dir', project];
    const first = await run(process.execPath, args);
    expect(JSON.parse(first.stdout).status).toBe('installed');
    const entry = resolve(project, '.aragon/skills/aragon-router-api');
    expect(await readFile(resolve(entry, 'references/api-reference.md'), 'utf8'))
      .toBe(renderReferenceMarkdown('zh-CN'));
    const connection = JSON.parse(await readFile(resolve(entry, 'connection.json'), 'utf8'));
    expect(connection.baseUrl).toBe(origin);
    expect(Object.keys(connection)).not.toContain('apiKey');
    expect(JSON.parse((await run(process.execPath, args)).stdout).status).toBe('unchanged');
  });

  it('executes the copied PowerShell install command and cleans its unique temporary directory',
    async () => {
      const temporaryRoot = resolve(project, 'command-temporary');
      await mkdir(temporaryRoot);
      const script = resolve(project, 'install-command.ps1');
      await writeFile(script, '\ufeff'
        + buildSkillInstallCommand('codex', 'powershell', 'en', origin));
      const output = await run('powershell.exe', ['-NoProfile', '-ExecutionPolicy', 'Bypass',
        '-File', script], { cwd: project, timeout: 20000,
        env: { ...process.env, TEMP: temporaryRoot, TMP: temporaryRoot } });
      expect(JSON.parse(output.stdout).status).toBe('installed');
      expect(await readdir(temporaryRoot)).toEqual([]);
      expect(await readFile(resolve(project, '.agents/skills/aragon-router-api/SKILL.md'), 'utf8'))
        .toContain('name: aragon-router-api');
    });

  it('executes the copied POSIX install command with download-before-execution', async () => {
    const shell = process.platform === 'win32'
      ? resolve(dirname((await run('where.exe', ['git'])).stdout.trim().split(/\r?\n/)[0]!),
        '../bin/bash.exe') : '/bin/sh';
    const temporaryRoot = resolve(project, 'posix-temporary');
    await mkdir(temporaryRoot);
    const script = resolve(project, 'install-command.sh');
    await writeFile(script, buildSkillInstallCommand('cursor', 'posix', 'en', origin));
    const output = await run(shell, [script.replace(/\\/g, '/')], {
      cwd: project, timeout: 20000, env: { ...process.env, TMPDIR: temporaryRoot },
    });
    expect(JSON.parse(output.stdout).status).toBe('installed');
    expect(await readdir(temporaryRoot)).toEqual([]);
    expect(await readFile(resolve(project, '.cursor/skills/aragon-router-api/SKILL.md'), 'utf8'))
      .toContain('name: aragon-router-api');
  });
});

describe('generated Node and Windows PowerShell clients are executable', () => {
  let server: Server;
  let origin: string;
  let project: string;
  let example: DocExample;
  let mode = 'normal';
  const received: { path: string; body: unknown; headers: Record<string, unknown> }[] = [];
  beforeAll(async () => {
    project = await mkdtemp(resolve('docs/plans/api-invocation-docs/verify/snippets-'));
    server = createServer(async (request, response) => {
      const chunks = [];
      for await (const chunk of request) chunks.push(chunk);
      received.push({ path: request.url!, headers: request.headers,
        body: chunks.length ? JSON.parse(Buffer.concat(chunks).toString('utf8')) : null });
      if (mode === 'redirect') {
        response.writeHead(302, { Location: '/redirect-target' }); response.end(); return;
      }
      const mime = example.responseContentTypes?.[0] ?? 'application/json';
      response.writeHead(example.successStatuses[0]!, { 'Content-Type': mime });
      if (example.responseKind === 'binary') { response.end(Buffer.from([1, 2, 3, 4])); return; }
      if (example.responseKind === 'sse') {
        const text = mode === 'truncated'
          ? 'data: {"choices":[{"delta":{"content":"part"}}]}\n\n'
          : example.responseText!;
        const bytes = Buffer.from(text);
        response.write(bytes.subarray(0, 11));
        setTimeout(() => response.end(bytes.subarray(11)), 5);
      } else {
        const payload = mode === 'poll-short' ? { data: { job: {
          id: 'job-fixture', status: 'queued', deadlineAt: Date.now() - 59000, error: null,
        } } } : example.responseExample ?? {};
        response.end(JSON.stringify(payload));
      }
    });
    await new Promise<void>((done) => server.listen(0, '127.0.0.1', done));
    const address = server.address();
    if (!address || typeof address === 'string') throw new Error('Missing listener');
    origin = `http://127.0.0.1:${address.port}`;
  });
  afterAll(async () => {
    await new Promise<void>((done) => server.close(() => done()));
    await rm(project, { recursive: true, force: true });
  });

  async function execute(language: 'node' | 'powershell', fixture: DocExample) {
    example = fixture;
    const script = resolve(project, language === 'node' ? 'request.mjs' : 'request.ps1');
    const code = buildDocSnippet(fixture, language, origin);
    await writeFile(script, (language === 'powershell' ? '\ufeff' : '') + code, 'utf8');
    const executable = language === 'node' ? process.execPath : 'powershell.exe';
    const args = language === 'node' ? [script]
      : ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', script];
    try {
      return await run(executable, args, { cwd: project, timeout: 15000, env: {
        ...process.env, ARAGON_API_KEY: 'ar-fixture-only', ARAGON_JOB_ID: 'job-fixture',
        ARAGON_ASSET_ID: 'asset-fixture',
      } });
    } catch (error) {
      const failure = error as Error & { stderr?: string; stdout?: string };
      throw new Error(`${failure.message}\n${failure.stderr ?? ''}\n${failure.stdout ?? ''}`);
    }
  }

  it.each(['node', 'powershell'] as const)('%s sends UTF-8 and both LLM protocol headers',
    async (language) => {
      mode = 'normal';
      for (const id of ['openai-chat', 'anthropic-messages']) {
        const original = getDocOperations().find((operation) => operation.id === id)!.examples[0]!;
        const fixture = { ...original, body: { ...original.body,
          messages: [{ role: 'user', content: '\u4f60\u597d' }] } };
        const output = await execute(language, fixture);
        expect(output.stdout).toContain('Hello');
        expect(received.at(-1)!.body).toEqual(fixture.body);
        if (id === 'anthropic-messages') {
          expect(received.at(-1)!.headers['anthropic-version']).toBe('2023-06-01');
        }
      }
    });

  it.each(['node', 'powershell'] as const)('%s consumes split SSE and detects truncation',
    async (language) => {
      for (const id of ['openai-chat', 'anthropic-messages']) {
        const fixture = getDocOperations().find((operation) => operation.id === id)!
          .examples.find((entry) => entry.responseKind === 'sse')!;
        mode = 'normal';
        expect((await execute(language, fixture)).stdout).toContain('Hello');
        mode = 'truncated';
        await expect(execute(language, fixture)).rejects.toThrow();
      }
    });

  it.each(['node', 'powershell'] as const)('%s preserves binary bytes and refuses redirects',
    async (language) => {
      mode = 'normal';
      const fixture = getDocOperations().find((operation) => operation.id === 'get-asset')!
        .examples[0]!;
      await execute(language, fixture);
      expect(await readFile(resolve(project, 'aragon-asset.bin')))
        .toEqual(Buffer.from([1, 2, 3, 4]));
      mode = 'redirect';
      const before = received.length;
      await expect(execute(language, fixture)).rejects.toThrow();
      expect(received.length).toBe(before + 1);
      expect(await readFile(resolve(project, 'aragon-asset.bin')))
        .toEqual(Buffer.from([1, 2, 3, 4]));
    });

  it.each(['node', 'powershell'] as const)('%s polls an existing task within its remaining budget',
    async (language) => {
      const fixture = getDocOperations().find((operation) => operation.id === 'get-job')!
        .examples.find((entry) => entry.workflowKind === 'video-poll')!;
      mode = 'normal';
      const before = received.length;
      expect((await execute(language, fixture)).stdout).toContain('ARAGON_JOB_ID=job-fixture');
      expect(received.length).toBe(before + 1);
      mode = 'poll-short';
      const started = Date.now();
      await expect(execute(language, fixture)).rejects.toThrow();
      expect(Date.now() - started).toBeLessThan(10000);
      expect(received.at(-1)!.path).toBe('/api/v1/media/jobs/job-fixture');
    });
});

describe('documented media requests against the existing upstream stub', () => {
  const world = useMediaWorld();
  const operations = getDocOperations();
  const cases = [
    ['image-generation', 'image', imagesRoute.POST],
    ['video-generation', 'video', videosRoute.POST],
    ['speech', 'speech', speechRoute.POST],
    ['images-search', 'photos', imageSearchRoute.POST],
    ['videos-search', 'clips', videoSearchRoute.POST],
    ['sounds-search', 'sounds', soundSearchRoute.POST],
  ] as const;
  it.each(cases)('accepts the published %s request', async (id, kind, handler) => {
    await provisionUpstream(world, kind);
    const member = await createMember(`docs-${kind}`);
    const operation = operations.find((candidate) => candidate.id === id)!;
    const example = operation.examples[0]!;
    const reply = await send(handler, 'POST', operation.path,
      { as: member.apiKey, body: example.body });
    expect(reply.status, reply.text).toBe(example.successStatuses[0]);
    expect(reply.headers.get('content-type')).toContain('application/json');
    const payload = reply.data<Record<string, any>>();
    if (id === 'video-generation') {
      const job = payload.job;
      const read = await send(jobRoute.GET, 'GET', `/api/v1/media/jobs/${job.id}`,
        { as: member.apiKey, params: { id: job.id } });
      expect(read.status, read.text).toBe(200);
      expect(read.data<{ job: { id: string } }>().job.id).toBe(job.id);
    }
    const asset = payload.asset ?? payload.assets?.[0];
    if (asset) {
      const download = await send(assetRoute.GET, 'GET', asset.url,
        { as: member.apiKey, params: { id: asset.id } });
      expect(download.status).toBe(200);
      expect(download.bytes.length).toBeGreaterThan(0);
    }
    if (id.endsWith('-search')) {
      expect(payload.items.length).toBeGreaterThan(0);
      expect(payload.attribution.text).toBeTruthy();
    }
  });
});

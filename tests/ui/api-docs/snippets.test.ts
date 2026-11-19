import { createServer, type RequestListener, type Server } from 'node:http';
import { createServer as createTcpServer } from 'node:net';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { buildDocSnippet, SNIPPET_LANGUAGES } from '@/shared/api-docs/snippets';
import { getDocOperations } from '@/shared/api-docs/catalog';
import type { DocExample } from '@/shared/api-docs/types';

const execute = promisify(execFile);
const directories: string[] = [];
const servers: Server[] = [];

afterEach(async () => {
  for (const server of servers.splice(0)) {
    await new Promise<void>((done) => server.close(() => done()));
  }
  for (const directory of directories.splice(0)) {
    await rm(directory, { recursive: true, force: true });
  }
});

async function createProject(): Promise<string> {
  const directory = await mkdtemp(join(process.cwd(), '.agentmesh/docs-snippets-'));
  directories.push(directory);
  return directory;
}

async function startServer(handler: RequestListener): Promise<string> {
  const server = createServer(handler);
  servers.push(server);
  await new Promise<void>((done) => server.listen(0, '127.0.0.1', done));
  const address = server.address();
  if (!address || typeof address === 'string') throw new Error('Missing fixture port');
  return `http://127.0.0.1:${address.port}`;
}

async function executeNode(
  example: DocExample, origin: string, directory: string,
  environment: Record<string, string> = {},
) {
  const file = join(directory, 'example.mjs');
  await writeFile(file, buildDocSnippet(example, 'node', origin), 'utf8');
  return execute(process.execPath, [file], { cwd: directory,
    env: { ...process.env, ARAGON_API_KEY: 'test-key', ARAGON_JOB_ID: 'existing-job',
      ARAGON_ASSET_ID: 'existing-asset', ...environment }, timeout: 5000 });
}

const STREAM_LANGUAGES = ['node', 'python',
  ...(process.platform === 'win32' ? ['powershell'] : [])] as const;

async function executeStream(language: string, origin: string, directory: string) {
  const example = getDocOperations().find((operation) => operation.id === 'openai-chat')!
    .examples.find((entry) => entry.responseKind === 'sse')!;
  if (language === 'node') return executeNode(example, origin, directory);
  const isPowerShell = language === 'powershell';
  const file = join(directory, isPowerShell ? 'stream.ps1' : 'stream.py');
  await writeFile(file, (isPowerShell ? '\ufeff' : '') +
    buildDocSnippet(example, isPowerShell ? 'powershell' : 'python', origin), 'utf8');
  return execute(isPowerShell ? 'powershell.exe' : 'python',
    isPowerShell ? ['-NoProfile', '-File', file] : [file], { cwd: directory, timeout: 5000,
      env: { ...process.env, ARAGON_API_KEY: 'test-key', PYTHONIOENCODING: 'utf-8' } });
}

describe('executable public request examples', () => {
  it.each(STREAM_LANGUAGES.flatMap((language) => [
    { language, lineEnding: 'CR', suffix: '' },
    { language, lineEnding: 'CRLF', suffix: '\n' },
  ]))('parses $language SSE with fragmented $lineEnding boundaries',
    async ({ language, suffix }) => {
      const origin = await startServer((_request, response) => {
        response.setHeader('Content-Type', 'text/event-stream; charset=utf-8');
        const chunks = ['data: {"choices":[', 'data: {"delta":{"content":"hello"}}]}',
          '', 'data: [DONE]', ''].flatMap((line) => [line, '\r', suffix]);
        const timer = setInterval(() => {
          const chunk = chunks.shift();
          if (chunk === undefined) { clearInterval(timer); response.end(); }
          else response.write(chunk);
        }, 5);
        response.on('close', () => clearInterval(timer));
      });
      expect((await executeStream(language, origin, await createProject())).stdout)
        .toContain('hello');
    });

  it.each(STREAM_LANGUAGES)('rejects %s OpenAI error frames and retains earlier output',
    async (language) => {
      const origin = await startServer((_request, response) => {
        response.setHeader('Content-Type', 'text/event-stream; charset=utf-8');
        response.end('data: {"choices":[{"delta":{"content":"partial"}}]}\n\n' +
          'data: {"error":{"message":"generation failed","type":"server_error"}}\n\n' +
          'data: [DONE]\n\n');
      });
      const result = await executeStream(language, origin, await createProject())
        .then(() => null, (error: Error & { stdout?: string; stderr?: string }) => error);
      expect(result).not.toBeNull();
      expect(result?.stdout).toContain('partial');
      expect(result?.stderr).toContain('generation failed');
    });

  it('uses matching payloads, UTF-8, strict responses and no redirects in all languages', () => {
    for (const operation of getDocOperations()) {
      for (const example of operation.examples) {
        for (const language of SNIPPET_LANGUAGES) {
          const source = buildDocSnippet(example, language, 'https://router.example');
          expect(source).toContain('ARAGON_API_KEY');
          expect(source).not.toContain('--location');
          expect(source).not.toContain('ar-live-');
          if (language === 'node') expect(source).toContain('redirect: "error"');
          if (language === 'python') expect(source).toContain('allow_redirects=False');
          if (language === 'powershell') {
            expect(source.includes('MaximumRedirection') || source.includes('AllowAutoRedirect'))
              .toBe(true);
            if (example.body) expect(source).toContain('UTF8.GetBytes');
          }
        }
      }
    }
  });

  it('refuses unregistered paths, header injection and unsafe origins', () => {
    const example = getDocOperations()[0]!.examples[0]!;
    expect(() => buildDocSnippet({ ...example, path: '/api/admin/settings' }, 'node')).toThrow();
    expect(() => buildDocSnippet({ ...example, headers: { Accept: 'json\r\nX: bad' } }, 'curl'))
      .toThrow();
    for (const origin of ['https://a.example/dir', 'https://u:p@a.example',
      'https://a.example?key=1', 'https://a.example/$(touch stolen)', 'https://a.example:99999']) {
      expect(() => buildDocSnippet(example, 'node', origin)).toThrow();
    }
    expect(buildDocSnippet(example, 'node')).toContain('process.env.ARAGON_BASE_URL');
  });

  it('generates syntactically valid Python, JavaScript and Windows PowerShell programs',
    async () => {
    const directory = await createProject();
    const examples = getDocOperations().flatMap((operation) => operation.examples);
    for (const example of examples) {
      await writeFile(join(directory, example.id + '.py'),
        buildDocSnippet(example, 'python'), 'utf8');
      await writeFile(join(directory, example.id + '.mjs'),
        buildDocSnippet(example, 'node'), 'utf8');
      await writeFile(join(directory, example.id + '.ps1'),
        '\ufeff' + buildDocSnippet(example, 'powershell'), 'utf8');
    }
    await execute('python', ['-c', 'import ast,pathlib,sys; ' +
      '[ast.parse(p.read_text(encoding="utf-8"), filename=str(p)) ' +
      'for p in pathlib.Path(sys.argv[1]).glob("*.py")]', directory]);
    const nodeParser = 'import {readdir,readFile} from "node:fs/promises"; ' +
      'import {join} from "node:path"; import {SourceTextModule} from "node:vm"; ' +
      'for(const file of await readdir(process.argv[1])) ' +
      'if(file.endsWith(".mjs")) new SourceTextModule(' +
      'await readFile(join(process.argv[1],file),"utf8"),{identifier:file});';
    await execute(process.execPath, ['--experimental-vm-modules', '--input-type=module',
      '-e', nodeParser, directory]);
    if (process.platform === 'win32') {
      const check = [
        '$ErrorActionPreference = "Stop"',
        `Get-ChildItem -LiteralPath '${directory.replace(/'/g, "''")}' -Filter '*.ps1' |`,
        '  ForEach-Object {', '    $tokens = $null; $parseErrors = $null',
        '    [void][Management.Automation.Language.Parser]::ParseFile(',
        '      $_.FullName, [ref]$tokens, [ref]$parseErrors)',
        '    if ($parseErrors.Count -gt 0) { throw ($parseErrors | Out-String) }', '  }',
      ].join('\n');
      await execute('powershell.exe', ['-NoProfile', '-EncodedCommand',
        Buffer.from(check, 'utf16le').toString('base64')]);
    }
  });

  it('executes a Unicode JSON body and encodes a resource id as one segment', async () => {
    const captured: { path?: string; body?: unknown; key?: string } = {};
    const origin = await startServer(async (request, response) => {
      captured.path = request.url;
      captured.key = request.headers.authorization;
      const chunks: Buffer[] = [];
      for await (const chunk of request) chunks.push(Buffer.from(chunk));
      captured.body = chunks.length
        ? JSON.parse(Buffer.concat(chunks).toString('utf8')) : undefined;
      response.setHeader('Content-Type', 'application/json');
      response.end(JSON.stringify({ data: { assets: [], failed: 0 } }));
    });
    const example = getDocOperations().find((operation) => operation.id === 'image-generation')!
      .examples[0]!;
    const body = { prompt: '中文 café `$(ignore)` "quote"', count: 1 };
    await executeNode({ ...example, body }, origin, await createProject());
    expect(captured).toEqual({ path: example.path, body, key: 'Bearer test-key' });
    const job = getDocOperations().find((operation) => operation.id === 'get-job')!.examples[0]!;
    const jobId = 'job/中文?query#fragment';
    await executeNode(job, origin, await createProject(), { ARAGON_JOB_ID: jobId });
    expect(captured.path).toBe('/api/v1/media/jobs/' + encodeURIComponent(jobId));
  });

  it('refuses redirects before another origin can receive the gateway key', async () => {
    let redirectedCalls = 0;
    const otherOrigin = await startServer((_request, response) => {
      redirectedCalls += 1;
      response.end('unexpected');
    });
    const origin = await startServer((_request, response) => {
      response.writeHead(302, { Location: otherOrigin + '/stolen' });
      response.end();
    });
    const example = getDocOperations()[0]!.examples[0]!;
    await expect(executeNode(example, origin, await createProject())).rejects.toThrow();
    expect(redirectedCalls).toBe(0);
  });

  it('parses fragmented CRLF SSE and detects missing terminal markers', async () => {
    let complete = true;
    const origin = await startServer((_request, response) => {
      response.setHeader('Content-Type', 'text/event-stream; charset=utf-8');
      const event = Buffer.from('data: {"choices":[\r\ndata: {"delta":{"content":"中文"}}]}\r\n\r\n');
      response.write(event.subarray(0, event.length - 8));
      response.write(event.subarray(event.length - 8, event.length - 5));
      response.write(event.subarray(event.length - 5));
      response.end(complete ? 'data: [DONE]\r\n\r\n' : '');
    });
    const example = getDocOperations().find((operation) => operation.id === 'openai-chat')!
      .examples.find((entry) => entry.responseKind === 'sse')!;
    const directory = await createProject();
    expect((await executeNode(example, origin, directory)).stdout).toContain('中文');
    const pythonFile = join(directory, 'stream.py');
    await writeFile(pythonFile, buildDocSnippet(example, 'python', origin), 'utf8');
    const pythonOptions = { cwd: directory, timeout: 5000,
      env: { ...process.env, ARAGON_API_KEY: 'test-key', PYTHONIOENCODING: 'utf-8' } };
    expect((await execute('python', [pythonFile], pythonOptions)).stdout).toContain('中文');
    complete = false;
    await expect(executeNode(example, origin, directory)).rejects.toThrow('terminal marker');
    await expect(execute('python', [pythonFile], pythonOptions)).rejects.toThrow('terminal marker');
  });

  it('preserves an existing binary target on a JSON error and publishes only validated bytes',
    async () => {
      let isAudio = false;
      const origin = await startServer((_request, response) => {
        response.setHeader('Content-Type', isAudio ? 'audio/mpeg' : 'application/json');
        response.end(isAudio ? Buffer.from([73, 68, 51, 1, 2]) : '{"error":{"code":"bad"}}');
      });
      const example = getDocOperations().find((operation) => operation.id === 'speech')!
        .examples.find((entry) => entry.responseKind === 'binary')!;
      const directory = await createProject();
      const target = join(directory, 'aragon-output.mp3');
      await writeFile(target, 'original');
      await expect(executeNode(example, origin, directory)).rejects.toThrow('Content-Type');
      expect(await readFile(target, 'utf8')).toBe('original');
      isAudio = true;
      await executeNode(example, origin, directory);
      expect([...await readFile(target)]).toEqual([73, 68, 51, 1, 2]);
    });

  it('polls an existing terminal task once and never submits a generation', async () => {
    const calls: string[] = [];
    const origin = await startServer((request, response) => {
      calls.push(`${request.method} ${request.url}`);
      response.setHeader('Content-Type', 'application/json');
      response.end(JSON.stringify({ data: { job: { id: 'existing-job', status: 'failed',
        deadlineAt: Date.now() + 1000, error: { code: 'submission_unknown' }, asset: null } } }));
    });
    const example = getDocOperations().find((operation) => operation.id === 'get-job')!
      .examples.find((entry) => entry.workflowKind === 'video-poll')!;
    expect((await executeNode(example, origin, await createProject())).stdout)
      .toContain('ARAGON_JOB_ID=existing-job');
    expect(calls).toEqual(['GET /api/v1/media/jobs/existing-job']);
  });

  it('resets consecutive read failures after a valid 429 response', async () => {
    const statuses = [502, 502, 502, 502, 429, 502, 200];
    const calls: string[] = [];
    const origin = await startServer((request, response) => {
      const status = statuses[calls.length] ?? 500;
      calls.push(request.method!);
      response.writeHead(status, { 'Content-Type': 'application/json', 'Retry-After': '0' });
      response.end(JSON.stringify({ data: { job: { id: 'existing-job', status: 'failed',
        deadlineAt: Date.now() + 10000, error: null, asset: null } } }));
    });
    const example = getDocOperations().find((operation) => operation.id === 'get-job')!
      .examples.find((entry) => entry.workflowKind === 'video-poll')!;
    const directory = await createProject();
    const file = join(directory, 'read-failures.mjs');
    const source = buildDocSnippet(example, 'node', origin).replace('gap = 2000', 'gap = 1');
    await writeFile(file, source, 'utf8');
    const result = await execute(process.execPath, [file], { cwd: directory, timeout: 5000,
      env: { ...process.env, ARAGON_API_KEY: 'test-key', ARAGON_JOB_ID: 'existing-job' } });
    expect(result.stdout).toContain('ARAGON_JOB_ID=existing-job');
    expect(calls).toEqual(Array.from({ length: 7 }, () => 'GET'));
  });

  it('enforces an absolute Python SSE deadline even while response headers keep trickling',
    async () => {
      let received = 0;
      const server = createTcpServer((socket) => {
        socket.once('data', () => {
          received += 1;
          socket.write('HTTP/1.1 200 OK\r\nX-Slow: ');
          const timer = setInterval(() => socket.write('x'), 25);
          socket.on('close', () => clearInterval(timer));
        });
        socket.on('error', () => undefined);
      });
      await new Promise<void>((done) => server.listen(0, '127.0.0.1', done));
      const address = server.address();
      if (!address || typeof address === 'string') throw new Error('Missing fixture port');
      const example = getDocOperations().find((operation) => operation.id === 'openai-chat')!
        .examples.find((entry) => entry.responseKind === 'sse')!;
      const directory = await createProject();
      const file = join(directory, 'bounded-stream.py');
      const source = buildDocSnippet(example, 'python', `http://127.0.0.1:${address.port}`)
        .replace('SSE_TOTAL_SECONDS = 600', 'SSE_TOTAL_SECONDS = 3')
        .replace('deadline = time.monotonic() + 600', 'deadline = time.monotonic() + 2');
      await writeFile(file, source, 'utf8');
      try {
        const result = await execute('python', [file], { cwd: directory, timeout: 9000,
          env: { ...process.env, ARAGON_API_KEY: 'test-key' } })
          .then(() => null, (error: Error & { killed?: boolean; stderr?: string }) => error);
        expect(result).not.toBeNull();
        expect(result?.killed).not.toBe(true);
        expect(result?.stderr).toContain('SSE total budget exceeded');
        expect(received).toBeGreaterThan(0);
      } finally { await new Promise<void>((done) => server.close(() => done())); }
    });

  it('enforces an absolute Python poll request deadline for a slow-drip body', async () => {
    const methods: string[] = [];
    const origin = await startServer((request, response) => {
      methods.push(request.method!);
      response.writeHead(200, { 'Content-Type': 'application/json', 'Content-Length': '100000' });
      response.write('{"data":');
      const timer = setInterval(() => response.write(' '), 25);
      response.on('close', () => clearInterval(timer));
    });
    const example = getDocOperations().find((operation) => operation.id === 'get-job')!
      .examples.find((entry) => entry.workflowKind === 'video-poll')!;
    const directory = await createProject();
    const file = join(directory, 'bounded-poll.py');
    const source = buildDocSnippet(example, 'python', origin)
      .replace('POLL_REQUEST_SECONDS = 30', 'POLL_REQUEST_SECONDS = 3')
      .replace('POLL_TOTAL_SECONDS = 121 * 60', 'POLL_TOTAL_SECONDS = 4')
      .replace('deadline = time.monotonic() + 121 * 60', 'deadline = time.monotonic() + 2')
      .replace('timeout = min(30, remaining())', 'timeout = min(1, remaining())');
    await writeFile(file, source, 'utf8');
    const result = await execute('python', [file], { cwd: directory, timeout: 9000,
      env: { ...process.env, ARAGON_API_KEY: 'test-key', ARAGON_JOB_ID: 'existing-job' } })
      .then(() => null,
        (error: Error & { killed?: boolean; stderr?: string; stdout?: string }) => error);
    expect(result).not.toBeNull();
    expect(result?.killed).not.toBe(true);
    expect(result?.stderr).toContain('Polling budget exhausted');
    expect(result?.stdout).toContain('ARAGON_JOB_ID=existing-job');
    expect(methods).toEqual(['GET']);
  });

  it.runIf(process.platform === 'win32')(
    'enforces an absolute Windows PowerShell poll deadline for a slow-drip body', async () => {
      const methods: string[] = [];
      const origin = await startServer((request, response) => {
        methods.push(request.method!);
        response.writeHead(200, { 'Content-Type': 'application/json', 'Content-Length': '100000' });
        response.write('{"data":');
        const timer = setInterval(() => response.write(' '), 25);
        response.on('close', () => clearInterval(timer));
      });
      const example = getDocOperations().find((operation) => operation.id === 'get-job')!
        .examples.find((entry) => entry.workflowKind === 'video-poll')!;
      const directory = await createProject();
      const file = join(directory, 'bounded-poll.ps1');
      const source = buildDocSnippet(example, 'powershell', origin)
        .replace('$deadline = 121 * 60000', '$deadline = 2000')
        .replaceAll('[Math]::Min(30000,$remaining)', '[Math]::Min(1000,$remaining)');
      await writeFile(file, '\ufeff' + source, 'utf8');
      const result = await execute('powershell.exe', ['-NoProfile', '-File', file], {
        cwd: directory, timeout: 9000,
        env: { ...process.env, ARAGON_API_KEY: 'test-key', ARAGON_JOB_ID: 'existing-job' },
      }).then(() => null,
        (error: Error & { killed?: boolean; stderr?: string; stdout?: string }) => error);
      expect(result).not.toBeNull();
      expect(result?.killed).not.toBe(true);
      expect(result?.stderr).toContain('Polling budget exhausted');
      expect(result?.stdout).toContain('ARAGON_JOB_ID=existing-job');
      expect(methods).toEqual(['GET']);
    });
});

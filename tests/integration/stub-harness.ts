import { spawn } from 'node:child_process';
import type { ChildProcess } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { createServer } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

/**
 * Shared harness for the integration suites: boot the repository stub upstream the
 * exact way `scripts/test-api.ps1` boots it (same file, same stdout contract) and
 * talk to it over real loopback sockets.
 */

export const STUB_SCRIPT_PATH = fileURLToPath(new URL('./stub-upstream.mjs', import.meta.url));

/** Credentials the stub treats as "provider credentials" (never `ar-...`). */
export const STUB_ANTHROPIC_KEY = 'stub-anthropic-upstream-credential';
export const STUB_OPENAI_KEY = 'stub-openai-upstream-credential';

export interface StubRecord {
  method: string;
  path: string;
  at: string;
  authKind: string;
  apiKeyValue: string;
  authorizationValue: string;
  credentialLeak: boolean;
  anthropicVersion: string;
  accept: string;
  contentType: string;
  stream: boolean;
  model: string | null;
}

export interface StubState {
  count: number;
  requests: StubRecord[];
}

export interface StubHandle {
  port: number;
  baseUrl: string;
  child: ChildProcess;
  /** Raw stdout lines: the contract with `scripts/test-api.ps1` is "first line is the port". */
  stdoutLines: string[];
  stderr: () => string;
  stop: () => Promise<void>;
}

/**
 * Start `tests/integration/stub-upstream.mjs` and resolve once it reports its port.
 * Mirrors the script: the port is the first stdout line and must be a bare integer.
 */
export async function startStubUpstream(
  timeoutMs = 20_000,
  extraEnv: Record<string, string> = {},
): Promise<StubHandle> {
  const child = spawn(process.execPath, [STUB_SCRIPT_PATH], {
    cwd: fileURLToPath(new URL('../..', import.meta.url)),
    stdio: ['ignore', 'pipe', 'pipe'],
    env: { ...process.env, STUB_CHUNK_DELAY_MS: '2', ...extraEnv },
  });

  const stdoutLines: string[] = [];
  let stderrText = '';
  child.stdout?.setEncoding('utf8');
  child.stderr?.setEncoding('utf8');
  child.stdout?.on('data', (chunk: string) => {
    for (const line of chunk.split(/\r?\n/)) {
      if (line.length > 0) stdoutLines.push(line);
    }
  });
  child.stderr?.on('data', (chunk: string) => {
    stderrText += chunk;
  });

  const port = await new Promise<number>((resolve, reject) => {
    const deadline = Date.now() + timeoutMs;
    const timer = setInterval(() => {
      const first = stdoutLines.find((line) => line.trim().length > 0);
      if (first !== undefined) {
        const parsed = Number.parseInt(first.trim(), 10);
        if (Number.isInteger(parsed) && parsed > 0 && parsed < 65_536) {
          clearInterval(timer);
          resolve(parsed);
        }
      }
      if (child.exitCode !== null) {
        clearInterval(timer);
        reject(new Error(`stub upstream exited with code ${child.exitCode}: ${stderrText}`));
      }
      if (Date.now() > deadline) {
        clearInterval(timer);
        reject(new Error(`stub upstream did not report a port within ${timeoutMs} ms: ${stderrText}`));
      }
    }, 25);
  });

  return {
    port,
    baseUrl: `http://127.0.0.1:${port}`,
    child,
    stdoutLines,
    stderr: () => stderrText,
    stop: async () => {
      if (child.exitCode !== null) return;
      child.kill('SIGTERM');
      await new Promise<void>((resolve) => {
        const timer = setTimeout(() => {
          child.kill('SIGKILL');
          resolve();
        }, 3000);
        child.once('exit', () => {
          clearTimeout(timer);
          resolve();
        });
      });
    },
  };
}

/** `GET /__stub/state` — the observation channel `test-api.ps1` asserts against. */
export async function readStubState(baseUrl: string): Promise<StubState> {
  const response = await fetch(`${baseUrl}/__stub/state`);
  if (response.status !== 200) {
    throw new Error(`expected 200 from /__stub/state, got ${response.status}`);
  }
  return (await response.json()) as StubState;
}

/** `POST /__stub/reset` — clear the recorded requests between test cases. */
export async function resetStubState(baseUrl: string): Promise<void> {
  const response = await fetch(`${baseUrl}/__stub/reset`, { method: 'POST' });
  if (response.status !== 200) {
    throw new Error(`expected 200 from /__stub/reset, got ${response.status}`);
  }
}

/**
 * Poll `check` until it returns a truthy value or the deadline passes (async log writes).
 *
 * The predicate may be synchronous or asynchronous: file-state checks (`existsSync`, a
 * record read) are sync, while HTTP/log checks are not, and the shared harness must serve
 * both without every caller writing its own polling loop. The failure message always
 * carries the last value the predicate produced, so a timeout says what was observed.
 */
export async function waitFor<T>(
  check: () => T | null | undefined | false | Promise<T | null | undefined | false>,
  options: { timeoutMs?: number; intervalMs?: number; label?: string } = {},
): Promise<T> {
  const timeoutMs = options.timeoutMs ?? 5000;
  const intervalMs = options.intervalMs ?? 50;
  const deadline = Date.now() + timeoutMs;
  let last: unknown = null;
  while (Date.now() < deadline) {
    const result = await check();
    if (result) return result;
    last = result;
    await new Promise((resolve) => setTimeout(resolve, intervalMs));
  }
  throw new Error(`condition not met within ${timeoutMs} ms${options.label ? `: ${options.label}` : ''} (last: ${String(last)})`);
}

// ---------------------------------------------------------------------------
// C-TEST-ISOLATION: per-case runtime state for the real PowerShell scripts
// ---------------------------------------------------------------------------
//
// The `scripts-*` suites drive the *real* toolchain, and that toolchain keeps its
// runtime state (`.dev-server.pid`, `.dev-server.port`, `.dev-logs/`) in the project
// root by default. Two cases sharing that state is how the suite used to break: a dev
// server left on 3000 made `start-dev.ps1` answer "开发服务器已在运行，无需重复启动" and
// exit without recording a pid+port, and `-KeepServer` handed its server to whoever ran
// next. These helpers give every case its own state directory, its own free port and a
// guaranteed cleanup, so a case cannot depend on what the machine happens to be running.
//
// The contract they implement is `C-TEST-ISOLATION`: no case may rely on port 3000 being
// free, no case may leave a dev server behind, and a statistics assertion must run on a
// clean `DATABASE_PATH` or compare against a baseline.
//
// Single owner: `tests/integration/scripts-runtime.test.ts` is the consumer (it wraps
// `stopIsolatedDevServer` in an asserting helper and asserts the same records through
// `stateRecords`/`readStateRecords`); no suite keeps a private copy of these primitives.
// `stub-upstream.test.ts` and `gateway-stub.integration.test.ts` import only the stub
// driving half of this module and are unaffected by it.

/** Absolute path of the repository root (the scripts resolve their root the same way). */
export const PROJECT_ROOT = fileURLToPath(new URL('../..', import.meta.url));

/** Repository-root runtime records. Suites must leave these exactly as they found them. */
export const REPO_PID_FILE = join(PROJECT_ROOT, '.dev-server.pid');
export const REPO_PORT_FILE = join(PROJECT_ROOT, '.dev-server.port');
export const STOP_DEV_SCRIPT = join(PROJECT_ROOT, 'scripts', 'stop-dev.ps1');

/**
 * Create an isolated runtime-state directory to hand to `start-dev.ps1 -StateDir`.
 *
 * The caller owns it: call {@link stopIsolatedDevServer} (plus
 * {@link removeIsolatedStateDir}) so the dev server it may have started is stopped and
 * the directory is removed before the next case runs.
 */
export function makeIsolatedStateDir(label = 'case'): string {
  return mkdtempSync(join(tmpdir(), `aragon-state-${label}-`));
}

export interface StateRecords {
  pidFile: string;
  portFile: string;
}

/** The two record files an isolated run writes into its state directory. */
export function stateRecords(stateDir: string): StateRecords {
  return {
    pidFile: join(stateDir, '.dev-server.pid'),
    portFile: join(stateDir, '.dev-server.port'),
  };
}

/** Read the pid/port an isolated run recorded, or `null` while it has not written them yet. */
export function readStateRecords(stateDir: string): { port: number; pid: number } | null {
  const { pidFile, portFile } = stateRecords(stateDir);
  try {
    const port = Number.parseInt(readFileSync(portFile, 'utf8').trim(), 10);
    const pid = Number.parseInt(readFileSync(pidFile, 'utf8').trim(), 10);
    if (!Number.isInteger(port) || port <= 0 || !Number.isInteger(pid) || pid <= 0) return null;
    return { port, pid };
  } catch {
    return null;
  }
}

/** Resolve a free loopback port. Never assume 3000 (or any fixed port) is available. */
export function findFreePort(): Promise<number> {
  return new Promise((resolve, reject) => {
    const probe = createServer();
    probe.once('error', reject);
    probe.listen(0, '127.0.0.1', () => {
      const address = probe.address();
      const port = address && typeof address === 'object' ? address.port : 0;
      probe.close(() => (port > 0 ? resolve(port) : reject(new Error('no free port'))));
    });
  });
}

/**
 * Stop whatever an isolated run started and verify it left no records behind.
 *
 * `stop-dev.ps1 -StateDir <dir>` is idempotent (exit 0 with nothing running), so this is
 * safe to call in `afterEach`/`finally` even when the case failed before starting a server.
 * It never touches the repository root's records or a server the operator is running —
 * an isolated stop skips the repository-wide port-range scan on purpose.
 */
export function stopIsolatedDevServer(
  stateDir: string,
  options: { timeoutMs?: number } = {},
): Promise<{ exitCode: number | null; stdout: string; stderr: string }> {
  return new Promise((resolve, reject) => {
    const child = spawn(
      'powershell',
      ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', STOP_DEV_SCRIPT, '-StateDir', stateDir, '-Quiet'],
      { cwd: PROJECT_ROOT, windowsHide: true },
    );
    let stdout = '';
    let stderr = '';
    child.stdout.setEncoding('utf8');
    child.stderr.setEncoding('utf8');
    child.stdout.on('data', (chunk: string) => {
      stdout += chunk;
    });
    child.stderr.on('data', (chunk: string) => {
      stderr += chunk;
    });
    const timer = setTimeout(() => {
      child.kill('SIGKILL');
    }, options.timeoutMs ?? 120_000);
    child.on('error', reject);
    child.on('close', (exitCode) => {
      clearTimeout(timer);
      resolve({ exitCode, stdout, stderr });
    });
  });
}

/** True when neither record file of an isolated state directory exists any more. */
export function isolatedRecordsCleared(stateDir: string): boolean {
  const { pidFile, portFile } = stateRecords(stateDir);
  return !existsSync(pidFile) && !existsSync(portFile);
}

/**
 * Remove an isolated state directory (best effort — Windows may hold a handle briefly).
 * Remove the directory even when it still holds records: `afterAll` reports those.
 */
export function removeIsolatedStateDir(stateDir: string): void {
  try {
    rmSync(stateDir, { recursive: true, force: true });
  } catch {
    // Disposable temp directory.
  }
}

/**
 * Whether the repository root currently holds runtime records.
 *
 * Suites snapshot this on entry and compare on exit: "所有用例结束后 .dev-server.pid 与
 * .dev-server.port 不残留" means the suite neither created nor deleted them.
 */
export function repoRootRecords(): { pid: boolean; port: boolean } {
  return { pid: existsSync(REPO_PID_FILE), port: existsSync(REPO_PORT_FILE) };
}

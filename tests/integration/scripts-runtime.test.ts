import { spawn } from 'node:child_process';
import type { ChildProcessWithoutNullStreams } from 'node:child_process';
import {
  copyFileSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs';
import { createServer, Socket } from 'node:net';
import type { Server } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import { resetDbForTests } from '@/lib/db';
import { insertRequestLog } from '@/lib/logs';
import { setRegistrationEnabled } from '@/lib/settings';
import {
  PROJECT_ROOT,
  REPO_PID_FILE,
  REPO_PORT_FILE,
  findFreePort,
  isolatedRecordsCleared,
  makeIsolatedStateDir,
  readStateRecords,
  removeIsolatedStateDir,
  repoRootRecords,
  stateRecords,
  stopIsolatedDevServer,
  waitFor,
} from './stub-harness';

/**
 * Runtime tests for the failure paths of scripts/start-dev.ps1 and
 * scripts/stop-dev.ps1 that the happy-path e2e run (`scripts/test-api.ps1`) never
 * reaches: first-run .env.local generation, `-SkipInstall`, the Node < 22.5 hard
 * gate, stop idempotency with a stale PID, the port-based fallback killing a dev
 * process, and the same fallback *refusing* to kill an unrelated program.
 *
 * ## Isolation contract (C-TEST-ISOLATION)
 *
 * These cases used to touch the *real* repository state: they recorded
 * `.dev-server.pid` / `.dev-server.port` in the project root and their dev servers
 * routinely outlived the case that started them. Two consequences, both observed:
 *
 *   1. a dev server left behind on 3000 made the next case fail — `start-dev.ps1`
 *      printed "开发服务器已在运行，无需重复启动", short-circuited, and the case waited
 *      for a pid+port the script never wrote → 126 s timeout;
 *   2. `-KeepServer` deliberately leaves the server running, so whoever ran next
 *      inherited it, and its `[18]` usage-statistics assertion compared
 *      `totals.requests` against a log page that also contained history from earlier
 *      runs.
 *
 * Every case that needs a server now gets **its own** runtime state:
 *
 *   - its own free port, never a hardcoded 3000 (`-Port` + a probe, or the script's
 *     own allocator);
 *   - its own `-StateDir`, so `.dev-server.pid` / `.dev-server.port` / `.dev-logs`
 *     live in a throw-away temp directory and the repository root is neither read nor
 *     written (a residual dev server recorded there can no longer short-circuit a case);
 *   - `afterEach`/`afterAll` cleanup that runs `scripts/stop-dev.ps1 -StateDir ...
 *     -Quiet` and asserts both record files are gone again;
 *   - a fresh `DATABASE_PATH` (or the script's baseline-delta statistics comparison),
 *     so usage numbers never depend on what earlier runs left in `data/aragon.db`.
 *
 * The `.env.local` cases still run in a sandbox that copies `scripts/` plus
 * `package.json` / `.env.example`, because first-run generation is *about* the project
 * root and must not touch the developer's `.env.local`.
 *
 * The C-TEST-ISOLATION primitives themselves (state directory, record reading, free port,
 * isolated stop, record-file assertions) live in `./stub-harness` so that every integration
 * suite that drives the real toolchain shares one implementation instead of its own copy.
 * What stays in this file is only the asserting layer on top of them.
 */

const LISTENER_SCRIPT = fileURLToPath(new URL('./port-listener.ps1', import.meta.url));
const START_SCRIPT = join(PROJECT_ROOT, 'scripts', 'start-dev.ps1');
const TEST_API_SCRIPT = join(PROJECT_ROOT, 'scripts', 'test-api.ps1');

/** Repository-root runtime records: the whole file must leave these exactly as it found them. */
const repoRecordsAtStart = repoRootRecords();

/**
 * The port range `stop-dev.ps1` scans for orphaned repo-owned dev servers (`3000` + span `50` in
 * `start-dev.ps1`'s `Find-FreePort -StartPort 3000 -Attempts 50`). Residue inside this range is what
 * makes the *next* run of this suite fail, so it is the range `afterAll` audits.
 */
const DEV_SCAN_PORT_START = 3000;
const DEV_SCAN_PORT_END = 3049;

/**
 * Repo-owned listeners in the scan range when the suite started.
 *
 * A developer very often has their own `npm run dev` running on this repository (that is the
 * "残留 dev server" the isolation fix is about). Those ports are legitimate and must not be
 * reported as suite residue, so they are snapshotted once and subtracted in `afterAll`.
 */
let repoListenersAtStart: number[] = [];

beforeAll(async () => {
  repoListenersAtStart = await repoOwnedListenerPorts();
}, 120_000);

interface RunResult {
  exitCode: number | null;
  stdout: string;
  stderr: string;
  timedOut: boolean;
}

const sandboxes: string[] = [];
const spawned: ChildProcessWithoutNullStreams[] = [];

/**
 * How an isolated state directory must be reaped: with the stop script that *owns* it.
 *
 * Sandbox cases run a copy of the toolchain whose root is the sandbox, so an isolated instance
 * started there is only recognized (command line mentions the sandbox, not this repository) by
 * the sandbox's own `stop-dev.ps1`. Reaping it through the repository script would be refused as
 * "foreign" and leak the instance — hence the toolchain travels with the directory.
 */
interface RegisteredStateDir {
  dir: string;
  stop: { stopScript?: string; cwd?: string };
}

/** Every isolated state directory this suite may have to reap, with the toolchain that owns it. */
const stateDirs: RegisteredStateDir[] = [];

/**
 * Sandbox roots whose dev servers this run started.
 *
 * A sandbox instance carries a *temp* path on its command line, so neither `stop-dev.ps1`'s
 * repository ownership proof nor `afterAll`'s repository-root listener audit can see it. These
 * roots are the ownership evidence for the equivalent audit in `afterAll`.
 */
const sandboxRootsUnderAudit = new Set<string>();

function makeSandbox(options: { withNodeModules?: boolean } = {}): string {
  const dir = mkdtempSync(join(tmpdir(), 'aragon-scripts-'));
  sandboxes.push(dir);
  copyFileSync(join(PROJECT_ROOT, 'package.json'), join(dir, 'package.json'));
  copyFileSync(join(PROJECT_ROOT, '.env.example'), join(dir, '.env.example'));
  mkdirSync(join(dir, 'scripts', 'lib'), { recursive: true });
  for (const script of ['start-dev.ps1', 'stop-dev.ps1']) {
    copyFileSync(join(PROJECT_ROOT, 'scripts', script), join(dir, 'scripts', script));
  }
  copyFileSync(
    join(PROJECT_ROOT, 'scripts', 'lib', 'dev-common.ps1'),
    join(dir, 'scripts', 'lib', 'dev-common.ps1'),
  );
  if (options.withNodeModules !== false) {
    // A junction is enough: Assert-Dependencies only looks for node_modules\next\package.json.
    symlinkSync(join(PROJECT_ROOT, 'node_modules'), join(dir, 'node_modules'), 'junction');
  }
  return dir;
}

/**
 * An isolated runtime-state directory: `.dev-server.pid`, `.dev-server.port` and
 * `.dev-logs` land here instead of the repository root (`-StateDir`).
 *
 * The allocation belongs to the shared harness (`stub-harness.ts`); this wrapper only adds the
 * suite-local bookkeeping that lets `afterEach` reap a directory a failing case leaked.
 */
function makeStateDir(label: string): string {
  const dir = makeIsolatedStateDir(label);
  stateDirs.push({ dir, stop: {} });
  return dir;
}

/**
 * Register a state directory that lives *inside* a sandbox (so `makeStateDir` is not used) and
 * hand `afterEach` the toolchain that owns it — the sandbox's `stop-dev.ps1`, run with the sandbox
 * as cwd. Without this registration a case that dies after the isolated server is recorded would
 * leak that instance: the repository-root reaper cannot prove ownership of a sandbox process, and
 * `afterAll`'s residue audit only knows listeners whose command line mentions this repository.
 */
function registerStateDir(dir: string, stop: { stopScript?: string; cwd?: string }): void {
  stateDirs.push({ dir, stop });
  if (stop.cwd !== undefined) sandboxRootsUnderAudit.add(stop.cwd);
}

/** Run a bundled script the way the README tells an operator to run it. */
function runPowerShell(
  scriptPath: string,
  args: string[] = [],
  options: { cwd?: string; env?: Record<string, string>; timeoutMs?: number } = {},
): Promise<RunResult> {
  return new Promise((resolve, reject) => {
    const child = spawn(
      'powershell',
      ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', scriptPath, ...args],
      {
        cwd: options.cwd ?? PROJECT_ROOT,
        env: { ...process.env, ...(options.env ?? {}) },
        windowsHide: true,
      },
    );
    let stdout = '';
    let stderr = '';
    let timedOut = false;
    child.stdout.setEncoding('utf8');
    child.stderr.setEncoding('utf8');
    child.stdout.on('data', (chunk: string) => {
      stdout += chunk;
    });
    child.stderr.on('data', (chunk: string) => {
      stderr += chunk;
    });
    const timer = setTimeout(() => {
      timedOut = true;
      child.kill('SIGKILL');
    }, options.timeoutMs ?? 120_000);
    child.on('error', reject);
    child.on('close', (code) => {
      clearTimeout(timer);
      resolve({ exitCode: code, stdout, stderr, timedOut });
    });
  });
}

/**
 * Run a bundled script and capture its output through a *file* instead of a pipe.
 *
 * `-KeepServer` intentionally leaves a dev server running, and a surviving grandchild can
 * keep an inherited stdout pipe open — the parent's 'close' event then never fires and the
 * test would hang for no good reason. So this helper starts powershell with `stdio: 'ignore'`
 * and lets PowerShell itself tee every stream into a file (`*>&1 | Out-File`); nothing is
 * inherited from this process, and the exit code still comes from the script.
 */
function runPowerShellToFile(
  scriptPath: string,
  args: string[] = [],
  options: { cwd?: string; timeoutMs?: number; logDir: string },
): Promise<RunResult> {
  // `logDir` is required and never defaulted: the transcript may contain the one-time
  // ADMIN_PASSWORD the start script echoes, and `scripts/lib/child-process.ps1` documents that a
  // one-time password must not be left on disk. A default pointing at the repository's
  // `.dev-logs/` would park that password there whenever a process is killed before the cleanup
  // below runs, so every caller must name a disposable directory it owns.
  const { logDir } = options;
  mkdirSync(logDir, { recursive: true });
  const outFile = join(logDir, `vitest-${process.pid}-${Date.now()}.log`);
  const argumentList = args
    // A quoted '-Switch' would be passed as a string and bound positionally, so switches
    // are emitted bare while any other value is single-quoted.
    .map((arg) => (/^-[A-Za-z][A-Za-z0-9]*$/.test(arg) ? arg : `'${arg.replace(/'/g, "''")}'`))
    .join(' ');
  const command =
    `$ErrorActionPreference = 'Continue'; ` +
    `& '${scriptPath}' ${argumentList} *>&1 | Out-File -FilePath '${outFile}' -Encoding utf8; ` +
    `exit $LASTEXITCODE`;
  const child = spawn('powershell', ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-Command', command], {
    cwd: options.cwd ?? PROJECT_ROOT,
    windowsHide: true,
    stdio: 'ignore',
  });

  return new Promise((resolve, reject) => {
    let timedOut = false;
    const timer = setTimeout(() => {
      timedOut = true;
      child.kill('SIGKILL');
    }, options.timeoutMs ?? 600_000);
    child.on('error', reject);
    child.on('close', (code) => {
      clearTimeout(timer);
      let output = '';
      try {
        // Out-File -Encoding utf8 writes a BOM on Windows PowerShell 5.1.
        output = readFileSync(outFile, 'utf8').replace(/^\uFEFF/, '');
      } catch {
        output = '';
      }
      // The transcript is only needed for assertions; never accumulate it in .dev-logs/.
      try {
        rmSync(outFile, { force: true });
      } catch {
        // A handle may still be held briefly on Windows; the temp dir is disposable.
      }
      resolve({ exitCode: code, stdout: output, stderr: '', timedOut });
    });
  });
}

/** Start the foreign-process stand-in and resolve with its bound port. */
async function startForeignListener(): Promise<{ port: number; child: ChildProcessWithoutNullStreams }> {
  const child = spawn(
    'powershell',
    ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', LISTENER_SCRIPT, '-LifetimeSeconds', '90'],
    { windowsHide: true },
  );
  spawned.push(child);
  child.stdout.setEncoding('utf8');
  const port = await new Promise<number>((resolve, reject) => {
    let buffer = '';
    const timer = setTimeout(() => reject(new Error('listener did not report a port in 20s')), 20_000);
    child.stdout.on('data', (chunk: string) => {
      buffer += chunk;
      const first = buffer.split(/\r?\n/)[0]?.trim();
      if (first && /^\d+$/.test(first)) {
        clearTimeout(timer);
        resolve(Number.parseInt(first, 10));
      }
    });
    child.on('exit', (code) => {
      clearTimeout(timer);
      reject(new Error(`listener exited early with code ${code}`));
    });
  });
  return { port, child };
}

/** Occupy a port in-process (used to make start-dev.ps1 reject an explicit -Port). */
async function occupyPort(): Promise<{ port: number; server: Server }> {
  const server = createServer();
  const port = await new Promise<number>((resolve, reject) => {
    server.on('error', reject);
    server.listen(0, '127.0.0.1', () => {
      const address = server.address();
      if (address && typeof address === 'object') resolve(address.port);
      else reject(new Error('no port'));
    });
  });
  return { port, server };
}

function closeServer(server: Server): Promise<void> {
  return new Promise((resolve) => server.close(() => resolve()));
}

function tcpConnectable(port: number, timeoutMs = 800): Promise<boolean> {
  return new Promise((resolve) => {
    const socket = new Socket();
    let settled = false;
    const done = (value: boolean) => {
      if (settled) return;
      settled = true;
      socket.destroy();
      resolve(value);
    };
    socket.setTimeout(timeoutMs);
    socket.once('connect', () => done(true));
    socket.once('timeout', () => done(false));
    socket.once('error', () => done(false));
    socket.connect(port, '127.0.0.1');
  });
}

function readEnvFile(path: string): Map<string, string> {
  const map = new Map<string, string>();
  for (const line of readFileSync(path, 'utf8').split(/\r?\n/)) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith('#')) continue;
    const index = trimmed.indexOf('=');
    if (index <= 0) continue;
    map.set(trimmed.slice(0, index).trim(), trimmed.slice(index + 1).trim());
  }
  return map;
}

function processAlive(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
}

/** True when `path` holds non-whitespace text; never throws while the script is writing it. */
function fileHasContent(path: string): boolean {
  try {
    return readFileSync(path, 'utf8').trim().length > 0;
  } catch {
    return false;
  }
}

/** Size of `path` in bytes, or `-1` when it does not exist (failure-message detail). */
function sizeOfFile(path: string): number {
  try {
    return readFileSync(path).byteLength;
  } catch {
    return -1;
  }
}

/** Raw content of a record file for failure messages: the value on disk, or `<missing>`. */
function describeFile(path: string): string {
  try {
    return JSON.stringify(readFileSync(path, 'utf8').trim());
  } catch {
    return '<missing>';
  }
}

/**
 * Write a distinctive `settings` row into `databasePath` before a run starts.
 *
 * This is how "-DatabasePath was honoured" becomes an end-to-end assertion instead of a
 * file-existence check: the value can only be observed by the server if it really opened this
 * file, and `GET /api/auth/session` reports it (`getRegistrationSetting()`). Reading the file
 * from *this* process after the server created it does not work — the dev server keeps it in
 * WAL mode, and a second connection while it holds the lock sees no tables — so the proof has to
 * travel through the gateway's own HTTP surface.
 *
 * `registration_enabled='0'` is a safe marker: the documented default for a missing row is
 * "enabled", so a server that ignored `-DatabasePath` (and used `data/aragon.db`) answers `true`.
 *
 * Seeding uses the product's own writer through `@/lib/settings`, with `DATABASE_PATH` swapped for
 * the duration so `@/lib/db` opens — and creates the schema of — exactly the file the run will use.
 */
function seedRegistrationDisabled(databasePath: string): void {
  const previous = process.env.DATABASE_PATH;
  process.env.DATABASE_PATH = databasePath;
  resetDbForTests();
  try {
    setRegistrationEnabled(false);
  } finally {
    resetDbForTests();
    if (previous === undefined) delete process.env.DATABASE_PATH;
    else process.env.DATABASE_PATH = previous;
  }
}
/** The two record files of an isolated run plus their on-disk content, as one message fragment. */
function describeStateRecords(stateDir: string): string {
  const { pidFile, portFile } = stateRecords(stateDir);
  return `pid file: ${describeFile(pidFile)}, port file: ${describeFile(portFile)}`;
}

/**
 * Read the pid/port an isolated run recorded, failing loudly when they are absent or garbage.
 *
 * The shared `readStateRecords` only accepts a strictly positive integer pair, so a truncated
 * or non-numeric `.dev-server.pid` (or `.dev-server.port`) fails here instead of yielding `NaN`
 * and slipping through a later `> 0` comparison.
 */
function requireStateRecords(stateDir: string, context: string): { port: number; pid: number } {
  const records = readStateRecords(stateDir);
  expect(
    records,
    `${context}: no valid runtime records in ${stateDir} (${describeStateRecords(stateDir)})`,
  ).not.toBeNull();
  if (records === null) throw new Error(`${context}: no valid runtime records in ${stateDir}`);
  return records;
}

/**
 * Re-throw a polling failure together with a snapshot of the state it was waiting on.
 *
 * `waitFor` already reports the last value its predicate produced; a boolean predicate only
 * tells us "not yet", so the caller adds what the files said at the moment of the failure.
 */
async function withObservation<T>(operation: Promise<T>, snapshot: () => string): Promise<T> {
  try {
    return await operation;
  } catch (error) {
    throw new Error(`${(error as Error).message} [observed: ${snapshot()}]`);
  }
}

/**
 * Listening ports of processes whose command line mentions the project root.
 *
 * This is the same ownership evidence `stop-dev.ps1` demands before it kills anything, and it is
 * the only way to see a dev server that lost its records: a leaked `next dev` still holds a port
 * while `.dev-server.pid` / `.dev-server.port` are long gone. Two callers rely on it — the mid-run
 * failure cases (a run that died must have released its port) and `afterAll` (the suite must not
 * leave a repo-owned listener in the scan range for the next run to trip over).
 */
function repoOwnedListenerPorts(): Promise<number[]> {
  const command =
    `$root = '${PROJECT_ROOT.replace(/'/g, "''")}'; ` +
    `$rows = @(Get-CimInstance Win32_Process -ErrorAction SilentlyContinue | Where-Object { $_.CommandLine -and $_.CommandLine.Contains($root) }); ` +
    `$pids = @($rows.ProcessId); ` +
    `if ($pids.Count -eq 0) { '' } else { ` +
    `$list = @(Get-NetTCPConnection -State Listen -ErrorAction SilentlyContinue | Where-Object { $pids -contains $_.OwningProcess }); ` +
    `(@($list | Select-Object -ExpandProperty LocalPort -Unique | Sort-Object) -join ',') }`;
  return new Promise((resolve) => {
    const child = spawn('powershell', ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-Command', command], {
      windowsHide: true,
    });
    let out = '';
    child.stdout.setEncoding('utf8');
    child.stdout.on('data', (chunk: string) => {
      out += chunk;
    });
    child.on('close', () => {
      const ports = out
        .trim()
        .split(',')
        .map((value) => Number.parseInt(value.trim(), 10))
        .filter((value) => Number.isInteger(value) && value > 0);
      resolve(ports);
    });
  });
}

/**
 * Listening ports of processes whose command line mentions any of `roots`.
 *
 * This is the sandbox counterpart of {@link repoOwnedListenerPorts}: a dev server started by a
 * sandbox case carries the sandbox's temp path on its command line, never this repository's, so
 * the repository-scoped evidence cannot see it. Without this probe a sandbox instance leaked by a
 * failed case is invisible to every assertion — it simply keeps a port inside the 3000-3049 range
 * the scripts allocate from and turns the *next* run's `-Foreground` case red.
 */
function listenerPortsForRoots(roots: string[]): Promise<number[]> {
  const quoted = roots.map((root) => `'${root.replace(/'/g, "''")}'`).join(',');
  const command =
    `$roots = @(${quoted}); ` +
    `$rows = @(Get-CimInstance Win32_Process -ErrorAction SilentlyContinue | Where-Object { ` +
    `$cl = $_.CommandLine; if (-not $cl) { return $false }; $hit = $false; ` +
    `foreach ($r in $roots) { if ($cl.Contains($r)) { $hit = $true; break } }; $hit }); ` +
    `$pids = @($rows.ProcessId); ` +
    `if ($pids.Count -eq 0) { '' } else { ` +
    `$list = @(Get-NetTCPConnection -State Listen -ErrorAction SilentlyContinue | Where-Object { $pids -contains $_.OwningProcess }); ` +
    `(@($list | Select-Object -ExpandProperty LocalPort -Unique | Sort-Object) -join ',') }`;
  return new Promise((resolve) => {
    const child = spawn('powershell', ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-Command', command], {
      windowsHide: true,
    });
    let out = '';
    child.stdout.setEncoding('utf8');
    child.stdout.on('data', (chunk: string) => {
      out += chunk;
    });
    child.on('close', () => {
      const ports = out
        .trim()
        .split(',')
        .map((value) => Number.parseInt(value.trim(), 10))
        .filter((value) => Number.isInteger(value) && value > 0);
      resolve(ports);
    });
  });
}

/** Wait until both record files of an isolated state directory are gone. */
async function expectStateRecordsCleared(stateDir: string, context: string): Promise<void> {
  const { pidFile, portFile } = stateRecords(stateDir);
  await withObservation(
    waitFor(() => (!existsSync(pidFile) && !existsSync(portFile) ? true : false), {
      timeoutMs: 30_000,
      intervalMs: 250,
      label: `${context}: .dev-server.pid / .dev-server.port still present in ${stateDir}`,
    }),
    () => `pid=${existsSync(pidFile)}, port=${existsSync(portFile)}`,
  );
}

/**
 * Stop whatever an isolated case started, through the same state directory, and prove
 * the case left nothing behind. Safe to call when nothing is running: `stop-dev.ps1`
 * is idempotent and exits 0.
 *
 * The stopping itself is the shared harness helper (`stopIsolatedDevServer`); this wrapper is
 * the asserting half — the stop must report success *and* both record files must be gone.
 * `stopScript`/`cwd` default to the repository toolchain; sandbox cases pass their own copy
 * so the ownership checks resolve against the sandbox root rather than this one.
 */
async function stopIsolatedServer(
  stateDir: string,
  context: string,
  options: { stopScript?: string; cwd?: string } = {},
): Promise<void> {
  const stop = options.stopScript
    ? await runPowerShell(options.stopScript, ['-StateDir', stateDir, '-Quiet'], {
        cwd: options.cwd ?? PROJECT_ROOT,
        timeoutMs: 120_000,
      })
    : await stopIsolatedDevServer(stateDir);
  expect(stop.exitCode, `${context}: stop-dev.ps1 -StateDir failed\n${stop.stdout}${stop.stderr}`).toBe(0);
  const { pidFile, portFile } = stateRecords(stateDir);
  expect(existsSync(portFile), `${context}: .dev-server.port left behind in ${stateDir}`).toBe(false);
  expect(existsSync(pidFile), `${context}: .dev-server.pid left behind in ${stateDir}`).toBe(false);
  expect(
    isolatedRecordsCleared(stateDir),
    `${context}: runtime records survived in ${stateDir}`,
  ).toBe(true);
}

/**
 * The suite-level guarantee: every case that touched the repository root must have left
 * its `.dev-server.*` records exactly as it found them (the acceptance criterion "所有
 * 用例结束后 .dev-server.pid 与 .dev-server.port 不残留" — including "we did not delete a
 * record an operator was using").
 */
function expectRepoRootRecordsUntouched(context: string): void {
  expect(existsSync(REPO_PORT_FILE), `${context}: the suite changed ${REPO_PORT_FILE}`).toBe(
    repoRecordsAtStart.port,
  );
  expect(existsSync(REPO_PID_FILE), `${context}: the suite changed ${REPO_PID_FILE}`).toBe(
    repoRecordsAtStart.pid,
  );
}

/**
 * Seed historical `request_logs` rows straight through the real writer, so every row is
 * byte-for-byte what a previous run would have left behind.
 *
 * The connection is opened once for the whole batch: seeding a few hundred rows one
 * `resetDbForTests()` at a time would dominate the run time of the case.
 */
function seedHistoricalRequestLogs(databasePath: string, timestamps: number[]): void {
  const previous = process.env.DATABASE_PATH;
  process.env.DATABASE_PATH = databasePath;
  resetDbForTests();
  try {
    for (const createdAt of timestamps) {
      insertRequestLog({
        protocol: 'anthropic',
        path: '/v1/messages',
        model: 'historic-model',
        upstream: 'historic-upstream',
        status: 200,
        latencyMs: 12,
        inputTokens: 3,
        outputTokens: 5,
        createdAt,
      });
    }
  } finally {
    resetDbForTests();
    if (previous === undefined) delete process.env.DATABASE_PATH;
    else process.env.DATABASE_PATH = previous;
  }
}

/** Seed exactly one historical `request_logs` row (the single-row case of the batch helper). */
function seedHistoricalRequestLog(databasePath: string, createdAt: number): void {
  seedHistoricalRequestLogs(databasePath, [createdAt]);
}

/**
 * The fake `npm run dev` target for sandbox cases (mirrors the one `scripts-races`
 * uses): it understands `-p <port>` like `next dev`, binds loopback only and answers
 * every request with JSON, which is all the readiness probe needs. The sandbox path is
 * on the command line on purpose — that is the ownership evidence stop-dev.ps1 demands.
 */
const FAKE_DEV_SERVER = `import http from 'node:http';

const args = process.argv.slice(2);
let port = 0;
for (let i = 0; i < args.length; i += 1) {
  if (args[i] === '-p' || args[i] === '--port') port = Number.parseInt(args[i + 1], 10) || 0;
}
if (!port) {
  process.stderr.write('fake dev server: missing -p <port>\\n');
  process.exit(2);
}
http
  .createServer((request, response) => {
    response.writeHead(200, { 'content-type': 'application/json' });
    response.end(JSON.stringify({ data: { ok: true, url: request.url } }));
  })
  .listen(port, '127.0.0.1', () => {
    process.stdout.write('fake dev server listening on ' + port + '\\n');
  });
`;

/** Sandbox whose `npm run dev` starts the fake dev server instead of Next.js (fast). */
function makeStartSandbox(): string {
  const dir = makeSandbox({ withNodeModules: false });
  mkdirSync(join(dir, 'node_modules', 'next'), { recursive: true });
  writeFileSync(join(dir, 'node_modules', 'next', 'package.json'), '{}\n', 'utf8');
  writeFileSync(join(dir, 'fake-dev-server.mjs'), FAKE_DEV_SERVER, 'utf8');
  writeFileSync(
    join(dir, 'package.json'),
    `${JSON.stringify({ name: 'aragon-router', version: '0.0.0', private: true, scripts: { dev: `node fake-dev-server.mjs "${dir}"` } }, null, 2)}\n`,
    'utf8',
  );
  return dir;
}

/**
 * A decoy "dev server that belongs to this repository": a node listener whose command
 * line names the sandbox (the ownership proof) and whose pid/port are recorded where
 * `start-dev.ps1` looks when it is *not* isolated.
 */
async function startDecoyRepoDevServer(sandboxDir: string): Promise<{ port: number; pid: number }> {
  const child = spawn(
    process.execPath,
    [
      '-e',
      "require('http').createServer((q,s)=>{s.writeHead(200,{'content-type':'application/json'});s.end('{\"data\":{\"ok\":true}}')}).listen(0,'127.0.0.1',function(){console.log(this.address().port)})",
      sandboxDir,
    ],
    { windowsHide: true },
  );
  spawned.push(child);
  child.stdout.setEncoding('utf8');
  const port = await new Promise<number>((resolve, reject) => {
    let buffer = '';
    const timer = setTimeout(() => reject(new Error('decoy dev server reported no port')), 20_000);
    child.stdout.on('data', (chunk: string) => {
      buffer += chunk;
      const first = buffer.split(/\r?\n/)[0]?.trim();
      if (first && /^\d+$/.test(first)) {
        clearTimeout(timer);
        resolve(Number.parseInt(first, 10));
      }
    });
    child.on('exit', (code) => {
      clearTimeout(timer);
      reject(new Error(`decoy dev server exited early with code ${code}`));
    });
  });
  const pid = child.pid ?? 0;
  writeFileSync(join(sandboxDir, '.dev-server.port'), `${port}\n`, 'utf8');
  writeFileSync(join(sandboxDir, '.dev-server.pid'), `${pid}\n`, 'utf8');
  expect(await tcpConnectable(port), 'decoy dev server never came up').toBe(true);
  return { port, pid };
}

afterEach(async () => {
  // Kill only what a *failed* case may have left behind; the happy path stops its own
  // server through -StateDir and asserts the records are gone.
  for (const child of spawned.splice(0)) {
    if (child.exitCode === null) child.kill('SIGKILL');
  }
  for (const entry of stateDirs.splice(0)) {
    try {
      // An interrupted case must not leak a live server into the next one, and a stop that
      // fails must be reported: silently swallowing it would hide exactly the residue the
      // C-TEST-ISOLATION contract forbids. A case that cleaned up after itself already has no
      // records left, so this only fires on the failure path.
      if (!isolatedRecordsCleared(entry.dir)) {
        // `stopIsolatedServer` asserts the exit code *and* that both record files are gone, so
        // "不残留" holds on disk before the directory is removed. It runs the stop script that
        // owns the directory: a sandbox case reaps through its own copy, not this repository's.
        await stopIsolatedServer(entry.dir, `afterEach cleanup (${entry.dir})`, entry.stop);
      }
    } finally {
      removeIsolatedStateDir(entry.dir);
    }
  }
  // "所有用例结束后 .dev-server.pid 与 .dev-server.port 不残留" is checked after *every* case, not
  // only in afterAll: a case that writes a repository-root record must be named by the case that
  // did it, instead of surfacing as an unrelated failure somewhere later in the run.
  expectRepoRootRecordsUntouched('afterEach');
  // An explicit timeout: this hook may run `stop-dev.ps1`, whose named-mutex wait alone is
  // `LockTimeoutSeconds = 120` (scripts/stop-dev.ps1:96), while tests/integration/vitest.config.ts
  // only allows 30 s per hook. Under that default the failure path would abort the reap with a bare
  // "hook timed out", skip the state-directory removal and the repository-root record check, and
  // leave the powershell child it already started running. One registration per case means two
  // reaps at most (the start/stop cycle case), so 240 s covers the worst case and still bounds it.
}, 240_000);

afterAll(async () => {
  // The other half of "不残留": no dev server this suite started may survive either. A live server
  // that lost its records is worse than a stale record — it is the residue that short-circuits the
  // next run's -Foreground case ("开发服务器已在运行，无需重复启动" then no pid+port at all).
  // Only the 3000-3049 scan range is audited (the range start-dev.ps1 allocates from and
  // stop-dev.ps1 scans), and ports that were already in use when the suite started are subtracted,
  // so an operator's own long-running dev server is never reported as suite residue.
  const newListeners = (await repoOwnedListenerPorts()).filter(
    (port) =>
      port >= DEV_SCAN_PORT_START && port <= DEV_SCAN_PORT_END && !repoListenersAtStart.includes(port),
  );
  expect(
    newListeners,
    `the suite left repo-owned dev listeners behind in ${DEV_SCAN_PORT_START}-${DEV_SCAN_PORT_END}: ${newListeners.join(', ')}`,
  ).toEqual([]);
  // And the sandbox instances, which the repository-scoped probe above structurally cannot see: a
  // sandbox dev server has its temp path on the command line, not this repository's, so a leak
  // would only ever show up as an occupied port in the scripts' allocation range on the next run.
  // Audited here, before the sandbox directories are removed, because those paths are the
  // ownership evidence. Only the roots this run actually started instances in are probed, so a
  // sibling run's sandboxes can never be mistaken for residue.
  const auditedRoots = [...sandboxRootsUnderAudit];
  const sandboxListeners = auditedRoots.length > 0 ? await listenerPortsForRoots(auditedRoots) : [];
  expect(
    sandboxListeners,
    `the suite left isolated (sandbox) dev listeners behind: ${sandboxListeners.join(', ')}` +
      ` [audited roots: ${auditedRoots.join(', ')}]`,
  ).toEqual([]);
  for (const dir of sandboxes.splice(0)) {
    // Same recursive best-effort removal the harness uses for state directories.
    removeIsolatedStateDir(dir);
  }
  expectRepoRootRecordsUntouched('afterAll');
}, 120_000);

/**
 * The isolation primitives themselves (C-TEST-ISOLATION).
 *
 * Every server-using case in this file takes its port and its runtime records from
 * `./stub-harness`, and any later suite that drives the real toolchain is meant to do the
 * same. A defect in those primitives (a port that is already taken, a record reader that
 * accepts a truncated file) would not fail here — it would surface as an unrelated flake in
 * whichever case happened to run first — so their contract is asserted directly.
 */
describe('stub-harness isolation primitives (C-TEST-ISOLATION)', () => {
  it('hands out a port that can really be bound right now, without assuming 3000 is free', async () => {
    const port = await findFreePort();
    expect(port).toBeGreaterThan(0);
    expect(port).toBeLessThan(65_536);

    // The guarantee every case relies on instead of "port 3000 must be free": the number is
    // bindable at the moment it is handed out (a probe that is closed again cannot leak it).
    const server = createServer();
    await new Promise<void>((resolve, reject) => {
      server.once('error', reject);
      server.listen(port, '127.0.0.1', () => resolve());
    });
    await closeServer(server);
  }, 60_000);

  it('keeps the records of an isolated run inside its own state directory', () => {
    const stateDir = makeIsolatedStateDir('harness-contract');
    try {
      const { pidFile, portFile } = stateRecords(stateDir);
      // Never the repository root: a case's records may neither block an operator's running
      // instance nor be blocked by it.
      expect(pidFile).not.toBe(REPO_PID_FILE);
      expect(portFile).not.toBe(REPO_PORT_FILE);
      expect(pidFile.startsWith(stateDir)).toBe(true);
      expect(portFile.startsWith(stateDir)).toBe(true);
    } finally {
      removeIsolatedStateDir(stateDir);
    }
  });

  it('reports no records until a complete numeric pid/port pair exists', () => {
    const stateDir = makeIsolatedStateDir('harness-records');
    try {
      const { pidFile, portFile } = stateRecords(stateDir);
      expect(readStateRecords(stateDir), 'an empty state directory must read as "not started yet"').toBeNull();

      writeFileSync(portFile, '3000\n', 'utf8');
      expect(readStateRecords(stateDir), 'a port without a pid is not a record').toBeNull();

      writeFileSync(pidFile, 'not-a-pid\n', 'utf8');
      expect(readStateRecords(stateDir), 'a non-numeric pid must not be read as a record').toBeNull();

      writeFileSync(pidFile, `${process.pid}\n`, 'utf8');
      writeFileSync(portFile, '--\n', 'utf8');
      expect(readStateRecords(stateDir), 'a non-numeric port must not be read as a record').toBeNull();

      writeFileSync(portFile, '3123\n', 'utf8');
      expect(readStateRecords(stateDir)).toEqual({ pid: process.pid, port: 3123 });
      expect(isolatedRecordsCleared(stateDir), 'a complete record pair must not read as "cleared"').toBe(false);
    } finally {
      removeIsolatedStateDir(stateDir);
    }
  });
});

describe('scripts/start-dev.ps1 first run (C1 .env.local generation)', () => {
  it('creates .env.local with all four fields, prints the password, and never reuses the sample secrets', async () => {
    const dir = makeSandbox();
    const occupied = await occupyPort();
    try {
      const result = await runPowerShell(
        join(dir, 'scripts', 'start-dev.ps1'),
        ['-Port', String(occupied.port), '-SkipInstall'],
        { cwd: dir, timeoutMs: 120_000 },
      );

      // The occupied port aborts the run *after* .env.local was generated: exactly
      // the first-run sequence, without starting a second dev server.
      expect(result.timedOut).toBe(false);
      expect(result.exitCode, `stdout:\n${result.stdout}\nstderr:\n${result.stderr}`).toBe(1);
      expect(result.stdout).toContain('已被占用');

      const envPath = join(dir, '.env.local');
      expect(existsSync(envPath), 'start-dev.ps1 did not create .env.local').toBe(true);

      const raw = readFileSync(envPath, 'utf8');
      // No BOM: dotenv would otherwise fold it into the first key name.
      expect(raw.charCodeAt(0)).not.toBe(0xfeff);

      const env = readEnvFile(envPath);
      for (const key of ['ADMIN_PASSWORD', 'SESSION_SECRET', 'ENCRYPTION_KEY', 'DATABASE_PATH']) {
        expect(env.has(key), `.env.local is missing ${key}`).toBe(true);
      }
      const password = env.get('ADMIN_PASSWORD') ?? '';
      expect(password.length).toBeGreaterThanOrEqual(8);
      expect(['change-me-in-env-local', 'changeme', 'password', 'admin', 'replace-me']).not.toContain(
        password.toLowerCase(),
      );
      expect((env.get('SESSION_SECRET') ?? '').length).toBeGreaterThanOrEqual(32);
      expect(env.get('SESSION_SECRET')).not.toContain('replace-me');
      // C1: 64 hex characters, and not the public all-zero sample from .env.example.
      expect(env.get('ENCRYPTION_KEY')).toMatch(/^[0-9a-f]{64}$/);
      expect(env.get('ENCRYPTION_KEY')).not.toBe('0'.repeat(64));
      expect(env.get('DATABASE_PATH')).toBe('./data/aragon.db');

      // The operator must be able to log in: the printed password is the stored one.
      expect(result.stdout).toContain('管理口令 ADMIN_PASSWORD');
      const printed = /管理口令 ADMIN_PASSWORD\s*:\s*(\S+)/.exec(result.stdout)?.[1] ?? '';
      expect(printed).toBe(password);

      // The comment header tells the operator the file is gitignored and resettable.
      expect(raw).toContain('.gitignore');
    } finally {
      await closeServer(occupied.server);
    }
  }, 180_000);

  it('generates fresh random secrets on every fresh sandbox (no fixed defaults)', async () => {
    const dirs = [makeSandbox(), makeSandbox()];
    const occupied = await occupyPort();
    try {
      const values = [];
      for (const dir of dirs) {
        const result = await runPowerShell(
          join(dir, 'scripts', 'start-dev.ps1'),
          ['-Port', String(occupied.port), '-SkipInstall'],
          { cwd: dir, timeoutMs: 120_000 },
        );
        expect(result.exitCode).toBe(1);
        values.push(readEnvFile(join(dir, '.env.local')));
      }
      expect(values[0]?.get('ADMIN_PASSWORD')).not.toBe(values[1]?.get('ADMIN_PASSWORD'));
      expect(values[0]?.get('SESSION_SECRET')).not.toBe(values[1]?.get('SESSION_SECRET'));
      expect(values[0]?.get('ENCRYPTION_KEY')).not.toBe(values[1]?.get('ENCRYPTION_KEY'));
    } finally {
      await closeServer(occupied.server);
    }
  }, 240_000);

  it('regenerates a weak ADMIN_PASSWORD (not on any denylist) and explains why (regression)', async () => {
    const dir = makeSandbox();
    // 10 characters, not a placeholder, so a name-list-only check would call it "usable"
    // and the operator would then face 400/401 at login with no actionable hint.
    writeFileSync(join(dir, '.env.local'), 'ADMIN_PASSWORD=shortpw123\n', 'utf8');
    const occupied = await occupyPort();
    try {
      const result = await runPowerShell(
        join(dir, 'scripts', 'start-dev.ps1'),
        ['-Port', String(occupied.port), '-SkipInstall'],
        { cwd: dir, timeoutMs: 120_000 },
      );
      // The occupied port aborts the run after the env bootstrap, which is what we assert on.
      expect(result.exitCode, `stdout:\n${result.stdout}\nstderr:\n${result.stderr}`).toBe(1);

      const env = readEnvFile(join(dir, '.env.local'));
      const password = env.get('ADMIN_PASSWORD') ?? '';
      expect(password, 'weak password was not rotated').not.toBe('shortpw123');
      expect(password.length).toBeGreaterThanOrEqual(12);

      // The diagnostic must name the requirement, not just "invalid password".
      expect(result.stdout).toContain('低于脚本要求的 12 位下限');
      expect(result.stdout).toContain('已重新生成');
      // And the printed password must be the stored one, so the operator can actually log in.
      const printed = /管理口令 ADMIN_PASSWORD\s*:\s*([A-Za-z0-9_-]{12,})/.exec(result.stdout)?.[1] ?? '';
      expect(printed).toBe(password);
    } finally {
      await closeServer(occupied.server);
    }
  }, 180_000);

  it('regenerates an ADMIN_PASSWORD that cannot round-trip through .env.local (contains #)', async () => {
    const dir = makeSandbox();
    // Length is fine and it is not a placeholder, but the value would be truncated by the
    // dotenv parser, so login would fail for a reason that looks unrelated to the password.
    writeFileSync(join(dir, '.env.local'), 'ADMIN_PASSWORD=p@ss#word-123456\n', 'utf8');
    const occupied = await occupyPort();
    try {
      const result = await runPowerShell(
        join(dir, 'scripts', 'start-dev.ps1'),
        ['-Port', String(occupied.port), '-SkipInstall'],
        { cwd: dir, timeoutMs: 120_000 },
      );
      expect(result.exitCode, `stdout:\n${result.stdout}`).toBe(1);
      const env = readEnvFile(join(dir, '.env.local'));
      const password = env.get('ADMIN_PASSWORD') ?? '';
      expect(password).not.toBe('p@ss#word-123456');
      expect(password).toMatch(/^[A-Za-z0-9_-]{12,}$/);
      expect(result.stdout).toContain('含有');
      expect(result.stdout).toContain('已重新生成');
    } finally {
      await closeServer(occupied.server);
    }
  }, 180_000);

  it('keeps a strong existing ADMIN_PASSWORD instead of rotating it', async () => {
    const dir = makeSandbox();
    writeFileSync(join(dir, '.env.local'), 'ADMIN_PASSWORD=Strong-Pass-2026-x\n', 'utf8');
    const occupied = await occupyPort();
    try {
      const result = await runPowerShell(
        join(dir, 'scripts', 'start-dev.ps1'),
        ['-Port', String(occupied.port), '-SkipInstall'],
        { cwd: dir, timeoutMs: 120_000 },
      );
      expect(result.exitCode, `stdout:\n${result.stdout}`).toBe(1);
      const env = readEnvFile(join(dir, '.env.local'));
      expect(env.get('ADMIN_PASSWORD')).toBe('Strong-Pass-2026-x');
      expect(result.stdout).toContain('沿用 .env.local 中已有值');
      // The other fields are still completed.
      expect((env.get('SESSION_SECRET') ?? '').length).toBeGreaterThanOrEqual(32);
      expect(env.get('ENCRYPTION_KEY')).toMatch(/^[0-9a-f]{64}$/);
    } finally {
      await closeServer(occupied.server);
    }
  }, 180_000);

  it('ignores an inherited NODE_ENV=test so Next keeps reading .env.local (regression)', async () => {
    const dir = makeSandbox();
    const occupied = await occupyPort();
    try {
      // vitest sets NODE_ENV=test on its children. Next's env loader skips .env.local in the
      // test environment, which silently produced "ADMIN_PASSWORD is not set" servers whose
      // every login was rejected. The dev launcher must normalise that away and say so.
      const result = await runPowerShell(
        join(dir, 'scripts', 'start-dev.ps1'),
        ['-Port', String(occupied.port), '-SkipInstall'],
        { cwd: dir, env: { NODE_ENV: 'test', ADMIN_PASSWORD: 'inherited-but-wrong' }, timeoutMs: 120_000 },
      );
      expect(result.exitCode, `stdout:\n${result.stdout}`).toBe(1);
      expect(result.stdout).toContain('已忽略从父进程继承的变量');
      expect(result.stdout).toContain('NODE_ENV=test');
      expect(result.stdout).toContain('ADMIN_PASSWORD');
      // The generated .env.local still wins, exactly once.
      const env = readEnvFile(join(dir, '.env.local'));
      expect((env.get('ADMIN_PASSWORD') ?? '').length).toBeGreaterThanOrEqual(12);
    } finally {
      await closeServer(occupied.server);
    }
  }, 180_000);

  it('-SkipInstall fails fast on missing dependencies and does not touch .env.local', async () => {
    const dir = makeSandbox({ withNodeModules: false });
    const result = await runPowerShell(
      join(dir, 'scripts', 'start-dev.ps1'),
      ['-SkipInstall'],
      { cwd: dir, timeoutMs: 60_000 },
    );
    expect(result.timedOut).toBe(false);
    expect(result.exitCode).toBe(1);
    expect(result.stdout).toContain('依赖缺失');
    expect(result.stdout).toContain('npm install');
    // The dependency check runs before the env bootstrap, so nothing was generated.
    expect(existsSync(join(dir, '.env.local'))).toBe(false);
    expect(existsSync(join(dir, '.dev-server.port'))).toBe(false);
  }, 120_000);

  it('hard-fails with upgrade guidance when Node reports a version below 22.5', async () => {
    const dir = makeSandbox();
    // Simulate an old runtime without installing one: NODE_OPTIONS preloads a module
    // that rewrites process.versions.node before -p is evaluated.
    const shim = join(dir, 'fake-node-version.cjs');
    writeFileSync(
      shim,
      "Object.defineProperty(process.versions, 'node', { value: '18.0.0', configurable: true, enumerable: true });\n",
      'utf8',
    );
    const result = await runPowerShell(
      join(dir, 'scripts', 'start-dev.ps1'),
      ['-SkipInstall'],
      // node's NODE_OPTIONS tokenizer treats `\` as an escape character, so the
      // preload path is passed with forward slashes.
      { cwd: dir, env: { NODE_OPTIONS: `--require "${shim.replace(/\\/g, '/')}"` }, timeoutMs: 120_000 },
    );

    expect(result.timedOut).toBe(false);
    expect(result.exitCode, `stdout:\n${result.stdout}\nstderr:\n${result.stderr}`).toBe(1);
    expect(result.stdout).toContain('18.0.0');
    expect(result.stdout).toContain('22.5');
    // Actionable guidance, not just a failure code.
    expect(result.stdout).toMatch(/nodejs\.org|winget|nvm/);
    // The run must abort before any server or runtime artefact is produced.
    expect(existsSync(join(dir, '.dev-server.pid'))).toBe(false);
    expect(existsSync(join(dir, '.dev-server.port'))).toBe(false);
    expect(existsSync(join(dir, '.env.local'))).toBe(false);
  }, 180_000);
});

describe('scripts/stop-dev.ps1 idempotency and safety', () => {
  it('exits 0 with nothing to stop, and again on a repeat run', async () => {
    const dir = makeSandbox();
    for (const attempt of [1, 2]) {
      const result = await runPowerShell(join(dir, 'scripts', 'stop-dev.ps1'), [], {
        cwd: dir,
        timeoutMs: 60_000,
      });
      expect(result.exitCode, `attempt ${attempt}: ${result.stdout}`).toBe(0);
      expect(result.stdout).toContain('没有正在运行的开发服务器');
    }
  }, 120_000);

  it('clears a stale .dev-server.pid whose process is already gone, without failing', async () => {
    const dir = makeSandbox();
    writeFileSync(join(dir, '.dev-server.pid'), '999999\n', 'utf8');
    const result = await runPowerShell(join(dir, 'scripts', 'stop-dev.ps1'), [], {
      cwd: dir,
      timeoutMs: 60_000,
    });
    expect(result.exitCode, result.stdout).toBe(0);
    expect(existsSync(join(dir, '.dev-server.pid'))).toBe(false);
  }, 120_000);

  it('kills a dev process that still owns the recorded port (fallback path) and frees it', async () => {
    const dir = makeSandbox();
    // A node listener with a stale pid file: only the port fallback can stop it.
    // Its command line carries the sandbox path — that is what an orphaned
    // `node <root>/node_modules/next/dist/bin/next dev` looks like, and it is the
    // evidence stop-dev.ps1 now demands before it kills anything.
    const listener = spawn(
      process.execPath,
      [
        '-e',
        "require('http').createServer(()=>{}).listen(0,'127.0.0.1',function(){console.log(this.address().port)})",
        dir,
      ],
      { windowsHide: true },
    );
    spawned.push(listener);
    listener.stdout.setEncoding('utf8');
    const port = await new Promise<number>((resolve, reject) => {
      let buffer = '';
      const timer = setTimeout(() => reject(new Error('node listener reported no port')), 20_000);
      listener.stdout.on('data', (chunk: string) => {
        buffer += chunk;
        const first = buffer.split(/\r?\n/)[0]?.trim();
        if (first && /^\d+$/.test(first)) {
          clearTimeout(timer);
          resolve(Number.parseInt(first, 10));
        }
      });
    });
    writeFileSync(join(dir, '.dev-server.port'), `${port}\n`, 'utf8');
    writeFileSync(join(dir, '.dev-server.pid'), '999999\n', 'utf8');

    expect(await tcpConnectable(port), 'listener never came up').toBe(true);

    const result = await runPowerShell(join(dir, 'scripts', 'stop-dev.ps1'), [], {
      cwd: dir,
      timeoutMs: 90_000,
    });
    expect(result.exitCode, result.stdout).toBe(0);
    expect(result.stdout).toContain('已确认属于本仓库');
    expect(await tcpConnectable(port)).toBe(false);
    expect(existsSync(join(dir, '.dev-server.port'))).toBe(false);
    expect(existsSync(join(dir, '.dev-server.pid'))).toBe(false);
  }, 180_000);

  it('never kills a foreign node.exe holding the recorded port (regression: another project on the same port)', async () => {
    const dir = makeSandbox();
    // Exactly the reported hazard: another project's `next start -p <port>` is also a
    // node.exe, its name is in the allow list, and its command line never mentions this
    // repository. A stale .dev-server.port from a crashed run must not become a licence
    // to kill it.
    const listener = spawn(
      process.execPath,
      [
        '-e',
        "require('http').createServer(function(q,s){s.writeHead(200);s.end('foreign project')}).listen(0,'127.0.0.1',function(){console.log(this.address().port)})",
      ],
      { windowsHide: true },
    );
    spawned.push(listener);
    listener.stdout.setEncoding('utf8');
    const port = await new Promise<number>((resolve, reject) => {
      let buffer = '';
      const timer = setTimeout(() => reject(new Error('foreign node listener reported no port')), 20_000);
      listener.stdout.on('data', (chunk: string) => {
        buffer += chunk;
        const first = buffer.split(/\r?\n/)[0]?.trim();
        if (first && /^\d+$/.test(first)) {
          clearTimeout(timer);
          resolve(Number.parseInt(first, 10));
        }
      });
    });
    writeFileSync(join(dir, '.dev-server.port'), `${port}\n`, 'utf8');

    expect(await tcpConnectable(port), 'foreign listener never came up').toBe(true);

    const result = await runPowerShell(join(dir, 'scripts', 'stop-dev.ps1'), [], {
      cwd: dir,
      timeoutMs: 90_000,
    });

    // The foreign process must survive, and the conflict must be reported honestly:
    // a stuck port is not a clean shutdown, so the exit code is non-zero.
    expect(result.stdout).toContain('不属于本仓库');
    expect(result.exitCode).toBe(1);
    expect(await tcpConnectable(port), 'stop-dev.ps1 killed another project\'s node.exe').toBe(true);
    // The runtime artefacts are still cleaned up so the next start is not blocked by them.
    expect(existsSync(join(dir, '.dev-server.port'))).toBe(false);
    if (listener.exitCode === null) listener.kill('SIGKILL');
  }, 180_000);

  it('ignores a stale .dev-server.pid that the OS recycled to an unrelated process', async () => {
    const dir = makeSandbox();
    // PID 4 (System) is never a dev process: the recorded PID must not be trusted blindly.
    writeFileSync(join(dir, '.dev-server.pid'), '4\n', 'utf8');
    const result = await runPowerShell(join(dir, 'scripts', 'stop-dev.ps1'), [], {
      cwd: dir,
      timeoutMs: 60_000,
    });
    expect(result.timedOut).toBe(false);
    expect(result.exitCode, result.stdout).toBe(0);
    expect(result.stdout).toContain('不是本仓库的 dev 进程');
    expect(existsSync(join(dir, '.dev-server.pid'))).toBe(false);
  }, 120_000);

  it('refuses to kill an unrelated program holding the recorded port, and says so', async () => {
    const dir = makeSandbox();
    const { port } = await startForeignListener();
    writeFileSync(join(dir, '.dev-server.port'), `${port}\n`, 'utf8');
    expect(await tcpConnectable(port)).toBe(true);

    const result = await runPowerShell(join(dir, 'scripts', 'stop-dev.ps1'), [], {
      cwd: dir,
      timeoutMs: 90_000,
    });

    // Safety gate: a non-dev process must survive, and the operator gets a non-zero
    // exit so a stuck port is never reported as a clean shutdown.
    expect(result.exitCode).toBe(1);
    expect(result.stdout).toContain('非开发进程');
    expect(await tcpConnectable(port), 'stop-dev.ps1 killed a foreign process').toBe(true);
  }, 180_000);
});

describe('scripts/stop-dev.ps1 -StateDir safety (C-TEST-ISOLATION)', () => {
  it('refuses to kill a foreign listener recorded in an isolated state dir, and still clears its own records', async () => {
    // A per-case state directory must not become a licence to kill. The ownership gate that
    // protects "another project on this port" has to hold in isolated mode too, otherwise a
    // stale record in a throw-away directory could take down an unrelated program — the
    // isolation fix would have traded a flaky suite for a destructive one.
    //
    // The toolchain is a sandbox copy on purpose: `Get-ProcessOwnership` accepts a process whose
    // command line mentions the project root *or* whose ancestor chain reaches a project-owned
    // process, so a listener spawned by this test process is an "owned dev process" for the
    // repository and a genuinely foreign one only for a root it does not appear under.
    const sandbox = makeSandbox();
    const sandboxToolchain = { stopScript: join(sandbox, 'scripts', 'stop-dev.ps1'), cwd: sandbox };
    const stateDir = join(sandbox, 'isolated-foreign');
    // A state directory need not pre-exist: the scripts create it (`Resolve-StateDirectory`).
    // Creating it here makes `writeFileSync` below express the residue, not a missing directory.
    mkdirSync(stateDir, { recursive: true });
    registerStateDir(stateDir, sandboxToolchain);
    const { pidFile, portFile } = stateRecords(stateDir);
    // node.exe: the process *name* is on the script's allow list, so only the ownership evidence
    // can prevent the kill.
    const listener = spawn(
      process.execPath,
      [
        '-e',
        "require('http').createServer(function(q,s){s.writeHead(200);s.end('foreign project')}).listen(0,'127.0.0.1',function(){console.log(this.address().port)})",
      ],
      { windowsHide: true },
    );
    spawned.push(listener);
    listener.stdout.setEncoding('utf8');
    const port = await new Promise<number>((resolve, reject) => {
      let buffer = '';
      const timer = setTimeout(() => reject(new Error('foreign listener reported no port')), 20_000);
      listener.stdout.on('data', (chunk: string) => {
        buffer += chunk;
        const first = buffer.split(/\r?\n/)[0]?.trim();
        if (first && /^\d+$/.test(first)) {
          clearTimeout(timer);
          resolve(Number.parseInt(first, 10));
        }
      });
    });
    // Only the port is recorded: the PID fallback cannot help, so the port-owner gate decides.
    writeFileSync(portFile, `${port}\n`, 'utf8');
    expect(await tcpConnectable(port), 'foreign listener never came up').toBe(true);

    const stop = await runPowerShell(sandboxToolchain.stopScript, ['-StateDir', stateDir], {
      cwd: sandbox,
      timeoutMs: 120_000,
    });

    // A stuck port is not a clean shutdown, and the operator is told whose process holds it.
    expect(stop.exitCode, `${stop.stdout}${stop.stderr}`).toBe(1);
    expect(stop.stdout).toContain('不属于本仓库');
    expect(await tcpConnectable(port), "stop-dev.ps1 -StateDir killed another project's node.exe").toBe(true);
    // The isolated stop still cleans up *its own* runtime records so the next start is free.
    expect(existsSync(portFile), 'the isolated stop left .dev-server.port behind').toBe(false);
    expect(existsSync(pidFile), 'the isolated stop left .dev-server.pid behind').toBe(false);
    expect(isolatedRecordsCleared(stateDir)).toBe(true);
    if (listener.exitCode === null) listener.kill('SIGKILL');
  }, 240_000);
});

describe('scripts/test-api.ps1 failure semantics', () => {
  it('exits non-zero when an assertion fails and still runs the finally cleanup', async () => {
    // Force the very first assertion to fail by handing the script a port that is
    // already taken by a non-dev process, so start-dev.ps1 refuses to start.
    const stateDir = makeStateDir('first-assert');
    // Even a run that dies on its first assertion gets its own database file: nothing this
    // case does may write into the developer's data/aragon.db (C-TEST-ISOLATION).
    const databasePath = join(stateDir, 'first-assert.db');
    const { port } = await startForeignListener();
    try {
      const result = await runPowerShell(
        TEST_API_SCRIPT,
        ['-StateDir', stateDir, '-DatabasePath', databasePath, '-Port', String(port), '-SkipInstall'],
        { cwd: PROJECT_ROOT, timeoutMs: 600_000 },
      );

      expect(result.timedOut).toBe(false);
      // Acceptance: any failed assertion must surface as a non-zero exit code.
      expect(result.exitCode, result.stdout.slice(-2000)).toBe(1);
      expect(result.stdout).toContain('FAIL');
      expect(result.stdout).toMatch(/RESULT:\s*\d+\/\d+ PASS,\s*[1-9]\d* FAIL/);
      expect(result.stdout).not.toContain('全部断言通过');

      // The finally block must still have attempted the shutdown script.
      expect(result.stdout).toContain('AragonRouter 开发服务器停止器');
      // The foreign listener is not a dev process: it must still be alive.
      expect(await tcpConnectable(port), 'test-api.ps1 killed a foreign process').toBe(true);
      // And the run must not have written anything into the repository root.
      expectRepoRootRecordsUntouched('first-assert failure case');
    } finally {
      // Order matters: the foreign listener belongs to `spawned`, so it is reaped here — the
      // "test-api.ps1 did not kill it" assertion already ran inside the body.
      await stopIsolatedServer(stateDir, 'first-assert failure case');
      for (const child of spawned) {
        if (child.exitCode === null) child.kill('SIGKILL');
      }
    }
  }, 720_000);
});

describe('scripts/test-api.ps1 mid-run failure semantics (regression: the finally must still stop the service)', () => {
  /**
   * Both cases below fail *after* the dev server is up and already recorded, which is the
   * path no earlier test covered: the old suite only proved that the very first assertion
   * failing (start-dev.ps1 refusing an occupied port) leads to a non-zero exit, and a static
   * grep confirmed the finally block merely *mentions* stop-dev.ps1. Neither showed that a
   * run dying in the middle actually releases the port.
   *
   * Assertions therefore look at the observable end state: exit code, the finally's own
   * verification line, the recorded PID being gone, and .dev-server.pid / .dev-server.port
   * being cleaned up. Port probes are done against the repository's own listeners (not a bare
   * TCP connect), because other suites run in parallel and may legitimately take a freed port.
   *
   * Each case owns an isolated `-StateDir`, so the records it inspects are its own and a
   * server left behind by someone else can neither satisfy nor break these assertions.
   */

  /** Wait until the scripts have recorded a live server in `stateDir`. */
  async function waitForRecordedServer(stateDir: string, timeoutMs: number): Promise<{ port: number; pid: number }> {
    return withObservation(
      waitFor(() => readStateRecords(stateDir), {
        timeoutMs,
        intervalMs: 250,
        label: 'test-api.ps1 never recorded a running dev server',
      }),
      () => stateDir + ' — ' + describeStateRecords(stateDir),
    );
  }

  /** Listening ports of processes whose command line mentions the repository root. */
  function repoListenerPorts(): Promise<number[]> {
    return repoOwnedListenerPorts();
  }

  it('stops the server and releases the port when the run is aborted mid-way (-AbortAfterStep)', async () => {
    const stateDir = makeStateDir('abort');
    // Own database file: an aborted run must not leave rows in (or read history from) the
    // developer's data/aragon.db.
    const databasePath = join(stateDir, 'abort.db');
    try {
      // Fatal abort after the 10th assertion: the server is up, a key and two providers exist.
      const run = runPowerShell(
        TEST_API_SCRIPT,
        ['-StateDir', stateDir, '-DatabasePath', databasePath, '-SkipInstall', '-AbortAfterStep', '10'],
        { cwd: PROJECT_ROOT, timeoutMs: 900_000 },
      );
      const recorded = await waitForRecordedServer(stateDir, 180_000);
      const result = await run;

      expect(result.timedOut).toBe(false);
      expect(result.exitCode, result.stdout.slice(-3000)).toBe(1);
      expect(result.stdout).toContain('FATAL 运行被中断');
      // Ordinary assertion printing must not claim success on an aborted run.
      expect(result.stdout).not.toContain('全部断言通过');
      // The finally must not only call stop-dev.ps1 but verify the outcome.
      expect(result.stdout).toContain('收尾停机完成');

      expect(await repoListenerPorts(), 'a dev server is still listening after the aborted run').not.toContain(
        recorded.port,
      );
      expect(processAlive(recorded.pid), `recorded dev PID ${recorded.pid} survived the finally cleanup`).toBe(false);
      // The aborted run kept its database out of the repository: -DatabasePath was really used.
      expect(existsSync(databasePath), '-DatabasePath was not used for the aborted run').toBe(true);
      await expectStateRecordsCleared(stateDir, 'aborted mid-way run');
      expectRepoRootRecordsUntouched('aborted mid-way run');
    } finally {
      await stopIsolatedServer(stateDir, 'aborted mid-way run');
    }
  }, 900_000);

  it('stops the server and releases the port when the stub upstream dies mid-run', async () => {
    const stateDir = makeStateDir('stub-death');
    // Own database file (same reason as the aborted run above).
    const databasePath = join(stateDir, 'stub-death.db');
    try {
      // The stub exits right after the first relayed upstream request (the provider
      // connectivity probe), so the assertions *after* the server is up start failing.
      const run = runPowerShell(TEST_API_SCRIPT, ['-StateDir', stateDir, '-DatabasePath', databasePath, '-SkipInstall'], {
        cwd: PROJECT_ROOT,
        timeoutMs: 900_000,
        env: { STUB_EXIT_AFTER_REQUESTS: '1' },
      });
      const recorded = await waitForRecordedServer(stateDir, 180_000);
      const result = await run;

      expect(result.timedOut).toBe(false);
      expect(result.exitCode, result.stdout.slice(-3000)).toBe(1);
      expect(result.stdout).toMatch(/RESULT:\s*\d+\/\d+ PASS,\s*[1-9]\d* FAIL/);
      // The mid-run failure must be diagnosed, not reported as a clean run.
      expect(result.stdout).not.toContain('全部断言通过');
      // Mid-run failures still reach the shutdown steps, and the finally re-verifies them.
      expect(result.stdout).toContain('收尾停机完成');

      expect(await repoListenerPorts(), 'a dev server is still listening after the failed run').not.toContain(
        recorded.port,
      );
      expect(processAlive(recorded.pid), `recorded dev PID ${recorded.pid} survived the failed run`).toBe(false);
      // Same isolation guarantee for the failing run: its rows never entered data/aragon.db.
      expect(existsSync(databasePath), '-DatabasePath was not used for the failed run').toBe(true);
      await expectStateRecordsCleared(stateDir, 'stub-death run');
      expectRepoRootRecordsUntouched('stub-death run');
    } finally {
      await stopIsolatedServer(stateDir, 'stub-death run');
    }
  }, 900_000);
});

describe('scripts/test-api.ps1 -KeepServer', () => {
  it('really keeps the server, then the case itself stops it and leaves no record behind', async () => {
    const stateDir = makeStateDir('keep-server');
    const databasePath = join(stateDir, 'keep-server.db');
    const { pidFile, portFile } = stateRecords(stateDir);

    const result = await runPowerShellToFile(
      TEST_API_SCRIPT,
      ['-KeepServer', '-SkipInstall', '-StateDir', stateDir, '-DatabasePath', databasePath],
      { cwd: PROJECT_ROOT, timeoutMs: 600_000, logDir: join(stateDir, '.dev-logs') },
    );

    expect(result.timedOut).toBe(false);
    expect(result.exitCode, result.stdout.slice(-4000)).toBe(0);
    expect(result.stdout).toMatch(/RESULT:\s*\d+\/\d+ PASS,\s*0 FAIL/);

    // The regression: -KeepServer must skip the stop steps themselves, not only the
    // finally fallback (the old build stopped the server and asserted the port was free).
    expect(result.stdout).toContain('保留现场（-KeepServer）');
    expect(result.stdout).not.toContain('停机（scripts/stop-dev.ps1）后端口释放');
    expect(result.stdout).not.toContain('重复执行 stop-dev.ps1 幂等');
    expect(result.stdout).not.toContain('全部断言通过：转发、流式、鉴权、日志、统计、启停链路均正常');
    // The run was isolated: its records live in -StateDir and it says so.
    expect(result.stdout).toContain(stateDir);

    // And the scene must really still be there for manual debugging — in its own state dir.
    expect(existsSync(portFile), '.dev-server.port was removed despite -KeepServer').toBe(true);
    expect(existsSync(pidFile), '.dev-server.pid was removed despite -KeepServer').toBe(true);
    // The kept records must hold *real* values, not a truncated or garbage file: a kept pid
    // file that no longer parses would mean -KeepServer wrote an unusable record.
    expect(
      readFileSync(pidFile, 'utf8').trim(),
      'the kept .dev-server.pid is not a PID',
    ).toMatch(/^\d+$/);
    const kept = requireStateRecords(stateDir, '-KeepServer case');
    expect(kept.port).toBeGreaterThan(0);
    expect(kept.pid).toBeGreaterThan(0);
    expect(readFileSync(portFile, 'utf8').trim()).toBe(String(kept.port));
    expect(await tcpConnectable(kept.port), 'kept server is not reachable').toBe(true);
    // A clean DATABASE_PATH is what keeps the usage-statistics assertion honest: the file is
    // this case's own, so no earlier run's request_logs rows can skew the totals.
    expect(existsSync(databasePath), '-DatabasePath was not used for the run').toBe(true);

    // The case must clean up after itself instead of leaving the server for the next one.
    try {
      // The operator can keep working against it: the admin endpoint still answers.
      expect(await tcpConnectable(kept.port)).toBe(true);
    } finally {
      await stopIsolatedServer(stateDir, '-KeepServer case');
    }

    const deadline = Date.now() + 20_000;
    while (Date.now() < deadline && (await tcpConnectable(kept.port))) {
      await new Promise((resolve) => setTimeout(resolve, 300));
    }
    expect(await tcpConnectable(kept.port), 'port still open after the final stop').toBe(false);
    expect(existsSync(portFile)).toBe(false);
    expect(existsSync(pidFile)).toBe(false);
    expectRepoRootRecordsUntouched('-KeepServer case');
  }, 900_000);
});

describe('scripts/start-dev.ps1 -Foreground', () => {
  it('records PID, port and dev.log like the background mode, and serves until it is killed (C11)', async () => {
    // The regression this guards: with a dev server already recorded anywhere the script
    // looks, -Foreground printed "开发服务器已在运行，无需重复启动" and exited 0 without ever
    // writing pid+port, so this case waited 126 s and failed. An isolated -StateDir plus an
    // explicitly chosen free port makes the case independent of what the machine runs.
    const stateDir = makeStateDir('foreground');
    const freePort = await findFreePort();
    // The real dev server must not open the developer's data/aragon.db: -DatabasePath pins this
    // run to a throw-away file inside the case's own state directory (C-TEST-ISOLATION).
    const databasePath = join(stateDir, 'foreground.db');
    // A marker row inside the case's own database, written before the server starts: it is the
    // only thing that can prove the dev server opened *this* file (see the assertion below).
    seedRegistrationDisabled(databasePath);
    const { pidFile, portFile } = stateRecords(stateDir);
    const logFile = join(stateDir, '.dev-logs', 'dev.log');
    /** Loopback URL of *this* run (never the repository's own instance on 3000). */
    const baseUrl = `http://127.0.0.1:${freePort}`;

    const child = spawn(
      'powershell',
      [
        '-NoProfile',
        '-ExecutionPolicy',
        'Bypass',
        '-File',
        START_SCRIPT,
        '-Foreground',
        '-Port',
        String(freePort),
        '-SkipInstall',
        '-StateDir',
        stateDir,
        '-DatabasePath',
        databasePath,
      ],
      { cwd: PROJECT_ROOT, windowsHide: true },
    );
    spawned.push(child);
    let output = '';
    child.stdout.setEncoding('utf8');
    child.stderr.setEncoding('utf8');
    child.stdout.on('data', (chunk: string) => {
      output += chunk;
    });
    child.stderr.on('data', (chunk: string) => {
      output += chunk;
    });

    try {
      // C11 applies to the foreground mode too: port file, pid file and dev.log. The
      // predicate returns the records themselves so a timeout reports what was on disk.
      await withObservation(
        waitFor(
          () => {
            const records = readStateRecords(stateDir);
            return records !== null && records.port === freePort ? records : null;
          },
          {
            timeoutMs: 120_000,
            intervalMs: 250,
            label: `foreground run never recorded pid+port for ${freePort}`,
          },
        ),
        () => describeStateRecords(stateDir),
      );

      expect(output).toContain('前台模式运行');
      // Never short-circuited into "already running": this run owns its own state.
      expect(output).not.toContain('开发服务器已在运行，无需重复启动');

      // The server must actually answer on that port while the script runs, and the script
      // must announce the URL the operator should open.
      const deadline = Date.now() + 120_000;
      let ready = false;
      while (Date.now() < deadline) {
        if (await tcpConnectable(freePort)) {
          ready = true;
          break;
        }
        if (child.exitCode !== null) break;
        await new Promise((resolve) => setTimeout(resolve, 500));
      }
      expect(ready, `foreground server never answered on ${freePort}; output: ${output.slice(-1500)}`).toBe(true);

      // Wait for the readiness banner (printed after the HTTP probe succeeds).
      await withObservation(
        waitFor(
          () => output.includes(`http://127.0.0.1:${freePort}`) && output.includes('开发服务器已就绪（前台模式）'),
          { timeoutMs: 120_000, intervalMs: 250, label: 'no readiness banner' },
        ),
        () => `output tail: ${output.slice(-800) || '<empty>'}`,
      );

      // dev output goes to the *isolated* .dev-logs/dev.log even in foreground mode (and is
      // echoed live) — the repository's own .dev-logs is left alone.
      await withObservation(
        waitFor(() => fileHasContent(logFile), {
          timeoutMs: 60_000,
          intervalMs: 250,
          label: `${logFile} stayed empty`,
        }),
        () => `${logFile} bytes: ${sizeOfFile(logFile)}`,
      );
      expect(readFileSync(logFile, 'utf8').length).toBeGreaterThan(0);

      // And the run really used its own database file, not the repository's data/aragon.db:
      // the whole point of -DatabasePath is that a test run cannot mutate the developer's data.
      // A file merely appearing proves nothing — `next dev` compiles first, the readiness probe
      // (`GET /api/admin/session` without a cookie) answers 401 before any table is read, and the
      // empty file the driver creates is 4096 bytes of header. So the case seeds one distinctive
      // row *before* the run (`registration_enabled='0'`) and asserts the live server reports it:
      // `GET /api/auth/session` reads that table on every call, and a server that ignored
      // -DatabasePath (i.e. used data/aragon.db, where the row is missing) must answer `true`.
      const sessionBody = await withObservation(
        waitFor(
          async () => {
            try {
              const response = await fetch(`${baseUrl}/api/auth/session`);
              if (response.status !== 200) return null;
              const body = (await response.json()) as {
                data?: { user?: unknown; registration?: { enabled?: unknown } };
              };
              return body.data?.registration?.enabled === false ? body : null;
            } catch {
              return null;
            }
          },
          {
            timeoutMs: 120_000,
            intervalMs: 500,
            label:
              `${baseUrl}/api/auth/session never reported registration.enabled=false, so the ` +
              `dev server did not read ${databasePath} (-DatabasePath not honoured)`,
          },
        ),
        () => `db bytes: ${sizeOfFile(databasePath)}, output tail: ${output.slice(-800) || '<empty>'}`,
      );
      expect(sessionBody.data?.user ?? null, 'a guest session probe must not report a user').toBeNull();
      expect(existsSync(databasePath), `-DatabasePath file ${databasePath} disappeared`).toBe(true);
      expect(sizeOfFile(databasePath), `${databasePath} is empty`).toBeGreaterThan(0);
    } finally {
      if (child.exitCode === null) {
        // Kill the whole tree (powershell -> npm.cmd -> node), then make sure the
        // port really is released so the suite leaves nothing behind.
        spawn('cmd', ['/c', 'taskkill', '/PID', String(child.pid), '/T', '/F'], { windowsHide: true });
        const deadline = Date.now() + 30_000;
        while (Date.now() < deadline && (await tcpConnectable(freePort))) {
          await new Promise((resolve) => setTimeout(resolve, 500));
        }
      }
      await stopIsolatedServer(stateDir, 'foreground case');
      expect(await tcpConnectable(freePort), `port ${freePort} still open after the foreground run`).toBe(false);
      expect(existsSync(portFile)).toBe(false);
      expect(existsSync(pidFile)).toBe(false);
      expectRepoRootRecordsUntouched('foreground case');
    }
  }, 720_000);
  it('ignores a live instance recorded in the project root and serves on its own free port', async () => {
    // The acceptance criterion "start-dev.ps1 -Foreground 用例使用独立空闲端口，不再被『开发服务器已在
    // 运行』短路", reduced to its mechanics and made deterministic: the project root (here a sandbox
    // whose `npm run dev` starts a fake server, so the case stays fast) already records a live
    // repo-owned instance, and -Foreground must still start its own one on its own port.
    //
    // Before the fix this exact situation printed "开发服务器已在运行，无需重复启动" and exited 0 without
    // writing pid+port at all, so the caller waited for records that never came.
    const sandbox = makeStartSandbox();
    const stateDir = join(sandbox, 'foreground-isolated');
    const freePort = await findFreePort();
    // Same registration as the other sandbox cases: if this case dies before its own stop, the
    // sandbox toolchain — not this repository's — is what can still reap the instance.
    const sandboxToolchain = { stopScript: join(sandbox, 'scripts', 'stop-dev.ps1'), cwd: sandbox };
    registerStateDir(stateDir, sandboxToolchain);
    // The residual instance sits in the project root *without* -StateDir, i.e. exactly where an
    // operator's leftover dev server (or the reporter's port-3000 one) lives.
    const decoy = await startDecoyRepoDevServer(sandbox);
    const { pidFile, portFile } = stateRecords(stateDir);
    const decoyPortFile = join(sandbox, '.dev-server.port');
    const decoyPidFile = join(sandbox, '.dev-server.pid');

    const child = spawn(
      'powershell',
      [
        '-NoProfile',
        '-ExecutionPolicy',
        'Bypass',
        '-File',
        join(sandbox, 'scripts', 'start-dev.ps1'),
        '-Foreground',
        '-Port',
        String(freePort),
        '-SkipInstall',
        '-StateDir',
        stateDir,
      ],
      { cwd: sandbox, windowsHide: true },
    );
    spawned.push(child);
    let output = '';
    child.stdout.setEncoding('utf8');
    child.stderr.setEncoding('utf8');
    child.stdout.on('data', (chunk: string) => {
      output += chunk;
    });
    child.stderr.on('data', (chunk: string) => {
      output += chunk;
    });

    try {
      await withObservation(
        waitFor(
          () => {
            const records = readStateRecords(stateDir);
            return records !== null && records.port === freePort ? records : null;
          },
          {
            timeoutMs: 120_000,
            intervalMs: 250,
            label: `isolated foreground run never recorded pid+port for ${freePort}`,
          },
        ),
        () => describeStateRecords(stateDir),
      );

      expect(output).toContain('前台模式运行');
      // Never short-circuited into the project-root instance.
      expect(output).not.toContain('开发服务器已在运行，无需重复启动');
      expect(output).not.toContain('未被采用');

      await withObservation(
        waitFor(() => tcpConnectable(freePort), {
          timeoutMs: 120_000,
          intervalMs: 500,
          label: `nothing answered on ${freePort}`,
        }),
        () => `output tail: ${output.slice(-800) || '<empty>'}`,
      );

      // Two independent instances, each recording its own port: the isolated run did not take over,
      // rewrite or stop the project-root one.
      expect(await tcpConnectable(decoy.port), 'the project-root instance stopped serving').toBe(true);
      expect(readFileSync(decoyPortFile, 'utf8').trim()).toBe(String(decoy.port));
      expect(readFileSync(decoyPidFile, 'utf8').trim()).toBe(String(decoy.pid));
    } finally {
      if (child.exitCode === null) {
        // Kill the whole tree (powershell -> npm.cmd -> node), then let the port go.
        spawn('cmd', ['/c', 'taskkill', '/PID', String(child.pid), '/T', '/F'], { windowsHide: true });
        const deadline = Date.now() + 30_000;
        while (Date.now() < deadline && (await tcpConnectable(freePort))) {
          await new Promise((resolve) => setTimeout(resolve, 500));
        }
      }
      await stopIsolatedServer(stateDir, 'isolated foreground case', sandboxToolchain);
      expect(
        await tcpConnectable(freePort),
        `port ${freePort} still open after the isolated foreground run`,
      ).toBe(false);
      expect(existsSync(portFile)).toBe(false);
      expect(existsSync(pidFile)).toBe(false);
      // The isolated stop is scoped to its own state directory: the project-root instance and its
      // records must survive, which is the "不互相污染" half of the acceptance criterion.
      expect(
        await tcpConnectable(decoy.port),
        'stop-dev.ps1 -StateDir stopped the project-root instance',
      ).toBe(true);
      expect(existsSync(decoyPortFile)).toBe(true);
      expect(existsSync(decoyPidFile)).toBe(true);
      for (const spawnedChild of spawned) {
        if (spawnedChild.exitCode === null) spawnedChild.kill('SIGKILL');
      }
    }
  }, 300_000);
});

describe('scripts/start-dev.ps1 isolation (C-TEST-ISOLATION)', () => {
  it('starts its own instance although the project root records a live dev server', async () => {
    // The exact machine state that used to break the suite: a dev server that belongs to
    // this repository is recorded in the project root (here: a sandbox whose npm dev
    // script starts a fake server, so the case stays fast). An isolated run must not read
    // that record, must not reuse that server, and must not touch it either.
    const sandbox = makeStartSandbox();
    const stateDir = join(sandbox, 'run-state');
    // An explicitly chosen free port instead of the script's own 3000-3049 allocator: a sandbox
    // instance that somehow survived this case would then sit outside the range the *next* run
    // allocates from, so it could never short-circuit that run's -Foreground case either. Nothing
    // here may assume 3000 (or any fixed port) is free.
    const freePort = await findFreePort();
    // The instance this case starts belongs to the *sandbox* toolchain, so the sandbox's own
    // `stop-dev.ps1` (with the sandbox as cwd) is the only script that can prove ownership of it.
    // Carrying that toolchain along lets the finally below — and `afterEach` as a second net —
    // reap the instance even when an assertion dies before the case stops it itself.
    const sandboxToolchain = { stopScript: join(sandbox, 'scripts', 'stop-dev.ps1'), cwd: sandbox };
    registerStateDir(stateDir, sandboxToolchain);
    const { pidFile, portFile } = stateRecords(stateDir);
    const decoy = await startDecoyRepoDevServer(sandbox);
    // Known only once the run recorded them; a case that dies earlier started no instance.
    let ownPort: number | null = null;

    try {
      // A *file* transcript, not a pipe: the start script leaves a dev server running in the
      // background, and its grandchildren inherit (and never close) the pipe, so the parent's
      // 'close' event would never fire.
      const start = await runPowerShellToFile(
        join(sandbox, 'scripts', 'start-dev.ps1'),
        ['-Port', String(freePort), '-SkipInstall', '-StateDir', stateDir, '-TimeoutSeconds', '60'],
        { cwd: sandbox, timeoutMs: 240_000, logDir: join(sandbox, '.dev-logs') },
      );

      expect(start.timedOut).toBe(false);
      expect(start.exitCode, start.stdout).toBe(0);
      // The short-circuit message belongs to the non-isolated path only.
      expect(start.stdout).not.toContain('开发服务器已在运行，无需重复启动');
      expect(start.stdout).toContain('运行期状态目录');
      expect(start.stdout).toContain('开发服务器已就绪');

      // Its own port, and its own records in the isolated directory.
      const own = requireStateRecords(stateDir, 'sandbox isolation case');
      ownPort = own.port;
      // The requested port is the one that got served, and it is the case's own choice.
      expect(start.stdout).toContain(`使用指定端口：${freePort}`);
      expect(own.port).toBe(freePort);
      expect(own.port).toBeGreaterThan(0);
      expect(own.port).not.toBe(decoy.port);
      expect(existsSync(join(stateDir, '.dev-logs', 'dev.log'))).toBe(true);
      expect(await tcpConnectable(own.port), 'the isolated instance is not reachable').toBe(true);

      // The decoy's records were neither rewritten nor deleted.
      expect(readFileSync(join(sandbox, '.dev-server.port'), 'utf8').trim()).toBe(String(decoy.port));
      expect(readFileSync(join(sandbox, '.dev-server.pid'), 'utf8').trim()).toBe(String(decoy.pid));

      // Stopping the isolated run must leave the project-root instance alone.
      await stopIsolatedServer(stateDir, 'sandbox isolation case', sandboxToolchain);
      expect(await tcpConnectable(own.port), 'the isolated instance survived its own stop').toBe(false);
      expect(await tcpConnectable(decoy.port), 'stop-dev.ps1 -StateDir killed the project-root server').toBe(true);
      expect(existsSync(join(sandbox, '.dev-server.port'))).toBe(true);
      expect(existsSync(join(sandbox, '.dev-server.pid'))).toBe(true);
    } finally {
      // Unconditional, and `stop-dev.ps1 -StateDir` is idempotent (exit 0 with nothing to stop), so
      // an already-stopped run costs one cheap no-op. This is the call that matters on the failure
      // path: an assertion above can throw *before* the in-body stop, and the instance the case
      // started would otherwise outlive it — its port is allocated from the script's own 3000-3049
      // range, outside the repository-owned listener audit `afterAll` performs.
      await stopIsolatedServer(stateDir, 'sandbox isolation case (finally cleanup)', sandboxToolchain);
      expect(existsSync(portFile), 'the finally left .dev-server.port behind').toBe(false);
      expect(existsSync(pidFile), 'the finally left .dev-server.pid behind').toBe(false);
      if (ownPort !== null) {
        await withObservation(
          waitFor(async () => ((await tcpConnectable(ownPort as number)) ? false : true), {
            timeoutMs: 30_000,
            intervalMs: 250,
            label: `isolated instance still answers on ${ownPort} after the finally cleanup`,
          }),
          () => `port ${String(ownPort)}, ${describeStateRecords(stateDir)}`,
        );
      }
      for (const spawnedChild of spawned) {
        if (spawnedChild.exitCode === null) spawnedChild.kill('SIGKILL');
      }
    }
  }, 300_000);

  it('reuses only its own recorded instance, and two identical cycles end the same way', async () => {
    // "同一命令连续跑两次结果一致": the second start inside one state directory reuses the
    // first instance instead of starting a second one, and a whole start/stop cycle can be
    // repeated without the previous cycle's records changing the outcome.
    const sandbox = makeStartSandbox();
    const sandboxToolchain = { stopScript: join(sandbox, 'scripts', 'stop-dev.ps1'), cwd: sandbox };
    const observed: { port: number; reused: boolean }[] = [];

    for (const cycle of [1, 2]) {
      const stateDir = join(sandbox, `cycle-${cycle}`);
      // Each cycle gets its own explicitly chosen free port (the script's 3000-3049 allocator is
      // only the documented default, never an assumption); the *second* start in a cycle reuses
      // the instance the first one recorded, whatever port that was.
      const cyclePort = await findFreePort();
      registerStateDir(stateDir, sandboxToolchain);
      try {
        const first = await runPowerShellToFile(
          join(sandbox, 'scripts', 'start-dev.ps1'),
          ['-Port', String(cyclePort), '-SkipInstall', '-StateDir', stateDir, '-TimeoutSeconds', '60'],
          { cwd: sandbox, timeoutMs: 240_000, logDir: join(sandbox, `.dev-logs-cycle-${cycle}`) },
        );
        expect(first.exitCode, `cycle ${cycle} first start:\n${first.stdout}`).toBe(0);
        expect(first.stdout).not.toContain('开发服务器已在运行，无需重复启动');
        const recorded = requireStateRecords(stateDir, `cycle ${cycle}`);
        expect(recorded.pid).toBeGreaterThan(0);
        expect(recorded.port).toBe(cyclePort);

        const second = await runPowerShellToFile(
          join(sandbox, 'scripts', 'start-dev.ps1'),
          ['-Port', String(cyclePort), '-SkipInstall', '-StateDir', stateDir, '-TimeoutSeconds', '60'],
          { cwd: sandbox, timeoutMs: 240_000, logDir: join(sandbox, `.dev-logs-cycle-${cycle}`) },
        );
        expect(second.exitCode, `cycle ${cycle} second start:\n${second.stdout}`).toBe(0);
        expect(second.stdout).toContain('开发服务器已在运行，无需重复启动');
        expect(requireStateRecords(stateDir, `cycle ${cycle} reuse`).port).toBe(recorded.port);

        observed.push({ port: recorded.port, reused: second.stdout.includes('开发服务器已在运行') });
      } finally {
        await stopIsolatedServer(stateDir, `cycle ${cycle}`, sandboxToolchain);
      }
    }

    // Both cycles behaved identically: same reuse semantics, no residue-induced failure.
    expect(observed).toHaveLength(2);
    expect(observed.map((entry) => entry.reused)).toEqual([true, true]);
    expect(observed[0]?.port).toBeGreaterThan(0);
    expectRepoRootRecordsUntouched('start/stop cycles');
  }, 600_000);

  it('starts a fresh instance in a state directory left behind by a hard-killed run', async () => {
    // "同一命令连续跑两次结果一致" also has to hold when the first run never got to shut down:
    // a crashed / taskkilled run leaves .dev-server.pid and .dev-server.port pointing at a dead
    // process and a port nobody serves. The next run must clean that residue up and start anyway,
    // instead of short-circuiting on "已运行" or refusing its own stale port.
    const sandbox = makeStartSandbox();
    const sandboxToolchain = { stopScript: join(sandbox, 'scripts', 'stop-dev.ps1'), cwd: sandbox };
    const stateDir = join(sandbox, 'crashed-run-state');
    registerStateDir(stateDir, sandboxToolchain);
    const port = await findFreePort();
    const { pidFile, portFile } = stateRecords(stateDir);
    let crashedPid = 0;

    try {
      const first = await runPowerShellToFile(
        join(sandbox, 'scripts', 'start-dev.ps1'),
        ['-Port', String(port), '-SkipInstall', '-StateDir', stateDir, '-TimeoutSeconds', '60'],
        { cwd: sandbox, timeoutMs: 240_000, logDir: join(sandbox, '.dev-logs-crash') },
      );
      expect(first.exitCode, first.stdout).toBe(0);
      crashedPid = requireStateRecords(stateDir, 'crashed run').pid;
      expect(await tcpConnectable(port), 'the first run never served its port').toBe(true);

      // Kill the whole tree the way a crash, a reboot or an operator's taskkill would: the script
      // gets no chance to remove its own records.
      spawn('cmd', ['/c', 'taskkill', '/PID', String(crashedPid), '/T', '/F'], { windowsHide: true });
      await withObservation(
        waitFor(() => (processAlive(crashedPid) ? false : true), {
          timeoutMs: 30_000,
          intervalMs: 250,
          label: `dev process ${crashedPid} survived taskkill`,
        }),
        () => `records: ${describeStateRecords(stateDir)}`,
      );
      // The stale records must still be there — that is the residue the second run has to survive.
      expect(existsSync(pidFile), 'the hard kill left no stale .dev-server.pid to recover from').toBe(true);
      expect(existsSync(portFile), 'the hard kill left no stale .dev-server.port to recover from').toBe(true);
      expect(readStateRecords(stateDir)?.pid).toBe(crashedPid);
      await withObservation(
        waitFor(async () => ((await tcpConnectable(port)) ? false : true), {
          timeoutMs: 30_000,
          intervalMs: 250,
          label: `port ${port} was not released after the hard kill`,
        }),
        () => `records: ${describeStateRecords(stateDir)}`,
      );

      const second = await runPowerShellToFile(
        join(sandbox, 'scripts', 'start-dev.ps1'),
        ['-Port', String(port), '-SkipInstall', '-StateDir', stateDir, '-TimeoutSeconds', '60'],
        { cwd: sandbox, timeoutMs: 240_000, logDir: join(sandbox, '.dev-logs-crash') },
      );
      expect(second.exitCode, second.stdout).toBe(0);
      // Neither short-circuited into the dead instance nor refused its stale port.
      expect(second.stdout).not.toContain('开发服务器已在运行，无需重复启动');
      expect(second.stdout).toContain('开发服务器已就绪');
      const recovered = requireStateRecords(stateDir, 'recovered run');
      expect(recovered.port).toBe(port);
      expect(recovered.pid).toBeGreaterThan(0);
      expect(recovered.pid, 'the second run recorded the dead PID of the killed run').not.toBe(crashedPid);
      expect(await tcpConnectable(port), 'the recovered run does not serve its own port').toBe(true);
    } finally {
      // Idempotent: nothing to stop when the case died before the second start.
      await stopIsolatedServer(stateDir, 'crashed-run case', sandboxToolchain);
      expect(existsSync(portFile), 'the finally left .dev-server.port behind').toBe(false);
      expect(existsSync(pidFile), 'the finally left .dev-server.pid behind').toBe(false);
      await withObservation(
        waitFor(async () => ((await tcpConnectable(port)) ? false : true), {
          timeoutMs: 30_000,
          intervalMs: 250,
          label: `port ${port} still open after the crashed-run cleanup`,
        }),
        () => `pid ${crashedPid}, ${describeStateRecords(stateDir)}`,
      );
      expectRepoRootRecordsUntouched('crashed-run case');
    }
  }, 600_000);
});

describe('scripts/test-api.ps1 usage statistics ([18]) with historical data', () => {
  it('does not turn red because the database already holds rows from earlier runs', async () => {
    /**
     * The reported failure: on a reused `data/aragon.db`, `[18]` compared `totals.requests`
     * (a COUNT over the statistics window) against a log page filtered by `now - 24h`, and
     * the statistics window actually starts at the first *hour bucket* of the 24h series, so
     * up to one hour of older rows were counted on one side only. With history in the
     * database the two numbers differed and the assertion went red for a reason that had
     * nothing to do with the gateway.
     *
     * This case reproduces exactly that state: a database that already contains a row
     * *inside* the last 24 hours but *before* the statistics window starts.
     */
    const stateDir = makeStateDir('stats-history');
    const databasePath = join(stateDir, 'history.db');
    // One second before the window a run started now would use: inside the last 24 hours,
    // outside the 24 hourly buckets the statistics sum over.
    const hourMs = 3_600_000;
    const windowStart = Math.floor(Date.now() / hourMs) * hourMs - 23 * hourMs;
    seedHistoricalRequestLog(databasePath, windowStart - 1_000);

    try {
      const result = await runPowerShell(
        TEST_API_SCRIPT,
        ['-StateDir', stateDir, '-DatabasePath', databasePath, '-SkipInstall'],
        { cwd: PROJECT_ROOT, timeoutMs: 900_000 },
      );

      expect(result.timedOut).toBe(false);
      expect(result.exitCode, `stdout tail:\n${result.stdout.slice(-4000)}`).toBe(0);
      expect(result.stdout).toMatch(/RESULT:\s*\d+\/\d+ PASS,\s*0 FAIL/);
      // [18] specifically: it must be a PASS, and it must have compared against a baseline
      // rather than trusting an absolute number.
      const statLine = result.stdout
        .split(/\r?\n/)
        .find((line) => /^\s*(PASS|FAIL)\s+\[18\]/.test(line));
      expect(statLine, 'the usage-statistics assertion never reported a verdict').toBeDefined();
      expect(statLine).toContain('PASS');
      expect(result.stdout).toContain('本次运行新增统计 3 条');
      // The historical row is still served by the logs endpoint; it just must not be
      // counted as traffic of this run.
      expect(result.stdout).toContain('窗口内日志');
      // No assertion in the run reported a failure verdict (the summary line legitimately
      // contains the words "0 FAIL").
      expect(result.stdout).not.toMatch(/^\s*FAIL\s+\[/m);
      await expectStateRecordsCleared(stateDir, 'statistics history case');
      expectRepoRootRecordsUntouched('statistics history case');
    } finally {
      await stopIsolatedServer(stateDir, 'statistics history case');
    }
  }, 900_000);
  it('stays green when more history than one log page sits inside the statistics window', async () => {
    /**
     * The other side of the same defect. `[18]` reads `/api/admin/logs?limit=200`, and with more
     * than 200 historical rows inside the 24h window that page can no longer hold every windowed
     * row, so an assertion comparing `totals.requests` with "windowed rows on this page" could
     * never hold on a database that has been used before — clean database or not.
     *
     * 210 seeded rows force exactly that state: the totals count them (they are inside the window),
     * the page is truncated at 200, so the run must take the "totals is at least what this page
     * shows" branch while the baseline delta still proves this run's own rows.
     */
    const stateDir = makeStateDir('stats-truncated');
    const databasePath = join(stateDir, 'history-210.db');
    const newest = Date.now();
    // One row per minute counting back from now: all 210 are inside the 24h window.
    seedHistoricalRequestLogs(
      databasePath,
      Array.from({ length: 210 }, (_, index) => newest - (index + 1) * 60_000),
    );

    try {
      const result = await runPowerShell(
        TEST_API_SCRIPT,
        ['-StateDir', stateDir, '-DatabasePath', databasePath, '-SkipInstall'],
        { cwd: PROJECT_ROOT, timeoutMs: 900_000 },
      );

      expect(result.timedOut).toBe(false);
      expect(result.exitCode, `stdout tail:\n${result.stdout.slice(-4000)}`).toBe(0);
      expect(result.stdout).toMatch(/RESULT:\s*\d+\/\d+ PASS,\s*0 FAIL/);
      expect(result.stdout).not.toMatch(/^\s*FAIL\s+\[/m);

      const statLine = result.stdout
        .split(/\r?\n/)
        .find((line) => /^\s*(PASS|FAIL)\s+\[18\]/.test(line));
      expect(statLine, 'the usage-statistics assertion never reported a verdict').toBeDefined();
      expect(statLine).toContain('PASS');

      // The seeded history really was inside the statistics window: totals counted it ...
      const totals = Number.parseInt(/totals\.requests=(\d+)/.exec(result.stdout)?.[1] ?? '0', 10);
      expect(totals, `totals.requests did not count the seeded history: ${String(statLine)}`).toBeGreaterThanOrEqual(
        210,
      );
      // ... while the baseline delta counts only what this run added.
      const delta = Number.parseInt(/本次运行新增统计 (\d+) 条/.exec(result.stdout)?.[1] ?? '-1', 10);
      expect(delta, 'the baseline delta is missing').toBeGreaterThanOrEqual(3);
      expect(delta, `the delta counted historical rows: ${delta}`).toBeLessThan(210);
      // The page really was truncated at MAX_LOG_LIMIT (200) — that is the branch under test.
      expect(result.stdout, `log page was not truncated: ${String(statLine)}`).toContain('本页 200 条');

      await expectStateRecordsCleared(stateDir, 'statistics truncation case');
      expectRepoRootRecordsUntouched('statistics truncation case');
    } finally {
      await stopIsolatedServer(stateDir, 'statistics truncation case');
    }
  }, 900_000);
});

describe('scripts/start-dev.ps1 port selection', () => {
  it('rejects an explicitly requested port that is already in use', async () => {
    const dir = makeSandbox();
    const occupied = await occupyPort();
    try {
      const result = await runPowerShell(
        join(dir, 'scripts', 'start-dev.ps1'),
        ['-Port', String(occupied.port), '-SkipInstall'],
        { cwd: dir, timeoutMs: 120_000 },
      );
      expect(result.exitCode).toBe(1);
      expect(result.stdout).toContain(`端口 ${occupied.port} 已被占用`);
      // Nothing may be recorded when startup never happened.
      expect(existsSync(join(dir, '.dev-server.port'))).toBe(false);
      expect(existsSync(join(dir, '.dev-server.pid'))).toBe(false);
    } finally {
      await closeServer(occupied.server);
    }
  }, 180_000);

  it('never leaves a half-written port file behind after a failed start', async () => {
    const dir = makeSandbox();
    const occupied = await occupyPort();
    try {
      await runPowerShell(join(dir, 'scripts', 'start-dev.ps1'), ['-Port', String(occupied.port), '-SkipInstall'], {
        cwd: dir,
        timeoutMs: 120_000,
      });
      const leftovers = readdirSync(dir).filter((entry) => entry.startsWith('.dev-server'));
      expect(leftovers).toEqual([]);
    } finally {
      await closeServer(occupied.server);
    }
  }, 180_000);
});

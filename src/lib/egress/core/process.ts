import { nodeBuiltin } from '@/lib/alerts/node-builtins';
import { open, randomToken } from '@/lib/crypto';
import { queryAll } from '@/lib/db';
import {
  getEgressCoreApiPort,
  getEgressCoreBin,
  getEgressCoreLanes,
  getEgressCoreMode,
  getEgressCoreWorkDir,
} from '@/lib/env';
import type { LaneState } from '@/lib/egress/core/lanes';
import { laneStates, setLaneRuntime } from '@/lib/egress/core/lanes';
import { markNodesUnsupported, resetUnsupportedNodes } from '@/lib/egress/nodes/state';
import { readNodeParams, type AirportNodeRow } from '@/lib/egress/nodes/repository';
import { redactSecrets } from '@/lib/upstream';
import { applyCoreConfig, coreVersion } from './api';
import { generateCoreConfig, type CoreNodeRow } from './config';

/**
 * Supervision of the mihomo child process.
 *
 * The core is an *optional* capability: nothing here may ever take the gateway down with it.
 * A missing binary, a port that is already bound, a configuration mihomo refuses - all of
 * them end in `enabled: false` plus a readable `lastError`, and the built-in engine keeps
 * serving. The two invariants worth remembering:
 *
 *  1. `node:child_process` is loaded through `nodeBuiltin()` at call time. A static `node:`
 *     specifier in this module breaks the Next build, because `instrumentation.ts` is also
 *     compiled for the Edge runtime (same reason `db.ts` loads `node:sqlite` lazily).
 *  2. When the core is gone, the nodes it alone could dial are marked `unsupported` - not
 *     `failing`. They are not broken, the engine is; marking them `failing` would leave a
 *     failure streak behind once the core is back.
 */

const CORE_STATE_KEY = Symbol.for('aragon.egressCore');

/** Crash backoff: doublings from one second, so six crashes span about a minute. */
export const CORE_CRASH_BACKOFF_MS: readonly number[] = [
  1_000,
  2_000,
  4_000,
  8_000,
  16_000,
  32_000,
];

/** Crashes in a row before the core is declared broken and the nodes go `unsupported`. */
export const CORE_MAX_CONSECUTIVE_CRASHES = 6;

const LOG_RING_LINES = 200;
const LOG_LINE_MAX = 300;
const KILL_ESCALATION_MS = 500;
const VERSION_PROBE_ATTEMPTS = 2;
const VERSION_PROBE_TIMEOUT_MS = 400;
const VERSION_PROBE_DELAY_MS = 150;

/** The part of `ChildProcess` this module uses; a stub is enough for the tests. */
export interface CoreChildLike {
  pid?: number;
  on(event: 'exit', listener: (code: number | null) => void): void;
  kill(signal?: string): void;
  stdout?: { on(event: 'data', listener: (chunk: unknown) => void): unknown } | null;
  stderr?: { on(event: 'data', listener: (chunk: unknown) => void): unknown } | null;
}

export type CoreSpawnImpl = (bin: string, args: string[]) => CoreChildLike;

export interface CoreStatus {
  enabled: boolean;
  running: boolean;
  version: string | null;
  binPath: string | null;
  pid: number | null;
  startedAt: number | null;
  restarts: number;
  lastError: string | null;
  lanes: LaneState[];
}

export interface CoreStartOptions {
  spawnImpl?: CoreSpawnImpl;
  now?: number;
  /**
   * Replaces the crash-backoff ladder. A test that has to reach "six crashes in a row"
   * cannot wait for the real 63 s of 1+2+4+8+16+32 s.
   */
  backoffMs?: readonly number[];
  /** Internal: a scheduled relaunch must not reset the crash streak. */
  keepCrashStreak?: boolean;
}

export interface CoreStopOptions {
  now?: number;
}

interface CoreState {
  child: CoreChildLike | null;
  pid: number | null;
  startedAt: number | null;
  version: string | null;
  binPath: string | null;
  binMissing: boolean;
  lastError: string | null;
  restarts: number;
  secret: string | null;
  configPath: string | null;
  logs: string[];
  restartTimer: ReturnType<typeof setTimeout> | null;
  spawnImpl: CoreSpawnImpl | null;
  /** Ladder used by the next crash; replaced when a caller injects one. */
  backoffMs: readonly number[];
  hooksInstalled: boolean;
}

/** The row shape the configuration generator consumes, plus its decrypted credential. */
interface StoredCoreRow {
  airport_name: string;
  core_name: string | null;
  protocol: string;
  server: string;
  port: number;
  transport: string | null;
  security: string | null;
  sni: string | null;
  params_json: string | null;
  credential_enc: string | null;
}

const CORE_ROW_SQL = `
  SELECT a.name AS airport_name, n.core_name, n.protocol, n.server, n.port, n.transport,
         n.security, n.sni, n.params_json, n.credential_enc
    FROM airport_nodes n
    JOIN airports a ON a.id = n.airport_id
   WHERE n.enabled = 1 AND a.enabled = 1 AND n.core_name IS NOT NULL
   ORDER BY a.name, n.position, n.id`;

function coreState(): CoreState {
  const holder = globalThis as unknown as Record<symbol, CoreState | undefined>;
  let state = holder[CORE_STATE_KEY];
  if (!state) {
    state = {
      child: null,
      pid: null,
      startedAt: null,
      version: null,
      binPath: null,
      binMissing: false,
      lastError: null,
      restarts: 0,
      secret: null,
      configPath: null,
      logs: [],
      restartTimer: null,
      spawnImpl: null,
      backoffMs: CORE_CRASH_BACKOFF_MS,
      hooksInstalled: false,
    };
    holder[CORE_STATE_KEY] = state;
  }
  return state;
}

function nodeFs(): typeof import('node:fs') {
  return nodeBuiltin<typeof import('node:fs')>('node:fs');
}

function nodePath(): typeof import('node:path') {
  return nodeBuiltin<typeof import('node:path')>('node:path');
}

function defaultSpawn(): CoreSpawnImpl {
  const childProcess = nodeBuiltin<typeof import('node:child_process')>('node:child_process');
  return (bin, args) =>
    // `windowsHide` keeps a console window from flashing up on a Windows service install.
    childProcess.spawn(bin, args, {
      windowsHide: true,
      stdio: ['ignore', 'pipe', 'pipe'],
    }) as unknown as CoreChildLike;
}

/** Resolve the executable: the configured path, then `mihomo`, then `clash-meta` on PATH. */
function resolveBin(spawnImpl?: CoreSpawnImpl): string | null {
  const configured = getEgressCoreBin().trim();
  if (configured.length > 0) return configured;
  // An injected spawn never runs a real binary, so probing PATH would only slow the tests.
  if (spawnImpl) return 'mihomo';
  try {
    const childProcess = nodeBuiltin<typeof import('node:child_process')>('node:child_process');
    const probe = process.platform === 'win32' ? 'where' : 'which';
    for (const candidate of ['mihomo', 'clash-meta']) {
      const result = childProcess.spawnSync(probe, [candidate], { windowsHide: true });
      const found = String(result.stdout ?? '').split(/\r?\n/)[0]?.trim();
      if (result.status === 0 && found) return found;
    }
  } catch (error) {
    console.warn(`[egress-core] could not probe PATH for the core binary: ${reasonOf(error)}`);
  }
  return null;
}

function reasonOf(error: unknown): string {
  if (error instanceof Error) return error.message;
  return String(error);
}

/** Redact the core secret out of any text before it reaches a log or a status field. */
function redact(state: CoreState, text: string): string {
  return redactSecrets(text, state.secret ? [state.secret] : []);
}

function pushLog(state: CoreState, chunk: unknown): void {
  const text = redact(state, String(chunk));
  for (const line of text.split(/\r?\n/)) {
    const trimmed = line.trim();
    if (trimmed.length === 0) continue;
    state.logs.push(trimmed.slice(0, LOG_LINE_MAX));
  }
  while (state.logs.length > LOG_RING_LINES) state.logs.shift();
}

function captureOutput(state: CoreState, child: CoreChildLike): void {
  child.stdout?.on('data', (chunk: unknown) => pushLog(state, chunk));
  child.stderr?.on('data', (chunk: unknown) => pushLog(state, chunk));
}

/** Last few lines of child output, for `lastError`: the only diagnostic we keep. */
function tailOfLogs(state: CoreState, lines = 3): string {
  const tail = state.logs.slice(-lines).join(' | ');
  return tail.length > 0 ? ` (${tail})` : '';
}

/**
 * The stored parameter JSON as the generator wants it.
 *
 * `readNodeParams` is the one place that parses that column defensively, and it reads nothing
 * but `params_json`, so the projected row is wide enough on purpose.
 */
function paramsOf(stored: StoredCoreRow): Record<string, string> | null {
  return readNodeParams(stored as unknown as AirportNodeRow);
}

function loadCoreRows(state: CoreState): { rows: CoreNodeRow[]; skipped: string[] } {
  const rows: CoreNodeRow[] = [];
  const skipped: string[] = [];
  for (const stored of queryAll<StoredCoreRow>(CORE_ROW_SQL)) {
    const credential = decryptCredential(state, stored);
    if (credential === null && stored.credential_enc) {
      skipped.push(`${stored.core_name}: the stored credential cannot be decrypted`);
      continue;
    }
    rows.push({
      core_name: stored.core_name,
      protocol: stored.protocol,
      server: stored.server,
      port: Number(stored.port),
      params: paramsOf(stored),
      transport: stored.transport,
      security: stored.security,
      sni: stored.sni,
      credential,
    });
  }
  return { rows, skipped };
}

/**
 * Decrypt one node credential.
 *
 * A failure skips that node and never the configuration: a rotated `ENCRYPTION_KEY` must not
 * take every other node down with it.
 *
 * @returns the plaintext, or `null` when the row has none / cannot be decrypted.
 */
function decryptCredential(state: CoreState, stored: StoredCoreRow): string | null {
  if (!stored.credential_enc) return null;
  try {
    return open(stored.credential_enc);
  } catch (error) {
    console.warn(
      `[egress-core] skipping a node of ${stored.airport_name}: ${redact(state, reasonOf(error))}`,
    );
    return null;
  }
}

interface PreparedCore {
  configPath: string;
  apiPort: number;
  secret: string;
  lanes: number;
}

/** Generate the YAML from the database and write it to the work directory. */
function prepareCoreConfig(state: CoreState): PreparedCore {
  const apiPort = getEgressCoreApiPort();
  const requestedLanes = getEgressCoreLanes();
  const secret = state.secret ?? randomToken(16);
  state.secret = secret;
  const { rows, skipped } = loadCoreRows(state);
  const config = generateCoreConfig({ apiPort, apiSecret: secret, lanes: requestedLanes, rows });
  if (skipped.length > 0) {
    const preview = skipped.slice(0, 5).join('; ');
    console.warn(`[egress-core] ${skipped.length} node(s) left out: ${preview}`);
  }
  const workDir = getEgressCoreWorkDir();
  const paths = nodePath();
  const fs = nodeFs();
  fs.mkdirSync(workDir, { recursive: true });
  const configPath = paths.join(workDir, 'config.yaml');
  // P1-6 / C-6: keep the file the core last accepted. mihomo refuses a whole configuration
  // for one bad proxy, and without this copy there is nothing to fall back to - or to compare
  // against when "it worked a minute ago".
  backupCoreConfig(paths, fs, configPath);
  fs.writeFileSync(configPath, config.yaml, 'utf8');
  state.configPath = configPath;
  return { configPath, apiPort, secret, lanes: config.lanes.length };
}

/**
 * Copy the current `config.yaml` to `config.yaml.prev`, best effort.
 *
 * A failed copy is logged and ignored: losing the backup is not a reason to refuse to
 * regenerate the configuration, and the caller cannot act on it either.
 */
function backupCoreConfig(
  paths: typeof import('node:path'),
  fs: typeof import('node:fs'),
  configPath: string,
): void {
  try {
    if (!fs.existsSync(configPath)) return;
    fs.copyFileSync(configPath, `${configPath}.prev`);
  } catch (error) {
    console.warn(`[egress-core] could not back up the previous configuration: ${reasonOf(error)}`);
  }
}

/**
 * Put the backup back in place after a refused hot reload.
 *
 * @returns true when a previous configuration existed and was restored.
 */
function restoreCoreConfigBackup(state: CoreState): boolean {
  if (!state.configPath) return false;
  try {
    const fs = nodeFs();
    const backupPath = `${state.configPath}.prev`;
    if (!fs.existsSync(backupPath)) return false;
    fs.copyFileSync(backupPath, state.configPath);
    console.warn('[egress-core] restored the previous configuration (config.yaml.prev)');
    return true;
  } catch (error) {
    console.warn(`[egress-core] could not restore the previous configuration: ${reasonOf(error)}`);
    return false;
  }
}

async function delay(ms: number): Promise<void> {
  await new Promise<void>((resolve) => {
    const timer = setTimeout(resolve, ms);
    timer.unref?.();
  });
}

/** Best effort: a core that answers `/version` is up, one that does not is simply unknown. */
async function probeVersion(state: CoreState, apiPort: number, secret: string): Promise<void> {
  for (let attempt = 0; attempt < VERSION_PROBE_ATTEMPTS; attempt += 1) {
    if (!state.child) return;
    try {
      state.version = await coreVersion({
        port: apiPort,
        secret,
        timeoutMs: VERSION_PROBE_TIMEOUT_MS,
      });
      return;
    } catch {
      await delay(VERSION_PROBE_DELAY_MS);
    }
  }
  state.version = null;
}

function clearRestartTimer(state: CoreState): void {
  if (!state.restartTimer) return;
  clearTimeout(state.restartTimer);
  state.restartTimer = null;
}

function markCoreNodesUnsupported(state: CoreState, now: number): void {
  try {
    const changed = markNodesUnsupported('builtin', now);
    if (changed > 0) {
      console.warn(`[egress-core] ${changed} core-only node(s) marked unsupported`);
    }
  } catch (error) {
    const reason = redact(state, reasonOf(error));
    console.warn(`[egress-core] could not mark core nodes unsupported: ${reason}`);
  }
}

function installExitHooks(state: CoreState): void {
  if (state.hooksInstalled) return;
  state.hooksInstalled = true;
  // A gateway that dies must not leave an orphan core holding the API and lane ports.
  process.once('exit', () => {
    const current = coreState().child;
    if (!current) return;
    try {
      current.kill();
    } catch {
      // The process is already gone; nothing left to escalate.
    }
  });
  for (const signal of ['SIGINT', 'SIGTERM'] as const) {
    process.once(signal, () => {
      void stopCore().catch(() => undefined);
    });
  }
}

function giveUp(state: CoreState, now: number): void {
  state.lastError = 'core keeps crashing';
  state.startedAt = null;
  setLaneRuntime(null);
  markCoreNodesUnsupported(state, now);
  console.error('[egress-core] giving up after repeated crashes; core nodes are unsupported');
}

function scheduleRestart(state: CoreState, backoffMs: number): void {
  clearRestartTimer(state);
  const timer = setTimeout(() => {
    state.restartTimer = null;
    void launch(state, { spawnImpl: state.spawnImpl ?? undefined, keepCrashStreak: true });
  }, backoffMs);
  timer.unref?.();
  state.restartTimer = timer;
}

function handleExit(state: CoreState, child: CoreChildLike, code: number | null): void {
  if (state.child !== child) return;
  state.child = null;
  state.pid = null;
  state.startedAt = null;
  state.version = null;
  setLaneRuntime(null);
  state.restarts += 1;
  const tail = tailOfLogs(state);
  if (state.restarts >= CORE_MAX_CONSECUTIVE_CRASHES) {
    state.lastError = redact(state, `core exited with code ${code ?? 'unknown'}${tail}`);
    giveUp(state, Date.now());
    return;
  }
  state.lastError = redact(state, `core exited with code ${code ?? 'unknown'}${tail}`);
  const ladder = state.backoffMs.length > 0 ? state.backoffMs : CORE_CRASH_BACKOFF_MS;
  const backoff = ladder[Math.min(state.restarts - 1, ladder.length - 1)] ?? 32_000;
  scheduleRestart(state, backoff);
}

/** Spawn the core with a freshly generated configuration. */
async function launch(state: CoreState, options: CoreStartOptions): Promise<CoreStatus> {
  if (!options.keepCrashStreak) state.restarts = 0;
  if (options.spawnImpl) state.spawnImpl = options.spawnImpl;
  if (options.backoffMs && options.backoffMs.length > 0) state.backoffMs = options.backoffMs;
  const bin = resolveBin(options.spawnImpl ?? state.spawnImpl ?? undefined);
  state.binPath = bin;
  if (!bin) {
    state.binMissing = true;
    state.lastError = 'core binary not found';
    return readCoreStatus();
  }
  state.binMissing = false;
  try {
    const prepared = prepareCoreConfig(state);
    const spawn = options.spawnImpl ?? state.spawnImpl ?? defaultSpawn();
    const child = spawn(bin, ['-d', getEgressCoreWorkDir(), '-f', prepared.configPath]);
    state.child = child;
    state.pid = typeof child.pid === 'number' ? child.pid : null;
    state.startedAt = options.now ?? Date.now();
    state.lastError = null;
    captureOutput(state, child);
    child.on('exit', (code) => handleExit(state, child, code));
    setLaneRuntime({ apiPort: prepared.apiPort, secret: prepared.secret, lanes: prepared.lanes });
    installExitHooks(state);
    await probeVersion(state, prepared.apiPort, prepared.secret);
    // The engine is up again: nodes it can dial may leave `unsupported`. Counters stay.
    const revived = resetUnsupportedNodes('core');
    if (revived > 0) console.info(`[egress-core] ${revived} node(s) are dialable again`);
    console.info(`[egress-core] running (version ${state.version ?? 'unknown'})`);
  } catch (error) {
    state.child = null;
    state.pid = null;
    state.startedAt = null;
    state.lastError = redact(state, reasonOf(error)).slice(0, 300);
    setLaneRuntime(null);
    console.error(`[egress-core] start failed: ${state.lastError}`);
  }
  return readCoreStatus();
}

/** Current status; safe to call before the first start. */
export function readCoreStatus(): CoreStatus {
  const state = coreState();
  const mode = getEgressCoreMode();
  return {
    enabled: mode === 'mihomo' && !state.binMissing,
    running: state.child !== null,
    version: state.version,
    binPath: state.binPath,
    pid: state.child ? state.pid : null,
    startedAt: state.child ? state.startedAt : null,
    restarts: state.restarts,
    lastError: state.lastError,
    lanes: laneStates(),
  };
}

/** Alias of {@link readCoreStatus} for the name used by the console contract. */
export function coreStatus(): CoreStatus {
  return readCoreStatus();
}

/**
 * The loopback target of the Clash API, for the callers that need to talk to a *running*
 * core (the node probe, the lane lease).
 *
 * The secret stays inside the process: it is handed out one call at a time and never lands in
 * a DTO, a log line or an error message.
 */
export function coreApiTarget(): { port: number; secret: string } | null {
  const state = coreState();
  if (state.secret === null) return null;
  return { port: getEgressCoreApiPort(), secret: state.secret };
}

/**
 * Start the core (idempotent).
 *
 * With `AIRPORT_CORE=none` nothing is spawned and the disabled status is returned, so
 * `instrumentation.ts` can call this unconditionally.
 */
export async function startCore(options: CoreStartOptions = {}): Promise<CoreStatus> {
  const state = coreState();
  if (state.child) return readCoreStatus();
  if (getEgressCoreMode() !== 'mihomo') {
    state.lastError = null;
    return readCoreStatus();
  }
  clearRestartTimer(state);
  return launch(state, options);
}

/**
 * Stop the core (idempotent) and hand back the status.
 *
 * Also clears the lane runtime and marks the core-only nodes `unsupported`, because the
 * built-in engine cannot dial them any more.
 */
export async function stopCore(options: CoreStopOptions = {}): Promise<CoreStatus> {
  const state = coreState();
  clearRestartTimer(state);
  const child = state.child;
  state.child = null;
  state.pid = null;
  state.startedAt = null;
  state.version = null;
  // A stopped core forgets its API secret so the next start generates a fresh one.
  state.secret = null;
  setLaneRuntime(null);
  if (child) {
    try {
      child.kill();
    } catch (error) {
      console.warn(`[egress-core] could not signal the core: ${redact(state, reasonOf(error))}`);
    }
    // mihomo on Windows ignores the polite signal often enough to be worth escalating.
    setTimeout(() => {
      try {
        child.kill('SIGKILL');
      } catch {
        // Already gone: escalation is best effort by definition.
      }
    }, KILL_ESCALATION_MS).unref?.();
  }
  markCoreNodesUnsupported(state, options.now ?? Date.now());
  return readCoreStatus();
}

/** Stop and start again; the reason is logged (never a secret: callers pass a fixed text). */
export async function restartCore(reason = 'restart requested'): Promise<CoreStatus> {
  const state = coreState();
  console.info(`[egress-core] restarting: ${reason.slice(0, 200)}`);
  await stopCore();
  return startCore({ spawnImpl: state.spawnImpl ?? undefined });
}

/**
 * Regenerate the configuration and apply it to the running core.
 *
 * Called after a subscription sync, so it must **never** throw: a misconfigured core cannot
 * be allowed to fail the sync. An invalid file, a refused hot reload or a dead process all
 * end in `console.warn` plus `false`.
 *
 * @returns true when the new configuration is live (hot reload, or a successful restart).
 */
export async function reloadCoreConfig(): Promise<boolean> {
  const state = coreState();
  if (!state.child) return false;
  try {
    const prepared = prepareCoreConfig(state);
    setLaneRuntime({ apiPort: prepared.apiPort, secret: prepared.secret, lanes: prepared.lanes });
    await applyCoreConfig(prepared.configPath, {
      port: prepared.apiPort,
      secret: prepared.secret,
    });
    const revived = resetUnsupportedNodes('core');
    if (revived > 0) console.info(`[egress-core] ${revived} node(s) are dialable again`);
    return true;
  } catch (error) {
    state.lastError = redact(state, `hot reload failed: ${reasonOf(error)}`).slice(0, 300);
    console.warn(`[egress-core] ${state.lastError}`);
    // The file that was just written is the prime suspect, so put the accepted one back
    // before restarting: the engine card then shows the error *and* the work directory holds
    // a configuration that did work. The restart itself regenerates from the database, so
    // this is a diagnosis aid, not a rollback of the data.
    restoreCoreConfigBackup(state);
  }
  try {
    const status = await restartCore('configuration reload failed');
    return status.running;
  } catch (error) {
    console.warn(`[egress-core] restart after reload failed: ${redact(state, reasonOf(error))}`);
    return false;
  }
}

/**
 * Regenerate the configuration for a caller that only changed the node table.
 *
 * Those callers used to `void reloadCoreConfig()` and swallow the `false`, so "I added a node
 * and the rotation never picks it" left no trace at all: with the core stopped,
 * `reloadCoreConfig()` returned before doing anything and nobody said so (P1-6 / C-6). Every
 * non-applied reload is now logged and lands in `CoreStatus.lastError`, which is exactly what
 * the console's engine card displays.
 *
 * @param reason short, secret-free description of the change, for the warning line.
 * @returns true when the new configuration is live.
 */
export async function reloadCoreConfigAfterChange(reason: string): Promise<boolean> {
  if (getEgressCoreMode() !== 'mihomo') return false;
  const state = coreState();
  if (!state.child) {
    state.lastError = `the core is not running, so "${reason}" is not live yet`;
    console.warn(`[egress-core] ${state.lastError}`);
    return false;
  }
  return reloadCoreConfig();
}

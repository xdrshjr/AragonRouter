import { readFileSync, readdirSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { queryOne } from '@/lib/db';
import { createAirport } from '@/lib/egress/airports/crud';
import {
  CORE_MAX_CONSECUTIVE_CRASHES,
  coreApiTarget,
  readCoreStatus,
  restartCore,
  startCore,
  stopCore,
  type CoreChildLike,
  type CoreSpawnImpl,
} from '@/lib/egress/core/process';
import { laneStates } from '@/lib/egress/core/lanes';
import { createNode } from '@/lib/egress/nodes/crud';
import { prepareTestEnv } from '../test-helpers';

/**
 * Supervision of the optional mihomo child process.
 *
 * A stub binary replaces the real one through the `spawnImpl` seam, and the Clash API is a
 * rejected `fetch` (the core never answers during these tests), so nothing is executed and
 * no socket is opened. The invariant that matters most: a supervisor failure must never take
 * the gateway down, and the nodes the core alone could dial become `unsupported` - never
 * `failing`.
 */

const WORK_ROOT = fileURLToPath(new URL('../../../', import.meta.url));

interface StubChild extends CoreChildLike {
  pid: number;
  killed: number;
  exits: Array<(code: number | null) => void>;
  crash(code?: number): void;
}

function makeStub(pid: number): StubChild {
  const exits: Array<(code: number | null) => void> = [];
  const child: StubChild = {
    pid,
    killed: 0,
    exits,
    on(event: 'exit', listener: (code: number | null) => void) {
      if (event === 'exit') exits.push(listener);
    },
    kill() {
      child.killed += 1;
    },
    stdout: null,
    stderr: null,
    crash(code = 1) {
      for (const listener of exits.splice(0)) listener(code);
    },
  };
  return child;
}

describe('core process supervision', () => {
  let pids: number;
  let children: StubChild[];
  let spawnImpl: CoreSpawnImpl;

  beforeEach(async () => {
    prepareTestEnv();
    process.env.AIRPORT_CORE = 'mihomo';
    process.env.AIRPORT_CORE_BIN = 'mihomo-stub';
    process.env.AIRPORT_CORE_API_PORT = '19090';
    process.env.AIRPORT_CORE_LANES = '2';
    // No core answers during these tests: a rejected fetch keeps every start fast.
    vi.stubGlobal('fetch', vi.fn(async () => Promise.reject(new Error('core api unreachable'))));
    pids = 4_000;
    children = [];
    spawnImpl = () => {
      pids += 1;
      const child = makeStub(pids);
      children.push(child);
      return child;
    };
    // A previous case may have left a "running" child in the process-global store.
    await stopCore({ now: 1_700_000_000_000 });
  });

  afterEach(async () => {
    await stopCore({ now: 1_700_000_000_000 });
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
    delete process.env.AIRPORT_CORE;
    delete process.env.AIRPORT_CORE_BIN;
    delete process.env.AIRPORT_CORE_API_PORT;
    delete process.env.AIRPORT_CORE_LANES;
  });

  it('records the pid of the process it started', async () => {
    const status = await startCore({ spawnImpl, now: 1_700_000_000_000, backoffMs: [1] });
    expect(status.running).toBe(true);
    expect(status.enabled).toBe(true);
    expect(status.pid).toBe(children[0]?.pid);
    expect(status.startedAt).toBe(1_700_000_000_000);
    expect(status.restarts).toBe(0);
    expect(readCoreStatus().running).toBe(true);
  });

  it('is idempotent: a second start reuses the running child', async () => {
    await startCore({ spawnImpl, now: 1, backoffMs: [1] });
    const second = await startCore({ spawnImpl, now: 2, backoffMs: [1] });
    expect(children).toHaveLength(1);
    expect(second.pid).toBe(children[0]?.pid);
  });

  it('is idempotent on stop and kills the child only once', async () => {
    await startCore({ spawnImpl, now: 1, backoffMs: [1] });
    const child = children[0] as StubChild;

    const stopped = await stopCore({ now: 2 });
    expect(stopped.running).toBe(false);
    expect(stopped.pid).toBeNull();
    expect(child.killed).toBe(1);
    // The lane runtime is gone with the process: no lease may dial a dead port.
    expect(laneStates()).toEqual([]);

    const again = await stopCore({ now: 3 });
    expect(again.running).toBe(false);
    expect(child.killed).toBe(1);
  });

  it('never spawns a process when AIRPORT_CORE=none', async () => {
    process.env.AIRPORT_CORE = 'none';
    const status = await startCore({ spawnImpl, now: 1, backoffMs: [1] });
    expect(children).toEqual([]);
    expect(status.running).toBe(false);
    expect(status.enabled).toBe(false);
    expect(status.lastError).toBeNull();
  });

  it('gives up after six crashes and keeps the gateway up', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    const error = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const info = vi.spyOn(console, 'info').mockImplementation(() => undefined);

    await startCore({ spawnImpl, now: 1, backoffMs: [1, 1, 1, 1, 1, 1] });
    for (let crash = 0; crash < CORE_MAX_CONSECUTIVE_CRASHES; crash += 1) {
      const child = children[children.length - 1] as StubChild;
      child.crash(9);
      // Let the scheduled relaunch (backoff 1 ms) actually run.
      await new Promise((resolve) => setTimeout(resolve, 25));
    }

    const status = readCoreStatus();
    expect(status.running).toBe(false);
    expect(status.restarts).toBe(CORE_MAX_CONSECUTIVE_CRASHES);
    expect(status.lastError).toBe('core keeps crashing');
    expect(status.pid).toBeNull();
    expect(laneStates()).toEqual([]);
    // One initial spawn plus five relaunches: the sixth crash is the last one.
    expect(children).toHaveLength(CORE_MAX_CONSECUTIVE_CRASHES);
    expect(info.mock.calls.length + warn.mock.calls.length + error.mock.calls.length).toBeGreaterThan(0);
  });

  it('marks the core-only nodes unsupported when it stops, not failing', async () => {
    const airport = createAirport({
      name: 'Alpha',
      subscriptionUrl: 'https://sub.example.invalid/link?token=fake',
    });
    const vless = createNode({
      airportId: airport.id,
      raw: {
        name: 'VL-1',
        protocol: 'vless',
        server: 'vless.example.invalid',
        port: 443,
        credential: 'uuid',
      },
    });
    const socks = createNode({
      airportId: airport.id,
      raw: {
        name: 'HK-1',
        protocol: 'socks5',
        server: 'hk.example.invalid',
        port: 1080,
        credential: 'user:pass',
      },
    });
    const healthOf = (id: string): string | undefined =>
      queryOne<{ health: string }>('SELECT health FROM airport_nodes WHERE id = ?', [id])?.health;
    expect(healthOf(vless.id)).toBe('unknown');

    await startCore({ spawnImpl, now: 1, backoffMs: [1] });
    await stopCore({ now: 2 });

    expect(healthOf(vless.id)).toBe('unsupported');
    expect(healthOf(socks.id)).toBe('unknown');
  });

  it('restarts on request and reports the new pid', async () => {
    vi.spyOn(console, 'info').mockImplementation(() => undefined);
    const first = await startCore({ spawnImpl, now: 1, backoffMs: [1] });
    const restarted = await restartCore('vitest');
    expect(restarted.running).toBe(true);
    expect(restarted.pid).not.toBe(first.pid);
    expect(children).toHaveLength(2);
  });

  it('exposes the Clash API target only while the core holds a secret', async () => {
    await startCore({ spawnImpl, now: 1, backoffMs: [1] });
    const target = coreApiTarget();
    expect(target?.port).toBe(19_090);
    expect(typeof target?.secret).toBe('string');
    expect((target?.secret ?? '').length).toBeGreaterThan(8);

    await stopCore({ now: 2 });
    expect(coreApiTarget()).toBeNull();
  });
});

describe('static import discipline', () => {
  it('never imports node:child_process statically inside src/lib/egress/core', () => {
    const dir = `${WORK_ROOT}src/lib/egress/core`;
    const files = readdirSync(dir).filter((file) => file.endsWith('.ts'));
    expect(files.length).toBeGreaterThanOrEqual(3);
    for (const file of files) {
      const source = readFileSync(`${dir}/${file}`, 'utf8');
      const importLines = source
        .split('\n')
        .filter((line) => /^\s*(import|export)\b.*\bfrom\b/.test(line));
      expect(importLines.join('\n'), file).not.toMatch(/['"]node:child_process['"]/);
      // The only remaining mention may be the *type* argument of `nodeBuiltin()`: a real
      // `import()` or a static statement would break the Edge build of `instrumentation.ts`.
      for (const line of source.split('\n')) {
        if (!line.includes("'node:child_process'")) continue;
        expect(line, file).toMatch(/nodeBuiltin<typeof import\('node:child_process'\)>/);
      }
    }
    const processSource = readFileSync(`${dir}/process.ts`, 'utf8');
    expect(processSource).toContain("nodeBuiltin<typeof import('node:child_process')>('node:child_process')");
  });
});

/**
 * The Intelligence client: request shapes (path, method, body, the reveal header), the readers
 * that turn answers into console types, and the error details the fast-model test relies on.
 */

import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  ApiError,
  getAgentConfig,
  getAgentStats,
  getAgentTiers,
  listAdminAgentRuns,
  listAgentModels,
  listAgentUsers,
  patchAgentConfig,
  patchAgentModels,
  purgeAgentUser,
  putAgentModel,
  putAgentTier,
  resetBreaker,
  revealAgentUserContent,
  setAgentUserDisabled,
  testFastModel,
} from '@/components/console/api';
import { failureReasonKey } from '@/components/console/intelligence/intelligence-copy';
import { normalizeConfig, normalizeStats } from '@/components/console/api/intelligence-shapes';

interface Call {
  url: string;
  init: RequestInit;
}

function stubFetch(responder: (call: Call) => Response): Call[] {
  const calls: Call[] = [];
  vi.stubGlobal(
    'fetch',
    vi.fn(async (url: string, init: RequestInit) => {
      const call = { url, init };
      calls.push(call);
      return responder(call);
    }),
  );
  return calls;
}

const json = (body: unknown, status = 200): Response =>
  new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('config', () => {
  it('reads defaults for anything missing and the live breaker when sent', async () => {
    stubFetch(() =>
      json({
        data: {
          enabled: true,
          layerOn: false,
          fast: { target: { kind: 'route', publicModelId: 'fast-pool' } },
          breaker: { state: 'open', failures: 5, retryAt: 9000, lastFailure: 'timeout', maxConsecutiveFailures: 5, cooldownSec: 300 },
          quotas: { fastCallsPerUserPerDay: 'bad' },
        },
      }),
    );
    const config = await getAgentConfig();
    expect(config.enabled).toBe(true);
    expect(config.layerOn).toBe(false);
    expect(config.fast.target).toEqual({ kind: 'route', publicModelId: 'fast-pool' });
    expect(config.quotas.fastCallsPerUserPerDay).toBe(300);
    expect(config.reflection.everyTurns).toBe(3);
    expect(config.breakerState).toMatchObject({ state: 'open', lastFailure: 'timeout', retryAt: 9000 });
  });

  it('refuses a body that is not an object', () => {
    expect(() => normalizeConfig(null)).toThrow(ApiError);
  });

  it('sends a PATCH with exactly the partial it was given', async () => {
    const calls = stubFetch(() => json({ data: { enabled: true } }));
    await patchAgentConfig({ enabled: true, fast: { target: null } });
    expect(calls[0]?.url).toBe('/api/admin/agent/config');
    expect(calls[0]?.init.method).toBe('PATCH');
    expect(JSON.parse(String(calls[0]?.init.body))).toEqual({ enabled: true, fast: { target: null } });
  });
});

describe('models', () => {
  it('reads rows, drops nothing addressable and defaults the rest', async () => {
    stubFetch(() =>
      json({
        data: [
          { modelId: 'claude-sonnet-4', kind: 'model', reflection: true, explicit: true },
          { modelId: 'fast-pool', kind: 'route', orphan: true, reflectionEvery: 4 },
        ],
        nextCursor: null,
      }),
    );
    const rows = await listAgentModels();
    expect(rows).toHaveLength(2);
    expect(rows[0]).toMatchObject({ reflection: true, gene: false, explicit: true, fastOverride: null });
    expect(rows[1]).toMatchObject({ kind: 'route', orphan: true, reflectionEvery: 4 });
  });

  it('treats a row without an id as a protocol fault', async () => {
    stubFetch(() => json({ data: [{ kind: 'model' }] }));
    await expect(listAgentModels()).rejects.toMatchObject({ kind: 'protocol' });
  });

  it('writes one policy with PUT and many with PATCH', async () => {
    const calls = stubFetch(() => json({ data: { updated: 2 } }));
    await putAgentModel({ modelId: 'm', reflection: true });
    await putAgentModel({ modelId: 'm', inherit: true });
    const count = await patchAgentModels(['a', 'b'], { gene: true, memory: true });
    expect(calls.map((c) => c.init.method)).toEqual(['PUT', 'PUT', 'PATCH']);
    expect(JSON.parse(String(calls[1]?.init.body))).toEqual({ modelId: 'm', inherit: true });
    expect(JSON.parse(String(calls[2]?.init.body))).toEqual({ modelIds: ['a', 'b'], gene: true, memory: true });
    expect(count).toBe(2);
  });
});

describe('statistics, tiers and runs', () => {
  it('keeps only known skip reasons and never prints NaN', () => {
    const stats = normalizeStats({
      series: [{ day: '2026-11-01', injected: 'x' }],
      bySkip: [{ reason: 'user_off', count: 3 }, { reason: 'made_up', count: 9 }],
    });
    expect(stats.bySkip).toEqual([{ reason: 'user_off', count: 3 }]);
    expect(stats.series[0]?.injected).toBe(0);
    expect(stats.bySkipSince).toBeNull();
  });

  it('asks for the day window and reads a tier matrix where a gap means allowed', async () => {
    const calls = stubFetch((call) =>
      call.url.includes('/tiers')
        ? json({ data: { matrix: { reflection: { basic: false } } } })
        : json({ data: {} }),
    );
    await getAgentStats(7);
    expect(calls[0]?.url).toBe('/api/admin/agent/stats?days=7');
    const matrix = await getAgentTiers();
    expect(matrix.reflection).toEqual({ basic: false, standard: true, premium: true });
    expect(matrix.memory.premium).toBe(true);
    await putAgentTier('gene', 'basic', false);
    expect(JSON.parse(String(calls[2]?.init.body))).toEqual({ feature: 'gene', tier: 'basic', allowed: false });
  });

  it('filters runs and users through the query string', async () => {
    const calls = stubFetch(() => json({ data: [], nextCursor: 'next' }));
    const runs = await listAdminAgentRuns({ kind: 'reflection', status: 'failed', cursor: 'c1' });
    await listAgentUsers({ q: ' ann ', sort: 'genes' });
    expect(calls[0]?.url).toBe('/api/admin/agent/runs?kind=reflection&status=failed&limit=50&cursor=c1');
    expect(calls[1]?.url).toBe('/api/admin/agent/users?q=ann&sort=genes&limit=50');
    expect(runs.nextCursor).toBe('next');
  });
});

describe('users', () => {
  it('pauses with a reason, purges with an explicit confirmation', async () => {
    const calls = stubFetch(() => json({ data: {} }));
    await setAgentUserDisabled('u/1', true, ' too noisy ');
    await setAgentUserDisabled('u/1', false);
    await purgeAgentUser('u/1');
    expect(calls[0]?.url).toBe('/api/admin/agent/users/u%2F1');
    expect(JSON.parse(String(calls[0]?.init.body))).toEqual({ disabled: true, reason: 'too noisy' });
    expect(JSON.parse(String(calls[1]?.init.body))).toEqual({ disabled: false });
    expect(calls[2]?.init.method).toBe('DELETE');
    expect(JSON.parse(String(calls[2]?.init.body))).toEqual({ confirm: true });
  });

  it('sends the reveal confirmation header on every content read', async () => {
    const calls = stubFetch(() =>
      json({ data: { genes: [{ id: 'g1', name: 'Commit style', body: 'Use English' }], memories: [] } }),
    );
    const content = await revealAgentUserContent('u1', 'genes');
    expect(calls[0]?.url).toBe('/api/admin/agent/users/u1/content?kind=genes&limit=100');
    expect((calls[0]?.init.headers as Record<string, string>)['x-aragon-reveal']).toBe('confirm');
    expect(content.genes[0]).toMatchObject({ id: 'g1', name: 'Commit style' });
  });
});

describe('fast model test', () => {
  it('posts the draft target and reads the sample', async () => {
    const calls = stubFetch(() =>
      json({ data: { label: 'fast-pool', latencyMs: 1200, inputTokens: 312, outputTokens: 14, sample: 'OK - on track.' } }),
    );
    const result = await testFastModel({ kind: 'route', publicModelId: 'fast-pool' });
    expect(calls[0]?.url).toBe('/api/admin/agent/fast-model/test');
    expect(JSON.parse(String(calls[0]?.init.body))).toEqual({ target: { kind: 'route', publicModelId: 'fast-pool' } });
    expect(result).toMatchObject({ ok: true, latencyMs: 1200, sample: 'OK - on track.' });
  });

  it('keeps error.details so a failure reason can be localized', async () => {
    stubFetch(() =>
      json({ error: { message: 'fast model call failed', code: 'AGENT_FAST_FAILED', details: { reason: 'timeout' } } }, 502),
    );
    const error = await testFastModel().catch((cause: unknown) => cause);
    expect(error).toBeInstanceOf(ApiError);
    expect((error as ApiError).code).toBe('AGENT_FAST_FAILED');
    expect(failureReasonKey(error)).toBe('intelligence.failure.timeout');
    expect(failureReasonKey(new Error('x'))).toBe('intelligence.failure.unknown');
  });

  it('resets the breaker with the documented body', async () => {
    const calls = stubFetch(() => json({ data: { state: 'closed', failures: 0 } }));
    const breaker = await resetBreaker();
    expect(JSON.parse(String(calls[0]?.init.body))).toEqual({ action: 'reset' });
    expect(breaker.state).toBe('closed');
  });
});

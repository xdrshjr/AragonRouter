import { beforeEach, describe, expect, it } from 'vitest';
import { GET as snapshotRoute } from '@/app/api/admin/agent/capability/route';
import { POST as dryRunRoute } from '@/app/api/admin/agent/capability/dry-run/route';
import { PATCH as configRoute } from '@/app/api/admin/agent/config/route';
import { GET as clientAgentRoute } from '@/app/api/v1/agent/route';
import { GET as prefsGet, PATCH as prefsPatch } from '@/app/api/me/agent/prefs/route';
import { POST as previewRoute } from '@/app/api/me/agent/preview/route';
import { createApiKeyForActor } from '@/lib/apikeys';
import { execute, queryAll } from '@/lib/db';
import { insertRequestLog } from '@/lib/logs';
import { insertRun } from '@/lib/agent/runs';
import { rollupAdoption } from '@/lib/agent/capability/adoption';
import { upsertCapabilityDaily, readCapabilityStats, pruneCapabilityDaily } from '@/lib/agent/capability/stats';
import { resetAvailabilityCacheForTests } from '@/lib/agent/capability/availability';
import { resetUnclassifiedToolsForTests } from '@/lib/agent/capability/executors';
import { resetSkipCountersForTests } from '@/lib/agent/counters';
import { upsertModelPolicy, resetPolicyCachesForTests } from '@/lib/agent/policy-repo';
import { resetPrefsCacheForTests } from '@/lib/agent/prefs';
import { runMaintenanceBeat } from '@/lib/agent/maintenance';
import { adminHeaders, createMemberUser, jsonRequest, memberHeaders, readJson } from '../../test-helpers';
import { enableCapability, setupReadyMedia } from './helpers';

const BASE = 'http://gw.test/api/admin/agent/capability';

let userId = '';

beforeEach(() => {
  ({ userId } = setupReadyMedia());
  resetPolicyCachesForTests();
  resetPrefsCacheForTests();
  resetAvailabilityCacheForTests();
  resetUnclassifiedToolsForTests();
  resetSkipCountersForTests();
});

function admin(path: string, body?: unknown, method = body === undefined ? 'GET' : 'POST'): Request {
  return jsonRequest(`${BASE}${path}`, { method, headers: { ...adminHeaders(), host: 'gw.test' }, body });
}

describe('GET /api/admin/agent/capability (AC-CA-19)', () => {
  it('returns the settings, six coverage rows, counters and warnings', async () => {
    const response = await snapshotRoute(admin(''));
    expect(response.status).toBe(200);
    const { data } = await readJson<{ data: Record<string, any> }>(response);
    expect(Object.keys(data).sort()).toEqual(
      ['bySource', 'counters', 'coverage', 'days', 'detectedOrigin', 'executors', 'intake', 'settings', 'warnings'],
    );
    expect(data.coverage.map((row: { id: string }) => row.id)).toEqual(
      ['ai_image', 'ai_video', 'tts', 'image_search', 'video_search', 'audio_search'],
    );
    const image = data.coverage.find((row: { id: string }) => row.id === 'ai_image');
    expect(image).toMatchObject({ readiness: 'ready', hintEligible: true, hints: 0, followed: 0, unmet: 0 });
    expect(Object.keys(image.tierGrants).sort()).toEqual(['basic', 'premium', 'standard']);
    expect(data.coverage.find((row: { id: string }) => row.id === 'tts').hintEligible).toBe(false);
    expect(data.detectedOrigin).toBe('http://gw.test');
    expect(data.warnings).toEqual(expect.arrayContaining(['origin_http', 'no_fast_model', 'reflection_off_everywhere']));
    expect(data.settings.enabled).toBe(false);
    expect(Object.keys(data.counters).sort()).toEqual(['needInvalid', 'noExecutor', 'noOrigin', 'passFailed']);
  });

  it('sums the window and falls back to 7 days for anything but 30', async () => {
    upsertCapabilityDaily({ day: new Date().toISOString().slice(0, 10), capability: 'ai_image', source: 'lexicon', hints: 3, unmet: 1 });
    const read = async (query: string) => (await readJson<{ data: any }>(await snapshotRoute(admin(query)))).data;
    const week = await read('?days=7');
    expect(week.coverage[0]).toMatchObject({ hints: 3, unmet: 1 });
    expect(week.bySource.lexicon).toBe(3);
    expect((await read('?days=30')).days).toBe(30);
    expect((await read('?days=5')).days).toBe(7);
  });

  it('refuses a member and a guest', async () => {
    const member = createMemberUser('someone');
    const request = jsonRequest(BASE, { method: 'GET', headers: memberHeaders(member) });
    expect((await snapshotRoute(request)).status).toBe(403);
    expect((await snapshotRoute(jsonRequest(BASE, { method: 'GET' }))).status).toBe(401);
  });

  it('is written through the clamped configuration route, not a route of its own', async () => {
    const patch = jsonRequest('http://gw.test/api/admin/agent/config', {
      method: 'PATCH',
      headers: adminHeaders(),
      body: { capability: { enabled: true, budgetUnits: 1, maxCards: 9, unknown: true } },
    });
    const { data } = await readJson<{ data: { capability: Record<string, unknown> } }>(await configRoute(patch));
    expect(data.capability).toMatchObject({ enabled: true, budgetUnits: 400, maxCards: 3 });
    expect(data.capability).not.toHaveProperty('unknown');
  });
});

describe('POST /api/admin/agent/capability/dry-run (AC-CA-19)', () => {
  async function dryRun(body: unknown) {
    const response = await dryRunRoute(admin('/dry-run', body));
    return { status: response.status, ...(await readJson<{ data?: any; error?: any }>(response)) };
  }

  it('shows hits, executor, usable capabilities and the block with a placeholder pass', async () => {
    const { status, data } = await dryRun({ text: '帮我画一张赛博朋克风格的猫', toolNames: ['Bash'] });
    expect(status).toBe(200);
    expect(data).toMatchObject({ executor: 'shell', usable: ['ai_image'], unmet: [], mode: 'card' });
    expect(data.hits).toEqual([{ id: 'ai_image', rule: 'zh.image.measure' }]);
    expect(data.envelope).toContain('Bearer arp1.preview');
    expect(data.envelope).toContain('Base: http://gw.test');
    expect(data.units).toBeGreaterThan(500);
    expect(data.reasons).toEqual([]);
  });

  it('explains why nothing would be sent', async () => {
    expect((await dryRun({ text: 'fix the build' })).data).toMatchObject({ mode: 'none', envelope: null, reasons: ['no_intent'] });
    const unmet = (await dryRun({ text: '帮我生成一段5秒的海浪视频', toolNames: ['Bash'] })).data;
    expect(unmet).toMatchObject({ mode: 'none', unmet: ['ai_video'], usable: [] });
    expect(unmet.reasons).toEqual(['capability_unmet', 'nothing_usable']);
    const pointer = (await dryRun({ text: 'draw a poster', toolNames: [] })).data;
    expect(pointer).toMatchObject({ mode: 'pointer', executor: 'none' });
  });

  it('works before the master switch is on, and writes nothing at all', async () => {
    await dryRun({ text: 'draw a poster', toolNames: ['Bash'] });
    expect(queryAll('SELECT * FROM agent_capability_daily')).toEqual([]);
    expect(queryAll('SELECT * FROM agent_runs')).toEqual([]);
  });

  it('rejects bad input and a non-admin', async () => {
    expect((await dryRun({ text: '' })).status).toBe(400);
    expect((await dryRun({ text: 'x'.repeat(1001) })).status).toBe(400);
    expect((await dryRun({ text: 'hi', tier: 'gold' })).status).toBe(400);
    expect((await dryRun({ text: 'hi', toolNames: Array.from({ length: 65 }, () => 'a') })).status).toBe(400);
    const member = createMemberUser('someone');
    const request = jsonRequest(`${BASE}/dry-run`, { headers: memberHeaders(member), body: { text: 'hi' } });
    expect((await dryRunRoute(request)).status).toBe(403);
  });
});

describe('adoption roll-up (AC-CA-20)', () => {
  const NOW = Date.parse('2026-11-22T12:00:00Z');
  const placed = (at: number, key = 'key-1', ids = ['ai_image'], sources = ['lexicon']) =>
    insertRun({
      userId, apiKeyId: key, modelId: 'm', kind: 'inject', status: 'ok',
      detail: { capability: { ids, sources, mode: 'card', units: 100 } }, createdAt: at,
    } as never);
  const call = (at: number, patch: Record<string, unknown> = {}) =>
    insertRequestLog({
      protocol: 'openai', path: '/api/v1/media/images/generations', model: null, upstream: null,
      status: 200, latencyMs: 5, inputTokens: null, outputTokens: null, apiKeyId: 'key-1',
      capability: 'ai_image', createdAt: at, stream: false, ...patch,
    } as never);
  const followed = () =>
    queryAll<{ capability: string; source: string; followed: number }>(
      'SELECT capability, source, followed FROM agent_capability_daily WHERE followed > 0',
    );

  it('counts a call of the same key and capability within 30 minutes, and nothing else', () => {
    placed(NOW - 3_600_000);
    call(NOW - 3_600_000 + 10 * 60_000);
    placed(NOW - 7_200_000);
    call(NOW - 7_200_000 + 31 * 60_000);
    placed(NOW - 10_800_000);
    call(NOW - 10_800_000 + 60_000, { status: 500 });
    placed(NOW - 14_400_000);
    call(NOW - 14_400_000 + 60_000, { apiKeyId: 'other-key' });
    placed(NOW - 18_000_000);
    call(NOW - 18_000_000 + 60_000, { capability: 'tts' });
    expect(rollupAdoption(NOW)).toBe(1);
    expect(followed()).toEqual([{ capability: 'ai_image', source: 'lexicon', followed: 1 }]);
  });

  it('is idempotent and keeps hints and unmet untouched', () => {
    upsertCapabilityDaily({ day: '2026-11-22', capability: 'ai_image', source: 'lexicon', hints: 4, unmet: 2 });
    placed(NOW - 3_600_000);
    call(NOW - 3_000_000);
    rollupAdoption(NOW);
    rollupAdoption(NOW);
    const row = queryAll<Record<string, number>>('SELECT * FROM agent_capability_daily')[0];
    expect(row).toMatchObject({ hints: 4, unmet: 2, followed: 1 });
  });

  it('resets a day that no longer has a follow-up and ignores damaged detail', () => {
    upsertCapabilityDaily({ day: '2026-11-22', capability: 'ai_image', source: 'lexicon', hints: 1, unmet: 0 });
    execute("UPDATE agent_capability_daily SET followed = 5 WHERE day = '2026-11-22'");
    insertRun({ userId, apiKeyId: 'key-1', modelId: 'm', kind: 'inject', status: 'ok', detail: {}, createdAt: NOW - 1000 } as never);
    execute("UPDATE agent_runs SET detail_json = 'not json'");
    expect(rollupAdoption(NOW)).toBe(0);
    expect(queryAll<{ followed: number }>('SELECT followed FROM agent_capability_daily')[0]?.followed).toBe(0);
  });

  it('has no user column, prunes by day and runs in the maintenance beat', () => {
    const columns = queryAll<{ name: string }>("SELECT name FROM pragma_table_info('agent_capability_daily')").map((c) => c.name);
    expect(columns).toEqual(['day', 'capability', 'source', 'hints', 'followed', 'unmet']);
    upsertCapabilityDaily({ day: '2020-01-01', capability: 'tts', source: 'gap', hints: 1, unmet: 0 });
    upsertCapabilityDaily({ day: '2026-11-21', capability: 'tts', source: 'gap', hints: 1, unmet: 0 });
    expect(pruneCapabilityDaily('2026-01-01')).toBe(1);
    const beat = runMaintenanceBeat(NOW);
    expect(beat).toMatchObject({ adoptionRows: 0 });
    expect(readCapabilityStats('2026-11-01').byCapability.find((entry) => entry.id === 'tts')?.hints).toBe(1);
  });

  it('ignores an unknown capability or source when counting', () => {
    upsertCapabilityDaily({ day: '2026-11-22', capability: 'web_search', source: 'lexicon', hints: 1, unmet: 0 });
    upsertCapabilityDaily({ day: '2026-11-22', capability: 'tts', source: 'telepathy', hints: 1, unmet: 0 });
    expect(queryAll('SELECT * FROM agent_capability_daily')).toEqual([]);
  });
});

describe('member switch, client status and preview (AC-CA-12, AC-CA-18)', () => {
  it('stores capabilityHints per member and reports it, defaulting to on', async () => {
    const member = createMemberUser('someone');
    const get = async () => (await readJson<{ data: any }>(await prefsGet(jsonRequest('http://gw.test/api/me/agent/prefs', { method: 'GET', headers: memberHeaders(member) })))).data;
    expect((await get()).capabilityHints).toBe(true);
    const patch = jsonRequest('http://gw.test/api/me/agent/prefs', { method: 'PATCH', headers: memberHeaders(member), body: { capabilityHints: false } });
    expect((await readJson<{ data: any }>(await prefsPatch(patch))).data.capabilityHints).toBe(false);
    const bad = jsonRequest('http://gw.test/api/me/agent/prefs', { method: 'PATCH', headers: memberHeaders(member), body: { capabilityHints: 'yes' } });
    expect((await prefsPatch(bad)).status).toBe(400);
  });

  it('is switched off for a member, which also makes the plan skip capability awareness', async () => {
    enableCapability();
    upsertModelPolicy('claude-test', { reflection: true });
    const member = createMemberUser('someone');
    const preview = async (message: string) => {
      const request = jsonRequest('http://gw.test/api/me/agent/preview', {
        headers: { ...memberHeaders(member), host: 'gw.test' },
        body: { model: 'claude-test', message, toolNames: ['Bash'] },
      });
      return (await readJson<{ data: { block: string | null; manifest: { capability: any } } }>(await previewRoute(request))).data;
    };
    const on = await preview('帮我画一张猫');
    expect(on.block).toContain('<aragon_capabilities');
    expect(on.block).toContain('arp1.preview');
    expect(on.manifest.capability).toMatchObject({ ids: ['ai_image'], mode: 'card' });
    expect(queryAll('SELECT * FROM agent_capability_daily')).toEqual([]);
    const request = jsonRequest('http://gw.test/api/me/agent/prefs', { method: 'PATCH', headers: memberHeaders(member), body: { capabilityHints: false } });
    await prefsPatch(request);
    resetPrefsCacheForTests();
    expect((await preview('帮我画一张猫')).block).toBeNull();
  });

  it('adds a capability block to the client self-check', async () => {
    enableCapability();
    upsertModelPolicy('claude-test', { reflection: true });
    const member = createMemberUser('someone');
    const { key } = createApiKeyForActor('k', { userId: member.id, role: 'member' }, 'self-check-key');
    const response = await clientAgentRoute(new Request('http://gw.test/api/v1/agent', { headers: { 'x-api-key': key } }));
    const { data } = await readJson<{ data: { capability: Record<string, unknown> } }>(response);
    expect(data.capability).toEqual({
      enabled: true,
      active: true,
      sources: { lexicon: true, reflection: true, gap: true, intake: true },
      pass: true,
    });
  });
});

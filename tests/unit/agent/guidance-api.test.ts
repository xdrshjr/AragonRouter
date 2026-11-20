import { beforeEach, describe, expect, it } from 'vitest';
import { GET as listGuidanceRoute, POST as createGuidanceRoute } from '@/app/api/admin/agent/guidance/route';
import {
  DELETE as deleteGuidanceRoute,
  PATCH as patchGuidanceRoute,
} from '@/app/api/admin/agent/guidance/[id]/route';
import { POST as previewRoute } from '@/app/api/admin/agent/guidance/preview/route';
import { GET as exportRoute } from '@/app/api/admin/agent/guidance/export/route';
import { POST as importRoute } from '@/app/api/admin/agent/guidance/import/route';
import { GET as memberGuidanceRoute } from '@/app/api/me/agent/guidance/route';
import { PATCH as configRoute } from '@/app/api/admin/agent/config/route';
import { queryAll } from '@/lib/db';
import { invalidateAgentConfigCache } from '@/lib/agent/config';
import { invalidateGuidanceCache } from '@/lib/agent/guidance/cache';
import { resetPolicyCachesForTests, upsertModelPolicy } from '@/lib/agent/policy-repo';
import { resetPrefsCacheForTests } from '@/lib/agent/prefs';
import {
  adminHeaders,
  createMemberUser,
  jsonRequest,
  memberHeaders,
  prepareTestEnv,
  readJson,
  routeContext,
} from '../test-helpers';

const BASE = 'http://localhost/api/admin/agent/guidance';

interface Item {
  id: string;
  title: string;
  units: number;
  fits: boolean;
  enabled: boolean;
}

function admin(method: string, path: string, body?: unknown): Request {
  return jsonRequest(`${BASE}${path}`, { method, headers: adminHeaders(), body });
}

async function create(body: unknown): Promise<Item> {
  const response = await createGuidanceRoute(admin('POST', '', body));
  expect(response.status).toBe(201);
  return (await readJson<{ data: { item: Item } }>(response)).data.item;
}

beforeEach(() => {
  prepareTestEnv();
  invalidateAgentConfigCache();
  invalidateGuidanceCache();
  resetPolicyCachesForTests();
  resetPrefsCacheForTests();
});

describe('administrator guidance routes (AC-91, AC-93)', () => {
  it('creates, lists with units and fit, patches and deletes only with confirmation', async () => {
    const item = await create({ title: 'Commit style', body: 'Use the imperative mood', always: true });
    expect(item).toMatchObject({ title: 'Commit style', enabled: true, units: 35 });
    const list = await readJson<{ data: { items: Item[]; cap: number; poolWarning: unknown; config: { budgetUnits: number } } }>(
      await listGuidanceRoute(admin('GET', '')),
    );
    expect(list.data).toMatchObject({ cap: 100, poolWarning: null, config: { budgetUnits: 800 } });
    expect(list.data.items.map((entry) => entry.fits)).toEqual([true]);
    const patched = await patchGuidanceRoute(admin('PATCH', `/${item.id}`, { enabled: false }), routeContext({ id: item.id }));
    expect((await readJson<{ data: { item: Item } }>(patched)).data.item.enabled).toBe(false);
    const refused = await deleteGuidanceRoute(admin('DELETE', `/${item.id}`), routeContext({ id: item.id }));
    expect(refused.status).toBe(400);
    const deleted = await deleteGuidanceRoute(admin('DELETE', `/${item.id}`, { confirm: true }), routeContext({ id: item.id }));
    expect(deleted.status).toBe(200);
    const missing = await patchGuidanceRoute(admin('PATCH', `/${item.id}`, { enabled: true }), routeContext({ id: item.id }));
    expect(missing.status).toBe(404);
  });

  it('answers 409 for a duplicate and 422 for a secret without echoing it', async () => {
    await create({ title: 'Same', body: 'Same body' });
    expect((await createGuidanceRoute(admin('POST', '', { title: 'Same', body: 'Same body' }))).status).toBe(409);
    const secret = 'sk-abcdefghijklmnopqrstuvwxyz0123';
    const response = await createGuidanceRoute(admin('POST', '', { title: 'Leak', body: secret }));
    expect(response.status).toBe(422);
    expect(JSON.stringify(await readJson(response))).not.toContain(secret);
  });

  it('writes one audit row per change, with a title and a hash but no body', async () => {
    const item = await create({ title: 'Audited', body: 'Highly confidential wording' });
    await deleteGuidanceRoute(admin('DELETE', `/${item.id}`, { confirm: true }), routeContext({ id: item.id }));
    const rows = queryAll<{ action: string; detail: string }>('SELECT action, detail FROM agent_audit ORDER BY at, id');
    expect(rows.map((row) => row.action)).toEqual(['guidance_create', 'guidance_delete']);
    for (const row of rows) {
      expect(row.detail).toMatch(/^Audited #[0-9a-f]{12}$/);
      expect(row.detail).not.toContain('confidential');
    }
  });

  it('flags the pool sum only while guidance is enabled, and saves the settings through the config route', async () => {
    const patch = await configRoute(
      jsonRequest('http://localhost/api/admin/agent/config', {
        method: 'PATCH', headers: adminHeaders(), body: { guidance: { enabled: true, budgetUnits: 99999 } },
      }),
    );
    expect(((await readJson<{ data: { guidance: { budgetUnits: number } } }>(patch)).data).guidance.budgetUnits).toBe(2000);
    const list = await readJson<{ data: { poolWarning: { sum: number; total: number } | null } }>(
      await listGuidanceRoute(admin('GET', '')),
    );
    expect(list.data.poolWarning).toEqual({ sum: 1200 + 1600 + 2000, total: 3200 });
  });

  it('exports a pack and imports it as drafts, and previews without writing', async () => {
    await create({ title: 'Terms', body: 'Glossary', always: true });
    const exported = await exportRoute(admin('GET', '/export'));
    expect(exported.headers.get('cache-control')).toBe('no-store');
    expect(exported.headers.get('content-disposition')).toContain('aragon-guidance-');
    const pack = await readJson<{ items: unknown[] }>(exported);
    const imported = await importRoute(admin('POST', '/import', { ...pack, items: [{ title: 'New', body: 'Fresh' }] }));
    expect((await readJson<{ data: { created: number } }>(imported)).data.created).toBe(1);
    const preview = await previewRoute(admin('POST', '/preview', { model: 'm', tier: 'basic', message: 'hello' }));
    expect(preview.status).toBe(200);
    expect(queryAll('SELECT 1 FROM agent_audit')).toHaveLength(2);
  });
});

describe('member access is read-only (AC-93)', () => {
  it('forbids every administrator guidance route', async () => {
    const member = createMemberUser();
    const headers = memberHeaders(member);
    const call = (method: string, path: string) => jsonRequest(`${BASE}${path}`, { method, headers, body: method === 'GET' ? undefined : {} });
    expect((await listGuidanceRoute(call('GET', ''))).status).toBe(403);
    expect((await createGuidanceRoute(call('POST', ''))).status).toBe(403);
    expect((await patchGuidanceRoute(call('PATCH', '/og_x'), routeContext({ id: 'og_x' }))).status).toBe(403);
    expect((await deleteGuidanceRoute(call('DELETE', '/og_x'), routeContext({ id: 'og_x' }))).status).toBe(403);
    expect((await previewRoute(call('POST', '/preview'))).status).toBe(403);
    expect((await exportRoute(call('GET', '/export'))).status).toBe(403);
    expect((await importRoute(call('POST', '/import'))).status).toBe(403);
  });

  it('shows a member only applicable entries, without the raw model or tier configuration', async () => {
    const member = createMemberUser();
    upsertModelPolicy('claude-test', { gene: true });
    await create({ title: 'For everyone', body: 'visible', models: null, tiers: null });
    await create({ title: 'Premium only', body: 'hidden', tiers: ['premium'] });
    await create({ title: 'Scoped', body: 'one model', models: ['claude-test'] });
    await create({ title: 'Draft', body: 'not live', enabled: false });
    const response = await memberGuidanceRoute(
      jsonRequest('http://localhost/api/me/agent/guidance', { method: 'GET', headers: memberHeaders(member) }),
    );
    const { data } = await readJson<{ data: { items: Record<string, unknown>[]; applies: boolean } }>(response);
    expect(data.items.map((item) => item.title)).toEqual(['For everyone', 'Scoped']);
    expect(Object.keys(data.items[0] ?? {}).sort()).toEqual(['always', 'body', 'id', 'modelNames', 'title']);
    expect(JSON.stringify(data)).not.toContain('tiers');
    expect(data.items[1]?.modelNames).toEqual(['claude-test']);
    expect(data.applies).toBe(false);
  });
});

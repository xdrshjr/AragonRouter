import { beforeEach, describe, expect, it } from 'vitest';
import { PUT as putModel } from '@/app/api/admin/agent/models/route';
import { applyAdditiveColumnMigrations, execute, loadSqliteModule } from '@/lib/db';
import { loadAgentConfig, mergeAgentConfig, saveAgentConfig } from '@/lib/agent/config';
import { resetBookkeepingForTests, BookkeepingBuffer } from '@/lib/agent/bookkeeping';
import { resetPolicyFastCacheForTests, resolveAgentPlan } from '@/lib/agent/policy';
import {
  getModelPolicy,
  resetPolicyCachesForTests,
  upsertModelPolicy,
} from '@/lib/agent/policy-repo';
import { createMemory } from '@/lib/agent/memory/repository';
import { resetPrefsCacheForTests } from '@/lib/agent/prefs';
import { relay } from '@/lib/proxy';
import { createProvider } from '@/lib/providers';
import {
  UPSTREAM_ANTHROPIC_KEY,
  adminHeaders,
  createMemberUser,
  jsonRequest,
  prepareTestEnv,
  readJson,
} from '../test-helpers';

const MODEL = 'claude-test';
const URL_BASE = 'http://localhost/api/admin/agent/models';

beforeEach(() => {
  prepareTestEnv();
  resetPolicyCachesForTests();
  resetPrefsCacheForTests();
  resetPolicyFastCacheForTests();
  resetBookkeepingForTests(new BookkeepingBuffer({ flushMs: 5 }));
  createProvider({
    name: 'a',
    protocol: 'anthropic',
    baseUrl: 'https://api.anthropic.com/',
    apiKey: UPSTREAM_ANTHROPIC_KEY,
  });
});

function enable(placement?: 'tail' | 'system' | null): void {
  saveAgentConfig(mergeAgentConfig(loadAgentConfig(), { enabled: true }));
  upsertModelPolicy(MODEL, { memory: true, ...(placement === undefined ? {} : { placement }) });
}

function planFor(userId: string) {
  const planned = resolveAgentPlan({ keyId: 'k', ownerUserId: userId, modelKey: MODEL, headerOff: false });
  if (!planned.ok) throw new Error(`no plan: ${planned.reason}`);
  return planned.plan;
}

describe('per-model placement (AC-67)', () => {
  it('inherits the global placement when the row says nothing, and lets the row override it', () => {
    const user = createMemberUser();
    enable();
    expect(planFor(user.id).placement).toBe('tail');
    saveAgentConfig(mergeAgentConfig(loadAgentConfig(), { inject: { placement: 'system' } }));
    expect(planFor(user.id).placement).toBe('system');
    upsertModelPolicy(MODEL, { placement: 'tail' });
    expect(planFor(user.id).placement).toBe('tail');
    upsertModelPolicy(MODEL, { placement: null });
    expect(planFor(user.id).placement).toBe('system');
  });

  it('keeps the placement when other fields of the row change', () => {
    enable('system');
    upsertModelPolicy(MODEL, { gene: true });
    expect(getModelPolicy(MODEL)?.placement).toBe('system');
  });

  it('reads a damaged stored value as inherit instead of failing the plan', () => {
    const user = createMemberUser();
    enable();
    execute('PRAGMA ignore_check_constraints = ON');
    execute("UPDATE agent_model_policies SET placement = 'sideways'");
    execute('PRAGMA ignore_check_constraints = OFF');
    expect(getModelPolicy(MODEL)?.placement).toBeNull();
    expect(planFor(user.id).placement).toBe('tail');
  });

  it('puts the envelope in the system prompt, not the user tail, when the model says system', async () => {
    const user = createMemberUser();
    enable('system');
    const seen: string[] = [];
    const fetchImpl = (async (_url: unknown, init?: RequestInit) => {
      seen.push(String(init?.body ?? ''));
      return new Response(
        JSON.stringify({ content: [{ type: 'text', text: 'ok' }], usage: { input_tokens: 1, output_tokens: 1 } }),
        { status: 200, headers: { 'content-type': 'application/json' } },
      );
    }) as typeof fetch;
    createMemory(user.id, { title: 'pm', body: 'uses pnpm', load: 'pinned' }, { perUserCap: 500 });
    const body = { model: MODEL, max_tokens: 64, messages: [{ role: 'user', content: 'install' }] };
    const result = await relay({
      protocol: 'anthropic',
      request: jsonRequest('http://localhost/api/v1/messages', {
        headers: { 'x-api-key': 'ar-client' },
        body,
      }),
      body,
      apiKeyId: 'key-1',
      ownerUserId: user.id,
      fetchImpl,
    });
    await result.response.text();
    const sent = JSON.parse(seen[0] ?? '{}') as {
      system: { text: string }[];
      messages: { content: unknown }[];
    };
    expect(JSON.stringify(sent.system)).toContain('<aragon_agent');
    expect(JSON.stringify(sent.messages)).not.toContain('<aragon_agent');
    expect(sent.messages).toEqual([{ role: 'user', content: 'install' }]);
  });
});

describe('PUT /api/admin/agent/models placement', () => {
  const put = (body: Record<string, unknown>) =>
    putModel(jsonRequest(URL_BASE, { method: 'PUT', headers: adminHeaders(), body }));

  it('stores tail and system, clears with null, and rejects anything else', async () => {
    expect((await put({ modelId: 'm-1', placement: 'system' })).status).toBe(200);
    expect(getModelPolicy('m-1')?.placement).toBe('system');
    expect((await put({ modelId: 'm-1', placement: null })).status).toBe(200);
    expect(getModelPolicy('m-1')?.placement).toBeNull();
    const bad = await put({ modelId: 'm-1', placement: 'sideways' });
    expect(bad.status).toBe(400);
    const payload = await readJson<{ error: { code: string; details?: { path: string } } }>(bad);
    expect(payload.error.code).toBe('AGENT_VALIDATION');
    expect(payload.error.details?.path).toBe('placement');
  });
});

describe('placement column on an older database (AC-67)', () => {
  it('is added once, keeps existing rows as inherit and enforces its CHECK', () => {
    const { DatabaseSync } = loadSqliteModule();
    const db = new DatabaseSync(':memory:');
    db.exec(
      `CREATE TABLE agent_model_policies (
         model_id_lower TEXT PRIMARY KEY, model_id TEXT NOT NULL, note TEXT NOT NULL DEFAULT '')`,
    );
    db.exec("INSERT INTO agent_model_policies (model_id_lower, model_id) VALUES ('old', 'Old')");
    expect(applyAdditiveColumnMigrations(db)).toContain('agent_model_policies.placement');
    expect(applyAdditiveColumnMigrations(db)).not.toContain('agent_model_policies.placement');
    const row = db.prepare('SELECT placement FROM agent_model_policies').get() as { placement: unknown };
    expect(row.placement).toBeNull();
    db.exec("UPDATE agent_model_policies SET placement = 'system'");
    expect(() => db.exec("UPDATE agent_model_policies SET placement = 'x'")).toThrow();
    db.close();
  });
});

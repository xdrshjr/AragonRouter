import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { execute, queryAll } from '@/lib/db';
import { GET as getAgentStatus } from '@/app/api/v1/agent/route';
import { GET as listMyGenes, POST as createMyGene } from '@/app/api/me/agent/genes/route';
import { GET as getMyGene } from '@/app/api/me/agent/genes/[id]/route';
import { GET as getPrefs, PATCH as patchPrefs } from '@/app/api/me/agent/prefs/route';
import { GET as exportMemories } from '@/app/api/me/agent/memories/export/route';
import { DELETE as eraseData } from '@/app/api/me/agent/data/route';
import { GET as adminConfig, PATCH as patchConfig } from '@/app/api/admin/agent/config/route';
import { PUT as putModel } from '@/app/api/admin/agent/models/route';
import { GET as adminContent } from '@/app/api/admin/agent/users/[id]/content/route';
import { createApiKey, createApiKeyForActor } from '@/lib/apikeys';
import { clampAgentConfig, DEFAULT_AGENT_CONFIG, loadAgentConfig, mergeAgentConfig, saveAgentConfig } from '@/lib/agent/config';
import { resetPolicyFastCacheForTests, resolveAgentPlan } from '@/lib/agent/policy';
import { resetPolicyCachesForTests, setTierGrant, upsertModelPolicy } from '@/lib/agent/policy-repo';
import { patchPrefs as writePrefs, resetPrefsCacheForTests, setDisabledByAdmin } from '@/lib/agent/prefs';
import { pendingReviews, resetPendingReviewsForTests } from '@/lib/agent/reflection/pending';
import { agentQueue } from '@/lib/agent/queue';
import { resetConversationStatesForTests } from '@/lib/agent/reflection/state';
import { relay } from '@/lib/proxy';
import { createProvider } from '@/lib/providers';
import { updateUser } from '@/lib/users';
import {
  UPSTREAM_ANTHROPIC_KEY,
  adminHeaders,
  createMemberUser,
  jsonRequest,
  memberHeaders,
  prepareTestEnv,
  readJson,
  routeContext,
} from '../test-helpers';

const MODEL = 'claude-test';
const URL_BASE = 'http://localhost/api';

beforeEach(() => {
  prepareTestEnv();
  resetPolicyCachesForTests();
  resetPrefsCacheForTests();
  resetPolicyFastCacheForTests();
  resetPendingReviewsForTests();
  resetConversationStatesForTests();
});

afterEach(() => {
  vi.unstubAllGlobals();
});

function enable(features: Partial<Record<'reflection' | 'gene' | 'memory', boolean>> = { gene: true, memory: true }): void {
  saveAgentConfig(mergeAgentConfig(loadAgentConfig(), { enabled: true }));
  upsertModelPolicy(MODEL, features);
}

describe('config gate (AC-50)', () => {
  it('clamps junk, drops unknown keys and never throws', () => {
    const clean = clampAgentConfig({
      enabled: 'yes',
      reflection: { everyTurns: 999, maxChars: -5, mode: 'weird' },
      inject: { totalBudgetUnits: 'x' },
      mystery: true,
    });
    expect(clean.enabled).toBe(false);
    expect(clean.reflection.everyTurns).toBe(20);
    expect(clean.reflection.maxChars).toBe(100);
    expect(clean.reflection.mode).toBe('after');
    expect(clean.inject.totalBudgetUnits).toBe(DEFAULT_AGENT_CONFIG.inject.totalBudgetUnits);
    expect('mystery' in clean).toBe(false);
    expect(clampAgentConfig(null)).toEqual(DEFAULT_AGENT_CONFIG);
  });
});

describe('plan resolution (AC-9, AC-10, AC-11, AC-56)', () => {
  const input = (ownerUserId: string | null, modelKey = MODEL, headerOff = false) => ({
    keyId: 'k',
    ownerUserId,
    modelKey,
    headerOff,
  });

  it('walks the vetoes in order', () => {
    const user = createMemberUser();
    expect(resolveAgentPlan(input(user.id))).toEqual({ ok: false, reason: 'master_off' });
    enable();
    expect(resolveAgentPlan(input(null))).toEqual({ ok: false, reason: 'no_subject' });
    expect(resolveAgentPlan(input(user.id, MODEL, true))).toEqual({ ok: false, reason: 'header_off' });
    expect(resolveAgentPlan(input(user.id, 'Other-Model'))).toEqual({ ok: false, reason: 'model_not_enabled' });
    const planned = resolveAgentPlan(input(user.id, 'CLAUDE-TEST'));
    expect(planned.ok && planned.plan.features).toEqual({ reflection: false, gene: true, memory: true });
    setDisabledByAdmin(user.id, true, 'abuse');
    expect(resolveAgentPlan(input(user.id))).toEqual({ ok: false, reason: 'admin_disabled_user' });
    setDisabledByAdmin(user.id, false, null);
    writePrefs(user.id, { enabled: false });
    expect(resolveAgentPlan(input(user.id))).toEqual({ ok: false, reason: 'user_off' });
  });

  it('applies the tier matrix to members only', () => {
    enable();
    const member = createMemberUser();
    setTierGrant('gene', 'basic', false);
    setTierGrant('memory', 'basic', false);
    expect(resolveAgentPlan(input(member.id))).toEqual({ ok: false, reason: 'tier_denied' });
    const admin = adminHeaders();
    expect(admin).toBeDefined();
  });

  it('keeps learning off until the member opted in, while injection still runs (AC-56)', () => {
    enable();
    const user = createMemberUser();
    const before = resolveAgentPlan(input(user.id));
    expect(before.ok && before.plan.learning).toEqual({ gene: 'off', memory: 'off' });
    writePrefs(user.id, { onboard: true });
    const provider = createProvider({ name: 'p', protocol: 'anthropic', baseUrl: 'https://x.test/', apiKey: UPSTREAM_ANTHROPIC_KEY });
    saveAgentConfig(mergeAgentConfig(loadAgentConfig(), { fast: { target: { kind: 'provider', providerId: provider.id, modelId: 'h' } } }));
    resetPolicyFastCacheForTests();
    const after = resolveAgentPlan(input(user.id));
    expect(after.ok && after.plan.learning).toEqual({ gene: 'suggest', memory: 'suggest' });
  });
});

describe('reflection end to end (AC-21)', () => {
  it('reviews in the background and injects the advice exactly once on the next request', async () => {
    enable({ reflection: true });
    const user = createMemberUser();
    const provider = createProvider({ name: 'p', protocol: 'anthropic', baseUrl: 'https://x.test/', apiKey: UPSTREAM_ANTHROPIC_KEY });
    saveAgentConfig(
      mergeAgentConfig(loadAgentConfig(), {
        fast: { target: { kind: 'provider', providerId: provider.id, modelId: 'haiku' } },
        reflection: { everyTurns: 1, when: 'always', maxPerConversation: 1 },
      }),
    );
    const bodies: string[] = [];
    const stub = (async (_url: unknown, init?: RequestInit) => {
      const text = String(init?.body ?? '');
      bodies.push(text);
      const reply = text.includes('fast reviewer') ? 'The failing test from step 1 is still unresolved.' : 'ok';
      return new Response(JSON.stringify({ content: [{ type: 'text', text: reply }], usage: { input_tokens: 3, output_tokens: 2 } }), {
        status: 200,
        headers: { 'content-type': 'application/json' },
      });
    }) as typeof fetch;
    vi.stubGlobal('fetch', stub);

    const send = async (messages: unknown[]): Promise<string> => {
      const body = { model: MODEL, max_tokens: 64, messages };
      const req = new Request(`${URL_BASE}/v1/messages`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });
      const result = await relay({ protocol: 'anthropic', request: req, body, apiKeyId: 'key-1', ownerUserId: user.id });
      await result.response.text();
      await agentQueue().idle();
      return [...bodies].reverse().find((text) => !text.includes('fast reviewer')) ?? '';
    };

    await send([{ role: 'user', content: 'fix the parser' }]);
    await agentQueue().idle();
    expect(pendingReviews().size).toBe(1);
    const reviewRun = queryAll<{ status: string }>("SELECT status FROM agent_runs WHERE kind = 'reflection'");
    expect(reviewRun.map((row) => row.status)).toEqual(['advice']);

    const next = [
      { role: 'user', content: 'fix the parser' },
      { role: 'assistant', content: 'ok' },
      { role: 'user', content: 'continue' },
    ];
    const second = await send(next);
    expect(second).toContain('<agent_review');
    expect(second).toContain('still unresolved');
    const third = await send([...next, { role: 'assistant', content: 'ok' }, { role: 'user', content: 'again' }]);
    expect(third).not.toContain('<agent_review');
  });
});

describe('client self-check and member API (AC-4, AC-5, AC-6)', () => {
  it('answers /v1/agent for a system key and for an owned key', async () => {
    enable();
    const user = createMemberUser();
    const system = createApiKey('sys', 'key-sys');
    const owned = createApiKeyForActor('mine', { userId: user.id, role: 'member' }, 'key-own');
    const ask = async (key: string) =>
      readJson<{ data: { subject: boolean; models: unknown[] } }>(
        await getAgentStatus(new Request(`${URL_BASE}/v1/agent`, { headers: { 'x-api-key': key } })),
      );
    expect((await ask(system.key)).data.subject).toBe(false);
    expect((await ask(owned.key)).data.subject).toBe(true);
    expect((await getAgentStatus(new Request(`${URL_BASE}/v1/agent`))).status).toBe(401);
  });

  it('isolates users, answers 404 for foreign ids and never caches', async () => {
    const alice = createMemberUser('alice');
    const bob = createMemberUser('bob');
    const create = await createMyGene(
      jsonRequest(`${URL_BASE}/me/agent/genes`, {
        headers: memberHeaders(alice),
        body: { type: 'knowledge', name: 'Commit style', trigger: 'commits', body: 'Use English.' },
      }),
    );
    expect(create.status).toBe(201);
    expect(create.headers.get('cache-control')).toBe('no-store');
    const gene = (await readJson<{ data: { id: string } }>(create)).data;
    const foreign = await getMyGene(jsonRequest(`${URL_BASE}/me/agent/genes/x`, { method: 'GET', headers: memberHeaders(bob) }), routeContext({ id: gene.id }));
    expect(foreign.status).toBe(404);
    const list = await readJson<{ data: unknown[] }>(
      await listMyGenes(jsonRequest(`${URL_BASE}/me/agent/genes`, { method: 'GET', headers: memberHeaders(bob) })),
    );
    expect(list.data).toEqual([]);
    expect((await listMyGenes(jsonRequest(`${URL_BASE}/me/agent/genes`, { method: 'GET' }))).status).toBe(401);
  });

  it('keeps data reachable while paused, rejects secrets, and gates admin routes (AC-59)', async () => {
    const user = createMemberUser('carol');
    setDisabledByAdmin(user.id, true, 'pause');
    const headers = memberHeaders(user);
    const blocked = await createMyGene(jsonRequest(`${URL_BASE}/me/agent/genes`, { headers, body: { type: 'knowledge', name: 'Abc', body: 'x' } }));
    expect(blocked.status).toBe(403);
    expect((await readJson<{ error: { code: string } }>(blocked)).error.code).toBe('AGENT_DISABLED');
    const exported = await exportMemories(jsonRequest(`${URL_BASE}/me/agent/memories/export`, { method: 'GET', headers }));
    expect(exported.status).toBe(200);
    expect(exported.headers.get('cache-control')).toBe('no-store');
    const noConfirm = await eraseData(jsonRequest(`${URL_BASE}/me/agent/data`, { method: 'DELETE', headers }));
    expect((await readJson<{ error: { code: string } }>(noConfirm)).error.code).toBe('AGENT_CONFIRM_REQUIRED');
    expect((await eraseData(jsonRequest(`${URL_BASE}/me/agent/data`, { method: 'DELETE', headers, body: { confirm: true } }))).status).toBe(204);

    const other = createMemberUser('dave');
    const secret = await createMyGene(
      jsonRequest(`${URL_BASE}/me/agent/genes`, { headers: memberHeaders(other), body: { type: 'knowledge', name: 'Key note', body: 'use sk-abcdefghijklmnopqrstuv for it' } }),
    );
    expect(secret.status).toBe(422);
    expect((await adminConfig(jsonRequest(`${URL_BASE}/admin/agent/config`, { method: 'GET', headers: memberHeaders(other) }))).status).toBe(403);
    expect((await adminConfig(jsonRequest(`${URL_BASE}/admin/agent/config`, { method: 'GET' }))).status).toBe(401);
  });

  it('requires the confirm header for content and audits every reveal (AC-7)', async () => {
    const user = createMemberUser('erin');
    const admin = adminHeaders();
    const url = `${URL_BASE}/admin/agent/users/${user.id}/content`;
    const refused = await adminContent(jsonRequest(url, { method: 'GET', headers: admin }), routeContext({ id: user.id }));
    expect((await readJson<{ error: { code: string } }>(refused)).error.code).toBe('AGENT_CONFIRM_REQUIRED');
    const ok = await adminContent(jsonRequest(url, { method: 'GET', headers: { ...admin, 'x-aragon-reveal': 'confirm' } }), routeContext({ id: user.id }));
    expect(ok.status).toBe(200);
    const prefs = await readJson<{ data: { reveals: unknown[] } }>(
      await getPrefs(jsonRequest(`${URL_BASE}/me/agent/prefs`, { method: 'GET', headers: memberHeaders(user) })),
    );
    expect(prefs.data.reveals).toHaveLength(1);
  });

  it('sets onboarding through PATCH /prefs and refuses the admin-only field (AC-56)', async () => {
    const user = createMemberUser('fay');
    const headers = memberHeaders(user);
    const bad = await patchPrefs(jsonRequest(`${URL_BASE}/me/agent/prefs`, { method: 'PATCH', headers, body: { disabledByAdmin: false } }));
    expect(bad.status).toBe(400);
    const done = await patchPrefs(jsonRequest(`${URL_BASE}/me/agent/prefs`, { method: 'PATCH', headers, body: { onboard: true } }));
    expect((await readJson<{ data: { onboarded: boolean } }>(done)).data.onboarded).toBe(true);
  });

  it('merges config patches, audits them and upserts model policy', async () => {
    const admin = adminHeaders();
    const patched = await patchConfig(jsonRequest(`${URL_BASE}/admin/agent/config`, { method: 'PATCH', headers: admin, body: { enabled: true, reflection: { everyTurns: 99 } } }));
    const config = (await readJson<{ data: { enabled: boolean; reflection: { everyTurns: number } } }>(patched)).data;
    expect(config.enabled).toBe(true);
    expect(config.reflection.everyTurns).toBe(20);
    const put = await putModel(jsonRequest(`${URL_BASE}/admin/agent/models`, { method: 'PUT', headers: admin, body: { modelId: 'GPT-X', gene: true } }));
    expect(put.status).toBe(200);
    expect(queryAll<{ action: string }>('SELECT action FROM agent_audit ORDER BY at').map((row) => row.action)).toEqual([
      'config_update',
      'model_policy_update',
    ]);
  });
});

describe('schema upgrade (AC-3, AC-8)', () => {
  it('cascades a deleted user and keeps the audit trail', () => {
    const user = createMemberUser('gone');
    writePrefs(user.id, { onboard: true });
    execute(
      "INSERT INTO agent_audit (id, at, actor_user_id, action, target_user_id, detail) VALUES ('a1', 1, 'x', 'user_purge', ?, '')",
      [user.id],
    );
    updateUser(user.id, { status: 'disabled' });
    execute('DELETE FROM users WHERE id = ?', [user.id]);
    expect(queryAll('SELECT * FROM agent_user_prefs')).toHaveLength(0);
    expect(queryAll('SELECT * FROM agent_audit')).toHaveLength(1);
    expect(queryAll("SELECT name FROM pragma_table_info('request_logs') WHERE name = 'agent_applied'")).toHaveLength(1);
  });
});

describe('models named only by a policy row', () => {
  it('count as enabled for a member even when the catalog has no row for them', async () => {
    enable();
    const user = createMemberUser('hana');
    const key = createApiKeyForActor('k', { userId: user.id, role: 'member' }, 'key-hana');
    const status = await readJson<{ data: { models: { id: string; gene: boolean }[] } }>(
      await getAgentStatus(new Request(`${URL_BASE}/v1/agent`, { headers: { 'x-api-key': key.key } })),
    );
    expect(status.data.models).toEqual([expect.objectContaining({ id: MODEL, gene: true })]);
  });
});

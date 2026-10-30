import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import * as modelsRoute from '@/app/api/me/models/route';
import { closeDb, execute } from '@/lib/db';
import { setModelEnabled, setTierGrant, upsertModel } from '@/lib/model-catalog';
import { createProvider } from '@/lib/providers';
import type { MyModelPublic } from '@/lib/types';
import {
  adminHeaders,
  createMemberUser,
  jsonRequest,
  prepareTestEnv,
  readJson,
  sessionHeadersFor,
} from '../test-helpers';

/**
 * C-ME-API `GET /api/me/models`.
 *
 * Seeds a real catalog + grant matrix and asserts what a member console may see:
 * only the models its tier is granted, in the documented DTO shape, and nothing that
 * belongs to the operator surface (row ids, `enabled`, the grant matrix) or to an
 * upstream (credentials, `base_url`).
 */

const BASE = 'http://localhost';

const UPSTREAM_SECRET = 'sk-ant-upstream-must-not-leak';
const UPSTREAM_BASE_URL = 'https://upstream.invalid/v1';

function seedCatalog(): void {
  upsertModel({ modelId: 'alpha-open', provider: 'anthropic', note: 'open for every tier' });
  upsertModel({ modelId: 'beta-standard', provider: 'openai', note: 'closed for basic' });
  const disabled = upsertModel({ modelId: 'gamma-disabled', provider: 'anthropic' });
  upsertModel({ modelId: 'delta-premium', provider: 'openai' });

  setTierGrant('beta-standard', 'basic', false);
  setTierGrant('delta-premium', 'basic', false);
  setTierGrant('delta-premium', 'standard', false);
  // The toggle takes the catalog row id, not the upstream model id.
  setModelEnabled(disabled.id, false);

  // An upstream with a real credential: nothing of it may reach a member.
  createProvider({
    name: 'Upstream Main',
    protocol: 'anthropic',
    baseUrl: UPSTREAM_BASE_URL,
    apiKey: UPSTREAM_SECRET,
  });
}

async function listModels(headers: Record<string, string>): Promise<Response> {
  return modelsRoute.GET(jsonRequest(`${BASE}/api/me/models`, { method: 'GET', headers }));
}

async function modelIds(headers: Record<string, string>): Promise<string[]> {
  const response = await listModels(headers);
  expect(response.status).toBe(200);
  const payload = await readJson<{ data: MyModelPublic[] }>(response);
  return payload.data.map((entry) => entry.modelId);
}

describe('C-ME-API GET /api/me/models', () => {
  beforeEach(() => {
    prepareTestEnv();
  });

  afterEach(() => {
    closeDb();
  });

  it('answers a guest with the shared 401 envelope', async () => {
    const response = await listModels({});
    expect(response.status).toBe(401);
    const payload = await readJson<{ error: { message: string }; data?: unknown }>(response);
    expect(payload.error.message).toBe('unauthorized');
    expect(payload.data).toBeUndefined();
  });

  it('returns exactly the models the caller tier is granted, sorted by model id', async () => {
    seedCatalog();
    const basic = createMemberUser('models-basic', { tier: 'basic' });
    const premium = createMemberUser('models-premium', { tier: 'premium' });

    // basic: alpha is open, beta is closed for basic, gamma is disabled, delta is premium-only.
    expect(await modelIds(sessionHeadersFor(basic.id))).toEqual(['alpha-open']);
    // premium sees every enabled model (each cell open or defaulted open).
    expect(await modelIds(sessionHeadersFor(premium.id))).toEqual([
      'alpha-open',
      'beta-standard',
      'delta-premium',
    ]);
  });

  it('gives an administrator every enabled model regardless of the matrix', async () => {
    seedCatalog();
    // Admins are not tier limited (same rule `resolveKeyAccess` applies to admin keys).
    expect(await modelIds(adminHeaders())).toEqual([
      'alpha-open',
      'beta-standard',
      'delta-premium',
    ]);
  });

  it('projects the documented DTO and leaks neither the catalog row nor the upstream', async () => {
    seedCatalog();
    const member = createMemberUser('models-shape', { tier: 'premium' });
    const response = await listModels(sessionHeadersFor(member.id));
    expect(response.status).toBe(200);
    const text = await response.text();
    const payload = JSON.parse(text) as { data: MyModelPublic[] };

    expect(payload.data).toHaveLength(3);
    for (const entry of payload.data) {
      // Exactly the four documented fields: no row id, no `enabled`, no `grants`.
      expect(Object.keys(entry).sort()).toEqual(['displayName', 'modelId', 'note', 'provider']);
      expect(entry.displayName).toBeNull();
      expect(typeof entry.modelId).toBe('string');
    }
    const alpha = payload.data.find((entry) => entry.modelId === 'alpha-open');
    expect(alpha).toEqual({
      modelId: 'alpha-open',
      displayName: null,
      provider: 'anthropic',
      note: 'open for every tier',
    });

    // Hygiene: no upstream credential, no base URL, no secret-ish field name.
    expect(text).not.toContain(UPSTREAM_SECRET);
    expect(text).not.toContain(UPSTREAM_BASE_URL);
    const forbiddenFields = [
      'api_key',
      'apiKey',
      'maskedKey',
      'bearer',
      'base_url',
      'enabled',
      'grants',
    ];
    for (const forbidden of forbiddenFields) {
      expect(text).not.toContain(forbidden);
    }
  });

  it('reports an empty list - not an error - when the tier has nothing enabled', async () => {
    const only = upsertModel({ modelId: 'gamma-only', provider: 'anthropic' });
    setModelEnabled(only.id, false);
    const member = createMemberUser('models-empty', { tier: 'basic' });

    const response = await listModels(sessionHeadersFor(member.id));
    expect(response.status).toBe(200);
    expect(await readJson<{ data: MyModelPublic[] }>(response)).toEqual({ data: [] });
  });

  it('never widens when the account disappears between authentication and the read', async () => {
    seedCatalog();
    const member = createMemberUser('models-ghost', { tier: 'premium' });
    const headers = sessionHeadersFor(member.id);
    // Delete the account: `user_sessions` cascades, so the cookie no longer resolves
    // and the request is answered as a guest instead of as an unscoped reader.
    execute('DELETE FROM users WHERE id = ?', [member.id]);

    const response = await listModels(headers);
    expect(response.status).toBe(401);
    expect(await readJson<{ error: { message: string } }>(response)).toEqual({
      error: { message: 'unauthorized' },
    });
  });
});

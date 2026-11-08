import { beforeEach, describe, expect, it } from 'vitest';
import * as restoreRoute from '@/app/api/admin/providers/[id]/credentials/restore/route';
import type { CredentialRestoreReport } from '@/lib/types';
import { deleteCredential, listCredentials } from '@/lib/provider-credentials';
import {
  adminHeaders,
  jsonRequest,
  memberHeaders,
  prepareTestEnv,
  readJson,
} from '../test-helpers';
import { makePool } from './fixtures';

/**
 * `POST /api/admin/providers/:id/credentials/restore` (AC-4).
 *
 * The endpoint undoes a delete. Everything it can refuse is a per-row `reason` in a 200;
 * only a malformed body (400), a missing provider (404) or a missing permission (401/403)
 * is an HTTP failure of the request itself.
 */

const BASE = 'http://localhost';

function post(providerId: string, body: unknown, headers = adminHeaders()): Request {
  return jsonRequest(`${BASE}/api/admin/providers/${providerId}/credentials/restore`, {
    method: 'POST',
    body,
    headers,
  });
}

function ctx(id: string): { params: Promise<{ id: string }> } {
  return { params: Promise.resolve({ id }) };
}

beforeEach(() => {
  prepareTestEnv();
});

describe('POST .../credentials/restore', () => {
  it('restores the batch a delete returned', async () => {
    const { provider, ids } = makePool({ keyCount: 2 });
    const deleted = deleteCredential(provider.id, ids[0] as string);

    const response = await restoreRoute.POST(
      post(provider.id, { batchId: deleted.batchId }),
      ctx(provider.id),
    );
    expect(response.status).toBe(200);
    const report = await readJson<{ data: CredentialRestoreReport }>(response);
    expect(report.data).toEqual({ restored: 1, failed: [] });
    expect(listCredentials(provider.id).data.map((row) => row.id)).toEqual(ids);
  });

  it('restores explicit ids as well', async () => {
    const { provider, ids } = makePool({ keyCount: 2 });
    deleteCredential(provider.id, ids[1] as string);

    const response = await restoreRoute.POST(
      post(provider.id, { ids: [ids[1] as string] }),
      ctx(provider.id),
    );
    expect(response.status).toBe(200);
    expect((await readJson<{ data: CredentialRestoreReport }>(response)).data.restored).toBe(1);
  });

  it('answers a partly successful undo with 200 and one reason per key', async () => {
    const { provider, ids } = makePool({ keyCount: 2 });
    const first = deleteCredential(provider.id, ids[0] as string);
    const second = deleteCredential(provider.id, ids[1] as string);

    const response = await restoreRoute.POST(
      post(provider.id, { ids: [ids[0] as string, ids[1] as string, 'ghost'] }),
      ctx(provider.id),
    );
    expect(response.status).toBe(200);
    const { data } = await readJson<{ data: CredentialRestoreReport }>(response);
    expect(data.restored).toBe(2);
    expect(data.failed).toEqual([{ id: 'ghost', reason: 'not_found' }]);
    expect(second.batchId).not.toBe(first.batchId);
  });

  it('refuses a body that names both or neither', async () => {
    const { provider } = makePool({ keyCount: 1 });
    for (const body of [{}, { batchId: 'b', ids: ['a'] }]) {
      const response = await restoreRoute.POST(post(provider.id, body), ctx(provider.id));
      expect(response.status).toBe(400);
      expect(JSON.stringify(await readJson(response))).toContain('exactly one of batchId or ids');
    }
  });

  it('refuses more than 500 ids', async () => {
    const { provider } = makePool({ keyCount: 1 });
    const ids = Array.from({ length: 501 }, (_unused, index) => `c${index}`);
    const response = await restoreRoute.POST(post(provider.id, { ids }), ctx(provider.id));
    expect(response.status).toBe(400);
    expect(JSON.stringify(await readJson(response))).toContain('at most 500');
  });

  it('answers 404 for an unknown provider', async () => {
    const response = await restoreRoute.POST(post('nope', { batchId: 'b' }), ctx('nope'));
    expect(response.status).toBe(404);
  });

  it('answers 401 without a session and 403 for a member', async () => {
    const { provider } = makePool({ keyCount: 1 });
    const anonymous = await restoreRoute.POST(
      jsonRequest(`${BASE}/api/admin/providers/${provider.id}/credentials/restore`, {
        method: 'POST',
        body: { batchId: 'b' },
      }),
      ctx(provider.id),
    );
    expect(anonymous.status).toBe(401);

    const member = await restoreRoute.POST(
      post(provider.id, { batchId: 'b' }, memberHeaders()),
      ctx(provider.id),
    );
    expect(member.status).toBe(403);
  });
});

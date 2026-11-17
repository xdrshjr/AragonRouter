import fs from 'node:fs';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { DELETE as deleteUserRoute } from '@/app/api/admin/users/[id]/route';
import { POST as postMessages } from '@/app/api/v1/messages/route';
import { POST as searchImages } from '@/app/api/v1/media/search/images/route';
import { execute, queryAll, queryOne } from '@/lib/db';
import { absolutePathFor } from '@/lib/media/assets/paths';
import { getJob } from '@/lib/media/jobs/repository';
import { deleteUser, getUserById } from '@/lib/users';
import { routeContext } from '../../test-helpers';
import { seedJob, seedProvider } from '../caller-fixtures';
import {
  apiRequest,
  beginMediaApiTest,
  issueKey,
  makeAdministrator,
  makeMember,
  provisionCapability,
  readError,
  storeTestAsset,
  type MediaApiWorld,
} from './fixtures';

/**
 * AC-39 (RT-1): deleting an account must kill the `ar-` keys it owned.
 *
 * Every case here goes through the real route handlers and the real database; the only
 * stubbed edge is the upstream, and no case may reach it.
 */

const SEARCH_IMAGES = '/api/v1/media/search/images';
const MESSAGES = '/api/v1/messages';
const MESSAGE_BODY = { model: 'claude-x', max_tokens: 8, messages: [{ role: 'user', content: 'hi' }] };

interface KeyRow {
  revoked_at: number | null;
}

function readKeyRow(keyId: string): KeyRow | null {
  return queryOne<KeyRow>('SELECT revoked_at FROM api_keys WHERE id = ?', [keyId]) ?? null;
}

async function callSearch(headers: Record<string, string>): Promise<Response> {
  return searchImages(apiRequest('POST', SEARCH_IMAGES, { headers, body: { query: 'cat' } }));
}

async function callMessages(headers: Record<string, string>): Promise<Response> {
  return postMessages(apiRequest('POST', MESSAGES, { headers, body: MESSAGE_BODY }));
}

describe('an account that is deleted loses its api keys (AC-39)', () => {
  let world: MediaApiWorld;
  beforeEach(() => {
    world = beginMediaApiTest();
    provisionCapability('image_search');
  });
  afterEach(() => world.dispose());

  it('answers_a_deleted_accounts_key_with_the_same_401_as_an_unknown_key', async () => {
    const admin = makeAdministrator();
    const member = makeMember('doomed');
    const key = issueKey(member.user);
    expect((await callSearch(key.headers)).status).toBe(200);

    deleteUser(member.user.id, Date.now(), { actorId: admin.user.id });

    const unknownMedia = await callSearch({ 'x-api-key': 'ar-00000000000000000000000000000000' });
    const media = await callSearch(key.headers);
    expect(media.status).toBe(401);
    expect(await readError(media)).toEqual(await readError(unknownMedia));

    const unknownRelay = await callMessages({ 'x-api-key': 'ar-00000000000000000000000000000000' });
    const relay = await callMessages(key.headers);
    expect(relay.status).toBe(401);
    expect(await relay.json()).toEqual(await unknownRelay.json());
  });

  it('keeps_the_key_row_revoked_so_logs_can_still_name_it', () => {
    const admin = makeAdministrator();
    const member = makeMember('doomed');
    const key = issueKey(member.user);
    execute(
      `INSERT INTO request_logs (id, created_at, api_key_id, protocol, path, status, latency_ms)
       VALUES ('log-1', ?, ?, 'media', '/api/v1/media/search/images', 200, 5)`,
      [Date.now(), key.id],
    );

    deleteUser(member.user.id, Date.now(), { actorId: admin.user.id });

    const row = readKeyRow(key.id);
    expect(row).not.toBeNull();
    expect(row?.revoked_at).not.toBeNull();
    const joined = queryAll<{ name: string }>(
      'SELECT k.name AS name FROM request_logs l JOIN api_keys k ON k.id = l.api_key_id',
    );
    expect(joined).toEqual([{ name: expect.stringContaining('key') }]);
  });

  it('refuses_a_key_whose_owner_row_vanished_without_the_key_being_revoked', async () => {
    const member = makeMember('ghost');
    const key = issueKey(member.user);
    execute('DELETE FROM user_sessions WHERE user_id = ?', [member.user.id]);
    execute('DELETE FROM users WHERE id = ?', [member.user.id]);
    expect(readKeyRow(key.id)?.revoked_at).toBeNull();

    expect((await callSearch(key.headers)).status).toBe(401);
    expect((await callMessages(key.headers)).status).toBe(401);
    expect(world.stub.calls).toEqual([]);
  });

  it('still_serves_a_system_level_key_that_has_no_owner', async () => {
    const key = issueKey(null);
    expect((await callSearch(key.headers)).status).toBe(200);
  });

  it('does_not_revoke_keys_when_the_deletion_itself_is_refused', () => {
    const admin = makeAdministrator();
    const adminKey = issueKey(admin.user);

    expect(() => deleteUser(admin.user.id, Date.now(), { actorId: admin.user.id })).toThrow();
    expect(() => deleteUser(admin.user.id, Date.now(), { actorId: 'someone-else' })).toThrow();

    expect(readKeyRow(adminKey.id)?.revoked_at).toBeNull();
    expect(getUserById(admin.user.id)).not.toBeNull();
  });

  it('leaves_key_session_and_user_untouched_when_the_user_row_cannot_be_deleted', () => {
    const admin = makeAdministrator();
    const member = makeMember('protected');
    const key = issueKey(member.user);
    // A real trigger on the real table: the third statement of the deletion fails.
    execute(
      `CREATE TRIGGER block_user_delete BEFORE DELETE ON users
       BEGIN SELECT RAISE(ABORT, 'delete blocked for the test'); END`,
    );

    expect(() => deleteUser(member.user.id, Date.now(), { actorId: admin.user.id })).toThrow(
      /delete blocked/,
    );

    expect(readKeyRow(key.id)?.revoked_at).toBeNull();
    expect(getUserById(member.user.id)).not.toBeNull();
    const sessions = queryAll('SELECT id FROM user_sessions WHERE user_id = ?', [member.user.id]);
    expect(sessions.length).toBeGreaterThan(0);
    execute('DROP TRIGGER block_user_delete');
  });
});

describe('the administrator delete route reclaims the media of the account (AC-40)', () => {
  let world: MediaApiWorld;
  beforeEach(() => {
    world = beginMediaApiTest();
  });
  afterEach(() => world.dispose());

  function deleteRequest(userId: string, headers: Record<string, string>): Promise<Response> {
    return deleteUserRoute(
      apiRequest('DELETE', `/api/admin/users/${userId}`, { headers }),
      routeContext({ id: userId }),
    );
  }

  it('removes_the_files_jobs_and_quota_rows_of_the_deleted_member', async () => {
    const admin = makeAdministrator();
    const member = makeMember('leaver');
    const asset = await storeTestAsset({ owner: { userId: member.user.id, apiKeyId: null } });
    const provider = seedProvider('ai_video');
    const jobId = seedJob(provider, { userId: member.user.id, status: 'running' });
    execute(
      `INSERT INTO capability_quotas (scope_type, scope_id, capability_id, daily_limit, updated_at)
       VALUES ('user', ?, 'ai_image', 3, ?)`,
      [member.user.id, Date.now()],
    );
    const file = absolutePathFor(asset.storage_path);
    expect(fs.existsSync(file)).toBe(true);

    const response = await deleteRequest(member.user.id, admin.cookie);

    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ data: { ok: true } });
    expect(fs.existsSync(file)).toBe(false);
    expect(getJob(jobId)).toBeUndefined();
    expect(queryAll('SELECT 1 FROM capability_quotas WHERE scope_id = ?', [member.user.id])).toEqual([]);
  });

  it('still_answers_200_when_the_media_reclaim_fails', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    const admin = makeAdministrator();
    const member = makeMember('leaver');
    await storeTestAsset({ owner: { userId: member.user.id, apiKeyId: null } });
    execute(
      `CREATE TRIGGER block_asset_update BEFORE UPDATE ON media_assets
       BEGIN SELECT RAISE(ABORT, 'reclaim blocked'); END`,
    );

    const response = await deleteRequest(member.user.id, admin.cookie);

    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ data: { ok: true } });
    expect(getUserById(member.user.id)).toBeNull();
    expect(warn).toHaveBeenCalled();
    execute('DROP TRIGGER block_asset_update');
  });

  it('keeps_the_documented_errors_for_an_unknown_id_and_for_self_deletion', async () => {
    const admin = makeAdministrator();
    expect((await deleteRequest('no-such-user', admin.cookie)).status).toBe(404);
    expect((await deleteRequest(admin.user.id, admin.cookie)).status).toBe(400);
  });
});

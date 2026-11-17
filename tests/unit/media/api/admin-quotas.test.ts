import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import * as quotasRoute from '@/app/api/admin/capability-quotas/route';
import { createApiKey, createApiKeyForActor } from '@/lib/apikeys';
import { newId } from '@/lib/crypto';
import { closeDb, execute, queryAll, queryOne } from '@/lib/db';
import { dayStartOf } from '@/lib/media/quota';
import type { QuotaOverrideDto } from '@/lib/media/view-types';
import { createMemberUser } from '../../test-helpers';
import {
  adminUserId,
  apiRequest,
  beginAdminApiTest,
  readData,
  readError,
  type AdminApiWorld,
} from './admin-fixtures';

/**
 * Spec 7.3 / 5.4 (RV-7): per-account and per-key quota overrides. The list shows overrides
 * only, and clearing one restores inheritance without forgetting what was used today.
 */

let world: AdminApiWorld;

beforeEach(() => {
  world = beginAdminApiTest();
});

afterEach(() => {
  world.dispose();
  closeDb();
});

const ROOT = '/api/admin/capability-quotas';

function put(body: unknown): Promise<Response> {
  return quotasRoute.PUT(apiRequest('PUT', ROOT, { body }));
}

function list(query = ''): Promise<Response> {
  return quotasRoute.GET(apiRequest('GET', `${ROOT}${query}`));
}

function remove(query: string): Promise<Response> {
  return quotasRoute.DELETE(apiRequest('DELETE', `${ROOT}${query}`));
}

/** A day counter the way the gateway leaves one: used today, no override. */
function insertCounter(scopeType: string, scopeId: string, used: number, limit: number | null) {
  execute(
    `INSERT INTO capability_quotas
       (scope_type, scope_id, capability_id, daily_limit, used_today, window_started_at, updated_at)
     VALUES (?, ?, 'ai_image', ?, ?, ?, ?)`,
    [scopeType, scopeId, limit, used, dayStartOf(Date.now()), Date.now()],
  );
}

describe('PUT /api/admin/capability-quotas', () => {
  it('sets_an_account_override_and_labels_it_with_the_username', async () => {
    const member = createMemberUser('quota-member');

    const response = await put({
      scopeType: 'user',
      scopeId: member.id,
      capabilityId: 'ai_image',
      dailyLimit: 3,
    });

    expect(response.status).toBe(200);
    expect(await readData<QuotaOverrideDto>(response)).toEqual({
      scopeType: 'user',
      scopeId: member.id,
      scopeLabel: 'quota-member',
      capabilityId: 'ai_image',
      dailyLimit: 3,
      usedToday: 0,
    });
    const events = queryAll<{ detail: string; actor: string }>(
      "SELECT detail, actor FROM capability_events WHERE kind = 'quota_changed'",
    );
    expect(events).toEqual([
      { detail: 'override user:quota-member inherited -> 3', actor: `user:${adminUserId()}` },
    ]);
  });

  it('sets_a_key_override_labelled_with_the_key_name_and_zero_means_unlimited', async () => {
    const key = createApiKey('ci pipeline', newId()).public;

    const response = await put({
      scopeType: 'key',
      scopeId: key.id,
      capabilityId: 'tts',
      dailyLimit: 0,
    });

    expect(await readData<QuotaOverrideDto>(response)).toMatchObject({
      scopeType: 'key',
      scopeLabel: 'ci pipeline',
      dailyLimit: 0,
    });
  });

  it('refuses_a_key_override_for_a_key_that_belongs_to_an_account', async () => {
    const member = createMemberUser('quota-owner');
    const owned = createApiKeyForActor('studio key', { userId: member.id, role: 'member' }, newId());

    const response = await put({
      scopeType: 'key',
      scopeId: owned.public.id,
      capabilityId: 'ai_image',
      dailyLimit: 1,
    });

    // Its calls are charged to the account, so a row on the key would never be consulted.
    expect(response.status).toBe(400);
    expect(await readError(response)).toMatchObject({ code: 'invalid_request' });
    expect(queryAll('SELECT 1 FROM capability_quotas')).toEqual([]);
  });

  it('keeps_what_was_already_used_today_when_the_limit_changes', async () => {
    const member = createMemberUser('quota-member');
    insertCounter('user', member.id, 4, 10);

    const response = await put({
      scopeType: 'user',
      scopeId: member.id,
      capabilityId: 'ai_image',
      dailyLimit: 6,
    });

    expect(await readData<QuotaOverrideDto>(response)).toMatchObject({
      dailyLimit: 6,
      usedToday: 4,
    });
  });

  it('answers_404_for_an_account_or_key_that_does_not_exist', async () => {
    const ghost = { scopeId: 'ghost', capabilityId: 'ai_image', dailyLimit: 1 };
    const user = await put({ ...ghost, scopeType: 'user' });
    const key = await put({ ...ghost, scopeType: 'key' });

    expect([user.status, key.status]).toEqual([404, 404]);
    expect((await readError(user)).code).toBe('not_found');
  });

  it('answers_400_for_a_malformed_address_or_limit_and_writes_nothing', async () => {
    const member = createMemberUser('quota-member');
    const good = { scopeType: 'user', scopeId: member.id, capabilityId: 'ai_image', dailyLimit: 2 };

    const statuses = await Promise.all([
      put({ ...good, scopeType: 'team' }),
      put({ ...good, capabilityId: 'ai_music' }),
      put({ ...good, scopeId: '' }),
      put({ ...good, dailyLimit: '2' }),
      put({ ...good, dailyLimit: -1 }),
      put({ ...good, dailyLimit: 100_001 }),
      put({ ...good, dailyLimit: 1.5 }),
    ]);

    expect(statuses.map((response) => response.status)).toEqual(Array(7).fill(400));
    expect(queryAll('SELECT * FROM capability_quotas')).toEqual([]);
  });
});

describe('GET /api/admin/capability-quotas', () => {
  it('lists_overrides_only_not_the_plain_day_counters_of_everybody_else', async () => {
    const member = createMemberUser('quota-member');
    const other = createMemberUser('quota-other');
    insertCounter('user', member.id, 4, 10);
    insertCounter('user', other.id, 9, null);

    const rows = await readData<QuotaOverrideDto[]>(await list());

    expect(rows.map((row) => row.scopeId)).toEqual([member.id]);
    expect(rows[0]).toMatchObject({ dailyLimit: 10, usedToday: 4, scopeLabel: 'quota-member' });
  });

  it('filters_by_scope_type_and_lists_both_kinds_without_one', async () => {
    const member = createMemberUser('quota-member');
    const key = createApiKey('ci pipeline', newId()).public;
    insertCounter('user', member.id, 0, 5);
    insertCounter('key', key.id, 0, 7);

    const users = await readData<QuotaOverrideDto[]>(await list('?scopeType=user'));
    const keys = await readData<QuotaOverrideDto[]>(await list('?scopeType=key'));
    const both = await readData<QuotaOverrideDto[]>(await list());

    expect(users.map((row) => row.scopeType)).toEqual(['user']);
    expect(keys.map((row) => row.scopeLabel)).toEqual(['ci pipeline']);
    expect(both).toHaveLength(2);
  });

  it('falls_back_to_the_id_when_the_account_has_been_removed', async () => {
    insertCounter('user', 'deleted-user-id', 0, 5);

    const rows = await readData<QuotaOverrideDto[]>(await list());

    expect(rows[0]?.scopeLabel).toBe('deleted-user-id');
  });

  it('answers_400_for_an_unknown_scope_type', async () => {
    expect((await list('?scopeType=team')).status).toBe(400);
  });
});

describe('DELETE /api/admin/capability-quotas', () => {
  it('restores_inheritance_with_204_and_keeps_the_days_usage', async () => {
    const member = createMemberUser('quota-member');
    insertCounter('user', member.id, 4, 10);

    const response = await remove(`?scopeType=user&scopeId=${member.id}&capabilityId=ai_image`);

    expect(response.status).toBe(204);
    expect(await response.text()).toBe('');
    expect(await readData<QuotaOverrideDto[]>(await list())).toEqual([]);
    const row = queryOne<{ daily_limit: number | null; used_today: number }>(
      'SELECT daily_limit, used_today FROM capability_quotas WHERE scope_id = ?',
      [member.id],
    );
    expect(row).toEqual({ daily_limit: null, used_today: 4 });
  });

  it('is_idempotent_for_an_override_that_is_not_there', async () => {
    const response = await remove('?scopeType=user&scopeId=nobody&capabilityId=ai_image');

    expect(response.status).toBe(204);
  });

  it('answers_400_when_a_parameter_is_missing_or_unknown', async () => {
    const statuses = await Promise.all([
      remove('?scopeType=user&scopeId=x'),
      remove('?scopeId=x&capabilityId=ai_image'),
      remove('?scopeType=user&capabilityId=ai_image'),
      remove('?scopeType=user&scopeId=x&capabilityId=ai_music'),
    ]);

    expect(statuses.map((response) => response.status)).toEqual([400, 400, 400, 400]);
  });
});

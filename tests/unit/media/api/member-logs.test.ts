import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import * as memberLogsRoute from '@/app/api/me/logs/route';
import { createApiKeyForActor } from '@/lib/apikeys';
import { newId } from '@/lib/crypto';
import { closeDb } from '@/lib/db';
import { insertRequestLog } from '@/lib/logs';
import { logMediaRequest } from '@/lib/media/logging';
import type { RequestLogPublic } from '@/lib/types';
import { createMemberUser, readJson } from '../../test-helpers';
import {
  apiRequest,
  beginAdminApiTest,
  readError,
  type AdminApiWorld,
  type Role,
} from './admin-fixtures';

/**
 * AC-14 (member half): `/api/me/logs` shows the rows of the caller's own keys *or* rows logged
 * for the caller's account - a media call made from the console with the session cookie has no
 * API key, only a `user_id` - and never anybody else's. The `capability` filter narrows it.
 */

let world: AdminApiWorld;

beforeEach(() => {
  world = beginAdminApiTest();
});

afterEach(() => {
  world.dispose();
  closeDb();
});

function ownedKeyOf(userId: string, name: string): string {
  return createApiKeyForActor(name, { userId, role: 'member' }, newId()).public.id;
}

function relayRow(apiKeyId: string | null, model: string): void {
  insertRequestLog({
    protocol: 'anthropic',
    path: '/v1/messages',
    model,
    status: 200,
    latencyMs: 10,
    inputTokens: 1,
    outputTokens: 2,
    apiKeyId,
  });
}

interface MediaRowOptions {
  userId: string | null;
  apiKeyId?: string | null;
  capability?: string;
  path?: string;
}

function mediaRow(options: MediaRowOptions): void {
  logMediaRequest({
    path: options.path ?? '/api/v1/media/images/generations',
    capability: options.capability ?? 'ai_image',
    caller: { userId: options.userId, apiKeyId: options.apiKeyId ?? null },
    status: 200,
    latencyMs: 90,
    model: 'doubao-seedream-test',
  });
}

async function listAs(role: Role, query = ''): Promise<Response> {
  return memberLogsRoute.GET(apiRequest('GET', `/api/me/logs${query}`, { role }));
}

async function pathsOf(response: Response): Promise<string[]> {
  return (await readJson<{ data: RequestLogPublic[] }>(response)).data.map(
    (row) => `${row.protocol}:${row.model ?? row.path}`,
  );
}

describe('GET /api/me/logs with media rows', () => {
  it('includes_the_members_own_cookie_made_media_rows_and_no_one_elses', async () => {
    const me = createMemberUser('member-1');
    const other = createMemberUser('member-2');
    mediaRow({ userId: me.id, path: '/api/v1/media/audio/speech', capability: 'tts' });
    mediaRow({ userId: other.id });
    mediaRow({ userId: null, apiKeyId: 'system-key' });

    const response = await listAs('member');

    expect(response.status).toBe(200);
    const rows = (await readJson<{ data: RequestLogPublic[] }>(response)).data;
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ protocol: 'media', capability: 'tts', userId: me.id });
  });

  it('shows_key_rows_and_cookie_rows_together_and_hides_other_accounts_rows', async () => {
    const me = createMemberUser('member-1');
    const other = createMemberUser('member-2');
    const myKey = ownedKeyOf(me.id, 'my key');
    const otherKey = ownedKeyOf(other.id, 'their key');
    relayRow(myKey, 'claude-mine');
    relayRow(otherKey, 'claude-theirs');
    mediaRow({ userId: me.id, apiKeyId: myKey });
    mediaRow({ userId: me.id });
    mediaRow({ userId: other.id, apiKeyId: otherKey });

    const mine = await pathsOf(await listAs('member'));

    expect(mine.sort()).toEqual([
      'anthropic:claude-mine',
      'media:doubao-seedream-test',
      'media:doubao-seedream-test',
    ]);
  });

  it('hides_the_upstream_instance_name_on_media_rows_but_not_on_relay_rows', async () => {
    const me = createMemberUser('member-1');
    const myKey = ownedKeyOf(me.id, 'my key');
    insertRequestLog({
      protocol: 'anthropic',
      path: '/v1/messages',
      model: 'claude-mine',
      upstream: 'relay-upstream',
      status: 200,
      latencyMs: 5,
      apiKeyId: myKey,
    });
    logMediaRequest({
      path: '/api/v1/media/images/generations',
      capability: 'ai_image',
      caller: { userId: me.id, apiKeyId: null },
      status: 200,
      latencyMs: 90,
      model: 'doubao-seedream-test',
      upstream: 'Operator Seedream Account 7',
    });

    const rows = (await readJson<{ data: RequestLogPublic[] }>(await listAs('member'))).data;

    const media = rows.find((row) => row.protocol === 'media');
    const relay = rows.find((row) => row.protocol === 'anthropic');
    expect(media?.upstream).toBeNull();
    expect(media?.model).toBe('doubao-seedream-test');
    expect(JSON.stringify(rows)).not.toContain('Operator Seedream');
    expect(relay?.upstream).toBe('relay-upstream');
  });

  it.each(['quota_exhausted', 'invalid_credentials', 'not_entitled', 'upstream_misconfigured'])(
    'words_the_operator_side_failure_%s_neutrally_in_a_members_own_row',
    async (token) => {
      const me = createMemberUser('member-1');
      logMediaRequest({
        path: '/api/v1/media/images/generations',
        capability: 'ai_image',
        caller: { userId: me.id, apiKeyId: null },
        status: 503,
        error: token,
        latencyMs: 90,
      });

      const rows = (await readJson<{ data: RequestLogPublic[] }>(await listAs('member'))).data;

      expect(rows[0]?.error).toBe('capability_unavailable');
      expect(JSON.stringify(rows)).not.toContain(token);
    },
  );

  it('keeps_a_failure_a_member_can_act_on_readable_in_their_own_row', async () => {
    const me = createMemberUser('member-1');
    logMediaRequest({
      path: '/api/v1/media/images/generations',
      capability: 'ai_image',
      caller: { userId: me.id, apiKeyId: null },
      status: 429,
      error: 'rate_limited',
      latencyMs: 90,
    });

    const rows = (await readJson<{ data: RequestLogPublic[] }>(await listAs('member'))).data;

    expect(rows[0]?.error).toBe('rate_limited');
  });

  it('shows_a_member_without_any_key_their_cookie_made_media_rows', async () => {
    const me = createMemberUser('member-1');
    mediaRow({ userId: me.id });

    const rows = await pathsOf(await listAs('member'));

    expect(rows).toEqual(['media:doubao-seedream-test']);
  });

  it('shows_nothing_to_a_member_who_has_neither_keys_nor_media_rows_of_their_own', async () => {
    const other = createMemberUser('member-2');
    createMemberUser('member-1');
    relayRow(ownedKeyOf(other.id, 'their key'), 'claude-theirs');
    mediaRow({ userId: other.id });

    const rows = await pathsOf(await listAs('member'));

    expect(rows).toEqual([]);
  });

  it('keeps_an_administrators_own_view_scoped_to_their_own_rows', async () => {
    const member = createMemberUser('member-1');
    mediaRow({ userId: member.id });

    const rows = await pathsOf(await listAs('admin'));

    expect(rows).toEqual([]);
  });

  it('refuses_a_guest_with_401', async () => {
    const response = await listAs('guest');

    expect(response.status).toBe(401);
  });
});

describe('GET /api/me/logs?capability=', () => {
  it('narrows_the_page_to_one_capability_of_the_callers_own_rows', async () => {
    const me = createMemberUser('member-1');
    const other = createMemberUser('member-2');
    relayRow(ownedKeyOf(me.id, 'my key'), 'claude-mine');
    mediaRow({ userId: me.id, capability: 'ai_image' });
    mediaRow({ userId: me.id, capability: 'tts', path: '/api/v1/media/audio/speech' });
    mediaRow({ userId: other.id, capability: 'tts' });

    const speech = (
      await readJson<{ data: RequestLogPublic[] }>(await listAs('member', '?capability=tts'))
    ).data;
    const nothing = (
      await readJson<{ data: RequestLogPublic[] }>(
        await listAs('member', '?capability=video_search'),
      )
    ).data;

    expect(speech.map((row) => [row.capability, row.userId])).toEqual([['tts', me.id]]);
    expect(nothing).toEqual([]);
  });

  it('ignores_an_empty_value_and_rejects_an_unknown_capability_with_400', async () => {
    const me = createMemberUser('member-1');
    mediaRow({ userId: me.id });

    const all = await pathsOf(await listAs('member', '?capability='));
    const unknown = await listAs('member', '?capability=ai_music');

    expect(all).toHaveLength(1);
    expect(unknown.status).toBe(400);
    expect((await readError(unknown)).message).toContain('capability');
  });

  it('combines_with_the_cursor_without_skipping_or_repeating_a_row', async () => {
    const me = createMemberUser('member-1');
    for (let index = 0; index < 3; index += 1) mediaRow({ userId: me.id });

    const first = await readJson<{ data: RequestLogPublic[]; nextCursor: string | null }>(
      await listAs('member', '?capability=ai_image&limit=2'),
    );
    const second = await readJson<{ data: RequestLogPublic[]; nextCursor: string | null }>(
      await listAs('member', `?capability=ai_image&limit=2&cursor=${first.nextCursor}`),
    );

    const ids = [...first.data, ...second.data].map((row) => row.id);
    expect(new Set(ids).size).toBe(3);
    expect(second.nextCursor).toBeNull();
  });
});

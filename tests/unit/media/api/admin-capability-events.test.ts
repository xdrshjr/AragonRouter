import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import * as capabilityRoute from '@/app/api/admin/capabilities/[id]/route';
import * as eventsRoute from '@/app/api/admin/capabilities/[id]/events/route';
import * as grantsRoute from '@/app/api/admin/capabilities/[id]/grants/route';
import * as providerRoute from '@/app/api/admin/capability-providers/[id]/route';
import * as quotasRoute from '@/app/api/admin/capability-quotas/route';
import { closeDb } from '@/lib/db';
import { appendCapabilityEvent } from '@/lib/media/credentials/events';
import { getUserById } from '@/lib/users';
import type { EventDto } from '@/lib/media/view-types';
import {
  adminUserId,
  apiRequest,
  beginAdminApiTest,
  memberUserId,
  paramsOf,
  readError,
  seedImageUpstream,
  type AdminApiWorld,
} from './admin-fixtures';

/**
 * RW-4 / AC-34: `GET /api/admin/capabilities/{id}/events` answers the audit questions the
 * per-upstream feed cannot: who switched a capability off, who changed a quota, and what an
 * upstream did before it was deleted.
 */

let world: AdminApiWorld;

beforeEach(() => {
  world = beginAdminApiTest();
});

afterEach(() => {
  world.dispose();
  closeDb();
});

interface Page {
  data: EventDto[];
  nextCursor?: string | null;
}

function events(capability: string, query = '', role: 'admin' | 'member' | 'guest' = 'admin') {
  return eventsRoute.GET(
    apiRequest('GET', `/api/admin/capabilities/${capability}/events${query}`, { role }),
    paramsOf({ id: capability }),
  );
}

async function readPage(response: Response): Promise<Page> {
  expect(response.status).toBe(200);
  return (await response.json()) as Page;
}

function adminName(): string {
  return getUserById(adminUserId())?.username ?? '';
}

async function changeCapabilityLevelSettings(): Promise<void> {
  const patch = (body: unknown) =>
    capabilityRoute.PATCH(
      apiRequest('PATCH', '/api/admin/capabilities/tts', { body }),
      paramsOf({ id: 'tts' }),
    );
  await patch({ enabled: false });
  await patch({ defaultDailyLimit: 9 });
  await grantsRoute.PUT(
    apiRequest('PUT', '/api/admin/capabilities/tts/grants', { body: { basic: false } }),
    paramsOf({ id: 'tts' }),
  );
  await quotasRoute.PUT(
    apiRequest('PUT', '/api/admin/capability-quotas', {
      body: { scopeType: 'user', scopeId: memberUserId(), capabilityId: 'tts', dailyLimit: 4 },
    }),
  );
}

describe('GET /api/admin/capabilities/{id}/events', () => {
  it('lists_the_capability_level_changes_with_the_administrators_name', async () => {
    await changeCapabilityLevelSettings();

    const page = await readPage(await events('tts'));

    const kinds = page.data.map((event) => event.kind);
    expect(kinds).toEqual(
      expect.arrayContaining(['capability_toggled', 'grant_changed', 'quota_changed']),
    );
    for (const event of page.data) {
      expect(event).toMatchObject({
        capabilityId: 'tts',
        providerId: '',
        actor: `user:${adminUserId()}`,
        actorLabel: adminName(),
      });
    }
  });

  it('keeps_the_history_of_a_deleted_upstream_readable', async () => {
    const { provider } = seedImageUpstream(1, { name: 'Doomed' });
    const removed = await providerRoute.DELETE(
      apiRequest('DELETE', `/api/admin/capability-providers/${provider.id}`),
      paramsOf({ id: provider.id }),
    );
    expect(removed.status).toBe(204);

    const page = await readPage(await events('ai_image'));

    const ofUpstream = page.data.filter((event) => event.providerId === provider.id);
    expect(ofUpstream.map((event) => event.kind)).toEqual(
      expect.arrayContaining(['provider_created', 'credential_added', 'provider_removed']),
    );
  });

  it('shows_only_the_capability_level_events_for_an_empty_provider_id', async () => {
    const { provider } = seedImageUpstream();
    await capabilityRoute.PATCH(
      apiRequest('PATCH', '/api/admin/capabilities/ai_image', { body: { enabled: false } }),
      paramsOf({ id: 'ai_image' }),
    );

    const everything = await readPage(await events('ai_image'));
    const capabilityLevel = await readPage(await events('ai_image', '?providerId='));
    const ofUpstream = await readPage(await events('ai_image', `?providerId=${provider.id}`));

    expect(everything.data.length).toBeGreaterThan(capabilityLevel.data.length);
    expect(capabilityLevel.data.map((event) => event.kind)).toEqual(['capability_toggled']);
    expect(ofUpstream.data.length).toBeGreaterThan(0);
    expect(ofUpstream.data.every((event) => event.providerId === provider.id)).toBe(true);
  });

  it('never_mixes_in_the_events_of_another_capability', async () => {
    seedImageUpstream();
    await changeCapabilityLevelSettings();

    const speech = await readPage(await events('tts'));
    const image = await readPage(await events('ai_image'));

    expect(speech.data.every((event) => event.capabilityId === 'tts')).toBe(true);
    expect(image.data.every((event) => event.capabilityId === 'ai_image')).toBe(true);
    expect(image.data.some((event) => event.kind === 'capability_toggled')).toBe(false);
  });

  it('filters_by_kind_and_refuses_an_unknown_kind_with_400', async () => {
    await changeCapabilityLevelSettings();

    const toggles = await readPage(await events('tts', '?kind=capability_toggled'));
    const refused = await events('tts', '?kind=nonsense');

    expect(toggles.data.length).toBeGreaterThan(0);
    expect(toggles.data.every((event) => event.kind === 'capability_toggled')).toBe(true);
    expect(refused.status).toBe(400);
    expect((await readError(refused)).message).toContain('kind');
  });

  it('pages_past_one_hundred_events_without_a_gap_or_a_repeat', async () => {
    for (let index = 0; index < 130; index += 1) {
      appendCapabilityEvent({
        capabilityId: 'tts',
        kind: 'capability_toggled',
        actor: 'system:scheduler',
        detail: `event ${index}`,
        now: 1_700_000_000_000 + index,
      });
    }

    const seen: string[] = [];
    let cursor: string | null | undefined = null;
    let pages = 0;
    do {
      const query: string = cursor ? `?limit=50&cursor=${encodeURIComponent(cursor)}` : '?limit=50';
      const page: Page = await readPage(await events('tts', query));
      seen.push(...page.data.map((event) => event.detail ?? ''));
      cursor = page.nextCursor;
      pages += 1;
    } while (cursor);

    expect(pages).toBe(3);
    expect(seen).toHaveLength(130);
    expect(new Set(seen).size).toBe(130);
    expect(seen[0]).toBe('event 129');
    expect(seen[129]).toBe('event 0');
  });

  it('refuses_a_malformed_limit_or_cursor_instead_of_restarting_from_page_one', async () => {
    const tooMany = await events('tts', '?limit=201');
    const notANumber = await events('tts', '?limit=abc');
    const forged = await events('tts', '?cursor=not-a-cursor');

    expect([tooMany.status, notANumber.status, forged.status]).toEqual([400, 400, 400]);
  });

  it('has_no_label_for_a_subsystem_or_for_an_account_that_was_removed', async () => {
    appendCapabilityEvent({ capabilityId: 'tts', kind: 'health_changed', actor: 'system:probe' });
    appendCapabilityEvent({
      capabilityId: 'tts',
      kind: 'capability_toggled',
      actor: 'user:an-account-that-is-gone',
    });

    const page = await readPage(await events('tts'));

    expect(page.data.map((event) => [event.actor, event.actorLabel])).toEqual(
      expect.arrayContaining([
        ['system:probe', null],
        ['user:an-account-that-is-gone', null],
      ]),
    );
  });

  it('answers_404_for_an_unknown_capability_and_refuses_guests_and_members', async () => {
    const unknown = await events('teleport');
    const guest = await events('tts', '', 'guest');
    const member = await events('tts', '', 'member');

    expect(unknown.status).toBe(404);
    expect((await readError(unknown)).code).toBe('not_found');
    expect([guest.status, member.status]).toEqual([401, 403]);
  });
});

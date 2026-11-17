import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { GET as readCapabilities } from '@/app/api/v1/capabilities/route';
import { POST as searchImages } from '@/app/api/v1/media/search/images/route';
import { POST as searchSounds } from '@/app/api/v1/media/search/sounds/route';
import { POST as searchVideos } from '@/app/api/v1/media/search/videos/route';
import { execute, queryOne } from '@/lib/db';
import { setCapabilityEnabled, setCapabilityGrant } from '@/lib/media/catalog';
import { CAPABILITY_IDS, type CapabilityId } from '@/lib/media/types';
import type { CapabilityClientDto } from '@/lib/media/view-types';
import {
  STUB_HOSTS,
  apiRequest,
  beginMediaApiTest,
  issueKey,
  makeAdministrator,
  makeMember,
  provisionCapability,
  quotaUsed,
  readData,
  readError,
  resolveCaller,
  type Account,
  type MediaApiWorld,
} from './fixtures';

interface SearchPage {
  items: Array<{ id: string | number }>;
  total: number;
  hasMore: boolean;
  nextCursor: string | null;
  attribution: { source: string; text: string; url: string };
}

interface SearchCase {
  kind: string;
  capabilityId: CapabilityId;
  host: string;
  upstreamPath: string;
  call: (headers: Record<string, string>, body: Record<string, unknown>) => Promise<Response>;
}

function searcher(
  handler: (request: Request) => Promise<Response>,
  kind: string,
): SearchCase['call'] {
  return (headers, body) =>
    handler(apiRequest('POST', `/api/v1/media/search/${kind}`, { headers, body }));
}

const SEARCH_CASES: SearchCase[] = [
  {
    kind: 'images',
    capabilityId: 'image_search',
    host: STUB_HOSTS.unsplash,
    upstreamPath: '/search/photos',
    call: searcher(searchImages, 'images'),
  },
  {
    kind: 'videos',
    capabilityId: 'video_search',
    host: STUB_HOSTS.pexels,
    upstreamPath: '/videos/search',
    call: searcher(searchVideos, 'videos'),
  },
  {
    kind: 'sounds',
    capabilityId: 'audio_search',
    host: STUB_HOSTS.freesound,
    upstreamPath: '/search/text/',
    call: searcher(searchSounds, 'sounds'),
  },
];

function pageParamOf(world: MediaApiWorld, host: string): string[] {
  return world.stub
    .callsTo(host)
    .map((call) => new URLSearchParams(call.search).get('page') ?? '');
}

describe.each(SEARCH_CASES)('searching $kind (AC-15 route level)', (target) => {
  let world: MediaApiWorld;
  let alice: Account;
  beforeEach(() => {
    world = beginMediaApiTest();
    alice = makeMember('alice');
    provisionCapability(target.capabilityId);
  });
  afterEach(() => world.dispose());

  it('is_decided_by_the_path_and_answers_the_documented_page_shape', async () => {
    const response = await target.call(alice.cookie, { query: 'rain' });

    expect(response.status).toBe(200);
    const page = await readData<SearchPage>(response);
    expect(page.items.length).toBeGreaterThan(0);
    expect(page).toMatchObject({ hasMore: true });
    expect(typeof page.total).toBe('number');
    expect(typeof page.nextCursor).toBe('string');
    expect(Object.keys(page.attribution).sort()).toEqual(['source', 'text', 'url']);
    expect(world.stub.calls.map((call) => `${call.host}${call.pathname}`)).toEqual([
      `${target.host}${target.upstreamPath}`,
    ]);
    expect(quotaUsed(resolveCaller(alice.cookie), target.capabilityId)).toBe(1);
  });

  it('walks_to_the_third_page_through_the_cursor_and_ends_there', async () => {
    const first = await readData<SearchPage>(await target.call(alice.cookie, { query: 'rain' }));
    const second = await readData<SearchPage>(
      await target.call(alice.cookie, { query: 'rain', cursor: first.nextCursor }),
    );
    const third = await readData<SearchPage>(
      await target.call(alice.cookie, { query: 'rain', cursor: second.nextCursor }),
    );

    expect(pageParamOf(world, target.host)).toEqual(['1', '2', '3']);
    expect(new Set([first.items[0]?.id, second.items[0]?.id, third.items[0]?.id]).size).toBe(3);
    expect(third.hasMore).toBe(false);
    expect(third.nextCursor).toBeNull();
    expect(quotaUsed(resolveCaller(alice.cookie), target.capabilityId)).toBe(3);
  });

  it('does_not_save_anything_into_the_asset_library', async () => {
    await target.call(alice.cookie, { query: 'rain' });

    const stored = queryOne<{ total: number }>('SELECT COUNT(*) AS total FROM media_assets');
    expect(Number(stored?.total)).toBe(0);
  });

  it('refuses_a_cursor_it_did_not_issue_before_calling_the_upstream', async () => {
    const response = await target.call(alice.cookie, { query: 'rain', cursor: 'not-a-cursor' });

    expect(response.status).toBe(400);
    expect((await readError(response)).code).toBe('invalid_cursor');
    expect(world.stub.calls).toEqual([]);
  });

  it('refuses_a_cursor_whose_upstream_has_been_switched_off', async () => {
    const first = await readData<SearchPage>(await target.call(alice.cookie, { query: 'rain' }));
    execute('UPDATE capability_providers SET enabled = 0 WHERE capability_id = ?', [
      target.capabilityId,
    ]);
    world.stub.calls.length = 0;

    const response = await target.call(alice.cookie, { query: 'rain', cursor: first.nextCursor });

    expect(response.status).toBe(400);
    expect((await readError(response)).code).toBe('invalid_cursor');
    expect(world.stub.calls).toEqual([]);
  });

  it('refuses_a_request_without_a_query', async () => {
    const response = await target.call(alice.cookie, { perPage: 5 });

    expect(response.status).toBe(400);
    expect((await readError(response)).code).toBe('invalid_request');
    expect(world.stub.calls).toEqual([]);
    expect(quotaUsed(resolveCaller(alice.cookie), target.capabilityId)).toBe(0);
  });
});

describe('the capability list (AC-12, AC-14 route level)', () => {
  let world: MediaApiWorld;
  let alice: Account;
  beforeEach(() => {
    world = beginMediaApiTest();
    alice = makeMember('alice', { tier: 'basic' });
  });
  afterEach(() => world.dispose());

  async function listFor(headers: Record<string, string>): Promise<CapabilityClientDto[]> {
    const response = await readCapabilities(apiRequest('GET', '/api/v1/capabilities', { headers }));
    expect(response.status).toBe(200);
    return readData<CapabilityClientDto[]>(response);
  }

  it('lists_the_six_capabilities_in_registry_order', async () => {
    const rows = await listFor(alice.cookie);

    expect(rows.map((row) => row.id)).toEqual([...CAPABILITY_IDS]);
    for (const row of rows) {
      expect(Object.keys(row).sort()).toEqual(
        ['available', 'enabled', 'id', 'kind', 'label', 'limits', 'quota', 'unavailableReason'],
      );
    }
  });

  it('never_mentions_an_upstream_a_credential_or_a_base_url', async () => {
    provisionCapability('ai_image');
    provisionCapability('tts');

    const response = await readCapabilities(
      apiRequest('GET', '/api/v1/capabilities', { headers: alice.cookie }),
    );

    const text = await response.text();
    expect(text).not.toMatch(/ark\.stub|tts\.stub|Stub ai_|sk-test-|credential|baseUrl|base_url/i);
  });

  it('reports_why_each_capability_is_unavailable_to_this_caller', async () => {
    provisionCapability('ai_image');
    provisionCapability('tts');
    provisionCapability('image_search');
    setCapabilityEnabled('tts', false, 'user:test');
    setCapabilityGrant('image_search', 'basic', false, 'user:test');

    const rows = await listFor(alice.cookie);
    const reasonOf = (id: CapabilityId): string | null | undefined =>
      rows.find((row) => row.id === id)?.unavailableReason;

    expect(reasonOf('ai_image')).toBeNull();
    expect(reasonOf('tts')).toBe('capability_disabled');
    expect(reasonOf('image_search')).toBe('tier_denied');
    expect(reasonOf('ai_video')).toBe('capability_not_configured');
    expect(rows.find((row) => row.id === 'ai_image')?.available).toBe(true);
  });

  it('shows_each_caller_their_own_quota', async () => {
    provisionCapability('image_search');
    const key = issueKey(alice.user);
    await searchImages(
      apiRequest('POST', '/api/v1/media/search/images', {
        headers: alice.cookie,
        body: { query: 'rain' },
      }),
    );

    const mine = (await listFor(key.headers)).find((row) => row.id === 'image_search');
    const bobs = (await listFor(makeMember('bob').cookie)).find((row) => row.id === 'image_search');
    const admins = (await listFor(makeAdministrator().cookie)).find(
      (row) => row.id === 'image_search',
    );

    expect(mine?.quota).toMatchObject({ unit: 'search', dailyLimit: 200, used: 1, remaining: 199 });
    expect(bobs?.quota).toMatchObject({ used: 0, remaining: 200 });
    expect(admins?.quota).toMatchObject({ dailyLimit: 0, remaining: null });
  });
});

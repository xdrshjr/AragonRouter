import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { execute } from '@/lib/db';
import { decodeCursor, encodeCursor } from '@/lib/media/adapters/cursor';
import { setCapabilityDefaultLimit, setCapabilityEnabled } from '@/lib/media/catalog';
import {
  searchCapability,
  type SearchKind,
  type SearchRequest,
  type SearchResult,
} from '@/lib/media/gateway/search';
import type { MediaCaller } from '@/lib/media/types';
import { addCredential } from '../pool-fixtures';
import { memberCaller } from '../caller-fixtures';
import {
  HOST,
  closeWorld,
  createProviderAt,
  createStub,
  jsonReply,
  openWorld,
  quotaUsed,
  readLogRows,
  textReply,
  unsplashProviderAt,
  type GatewayWorld,
  type RecordedCall,
  type StubUpstream,
} from './gateway-fixtures';

const IMAGES_PATH = '/api/v1/media/search/images';
const TOTAL_PAGES = 5;

async function failureOf(promise: Promise<unknown>): Promise<unknown> {
  try {
    await promise;
  } catch (error) {
    return error;
  }
  throw new Error('expected the call to fail');
}

function photo(id: string): Record<string, unknown> {
  return {
    id,
    description: `photo ${id}`,
    width: 4000,
    height: 3000,
    color: '#336699',
    urls: {
      thumb: `https://images.unsplash.com/${id}?w=200`,
      small: `https://images.unsplash.com/${id}?w=400`,
      regular: `https://images.unsplash.com/${id}?w=1080`,
      full: `https://images.unsplash.com/${id}`,
    },
    user: { name: 'Ann Author', username: 'ann' },
    links: {
      html: `https://unsplash.com/photos/${id}`,
      download_location: `https://api.unsplash.com/photos/${id}/download`,
    },
  };
}

const pageOf = (call: RecordedCall): number =>
  Number(new URL(call.url).searchParams.get('page'));

/** An Unsplash upstream with five pages of two photos each. */
function unsplashStub(extra?: (call: RecordedCall) => Response | null): StubUpstream {
  return createStub((call) => {
    const answer = extra?.(call);
    if (answer) return answer;
    const page = pageOf(call);
    return jsonReply({
      total: TOTAL_PAGES * 2,
      total_pages: TOTAL_PAGES,
      results: [photo(`p${page}a`), photo(`p${page}b`)],
    });
  });
}

describe('searchCapability', () => {
  let world: GatewayWorld;
  let caller: MediaCaller;
  let providerId: string;

  function search(
    stub: StubUpstream,
    body: Record<string, unknown> = { query: 'cats' },
    overrides: Partial<SearchRequest> & { kind?: SearchKind } = {},
  ): Promise<SearchResult> {
    return searchCapability({
      caller,
      kind: 'images',
      body,
      path: IMAGES_PATH,
      fetchImpl: stub.fetchImpl,
      ...overrides,
    });
  }

  beforeEach(() => {
    world = openWorld();
    caller = memberCaller();
    providerId = unsplashProviderAt(HOST.primary).id;
    addCredential(providerId, 'a');
  });

  afterEach(() => {
    closeWorld(world);
  });

  describe('the first page', () => {
    it('returns_items_a_cursor_bound_to_the_upstream_and_the_attribution', async () => {
      const stub = unsplashStub();

      const result = await search(stub, { query: 'cats', perPage: 2 });

      expect(result.items).toHaveLength(2);
      expect(result.items[0]).toMatchObject({
        id: 'p1a',
        thumbUrl: 'https://images.unsplash.com/p1a?w=400',
        previewUrl: 'https://images.unsplash.com/p1a?w=1080',
        downloadUrl: 'https://images.unsplash.com/p1a',
        author: { name: 'Ann Author', url: 'https://unsplash.com/@ann' },
        downloadLocation: 'https://api.unsplash.com/photos/p1a/download',
      });
      expect(result).toMatchObject({ total: 10, hasMore: true });
      expect(decodeCursor(result.nextCursor ?? '')).toEqual({ providerId, page: 2 });
      expect(result.attribution).toEqual({
        source: 'Unsplash',
        text: 'Photos provided by Unsplash',
        url: 'https://unsplash.com',
      });
      const query = new URL(stub.calls[0]?.url ?? '').searchParams;
      expect(Object.fromEntries(query)).toMatchObject({ query: 'cats', page: '1', per_page: '2' });
    });

    it('logs_one_row_and_charges_one_unit', async () => {
      const stub = unsplashStub();

      await search(stub);

      const rows = readLogRows();
      expect(rows).toHaveLength(1);
      expect(rows[0]).toMatchObject({
        protocol: 'media',
        path: IMAGES_PATH,
        capability: 'image_search',
        status: 200,
        error: null,
        model: null,
        capability_provider_id: providerId,
        attempts: 1,
        credential_attempts: 1,
        user_id: 'user-1',
        input_tokens: null,
      });
      expect(quotaUsed(caller, 'image_search')).toBe(1);
    });

    it('ignores_a_page_number_the_client_puts_in_the_body', async () => {
      const stub = unsplashStub();

      await search(stub, { query: 'cats', page: 50 });

      expect(pageOf(stub.calls[0] as RecordedCall)).toBe(1);
    });

    it('fails_over_to_the_next_upstream_when_the_first_has_no_working_key', async () => {
      const second = unsplashProviderAt(HOST.secondary, { name: 'Second' });
      addCredential(second.id, 'b');
      const stub = unsplashStub((call) =>
        call.origin === HOST.primary ? textReply('revoked', 401) : null,
      );

      const result = await search(stub);

      expect(decodeCursor(result.nextCursor ?? '').providerId).toBe(second.id);
      expect(readLogRows()[0]).toMatchObject({ capability_provider_id: second.id, attempts: 2 });
    });

    it('takes_no_concurrency_slot', async () => {
      process.env.MEDIA_MAX_INFLIGHT_PER_CALLER = '1';
      const stub = unsplashStub();

      const results = await Promise.all([search(stub), search(stub), search(stub)]);

      expect(results).toHaveLength(3);
    });
  });

  describe('paging (L-11)', () => {
    it('reaches_page_three_and_the_last_page_by_following_the_cursor', async () => {
      const stub = unsplashStub();

      const first = await search(stub);
      const second = await search(stub, { query: 'cats', cursor: first.nextCursor });
      const third = await search(stub, { query: 'cats', cursor: second.nextCursor });
      const fourth = await search(stub, { query: 'cats', cursor: third.nextCursor });
      const fifth = await search(stub, { query: 'cats', cursor: fourth.nextCursor });

      expect(stub.calls.map(pageOf)).toEqual([1, 2, 3, 4, 5]);
      expect(third.items.map((item) => item.id)).toEqual(['p3a', 'p3b']);
      expect(decodeCursor(third.nextCursor ?? '').page).toBe(4);
      expect(fifth).toMatchObject({ hasMore: false, nextCursor: null });
    });

    it('prefers_the_cursor_page_over_a_page_in_the_body', async () => {
      const stub = unsplashStub();
      const cursor = encodeCursor({ providerId, page: 3 });

      await search(stub, { query: 'cats', cursor, page: 9 });

      expect(pageOf(stub.calls[0] as RecordedCall)).toBe(3);
    });

    it('treats_an_empty_or_null_cursor_as_the_first_page', async () => {
      const stub = unsplashStub();

      await search(stub, { query: 'cats', cursor: '' });
      await search(stub, { query: 'cats', cursor: null });

      expect(stub.calls.map(pageOf)).toEqual([1, 1]);
    });

    it('keeps_every_page_on_the_upstream_that_produced_the_first_one', async () => {
      const first = providerId;
      const second = unsplashProviderAt(HOST.secondary, { name: 'Second' });
      addCredential(second.id, 'b');
      let primaryCalls = 0;
      const stub = unsplashStub((call) => {
        if (call.origin !== HOST.primary) return null;
        primaryCalls += 1;
        return primaryCalls === 1 ? textReply('overloaded', 503) : null;
      });

      const page1 = await search(stub);
      const page2 = await search(stub, { query: 'cats', cursor: page1.nextCursor });

      expect(decodeCursor(page1.nextCursor ?? '').providerId).toBe(second.id);
      expect(stub.calls.map((call) => call.origin)).toEqual([
        HOST.primary,
        HOST.secondary,
        HOST.secondary,
      ]);
      expect(decodeCursor(page2.nextCursor ?? '').providerId).toBe(second.id);
      expect(first).not.toBe(second.id);
    });

    it('does_not_move_a_continuation_to_another_upstream_when_its_own_fails', async () => {
      const second = unsplashProviderAt(HOST.secondary, { name: 'Second' });
      addCredential(second.id, 'b');
      const cursor = encodeCursor({ providerId: second.id, page: 2 });
      const stub = unsplashStub((call) =>
        call.origin === HOST.secondary ? textReply('overloaded', 503) : null,
      );

      const error = await failureOf(search(stub, { query: 'cats', cursor }));

      expect(error).toMatchObject({ failure: 'upstream_error' });
      expect(stub.calls.map((call) => call.origin)).toEqual([HOST.secondary]);
    });
  });

  describe('invalid cursors', () => {
    function expectInvalidCursor(error: unknown): void {
      expect(error).toMatchObject({ code: 'invalid_cursor', field: 'cursor' });
    }

    it.each([
      ['garbage', 'not a cursor!!'],
      ['a_number', 12345],
      ['too_long', 'A'.repeat(600)],
      ['a_valid_token_without_a_payload', Buffer.from('{}').toString('base64url')],
      ['page_zero', Buffer.from(JSON.stringify({ v: 1, p: 'abc', page: 0 })).toString('base64url')],
      [
        'an_unknown_version',
        Buffer.from(JSON.stringify({ v: 2, p: 'abc', page: 2 })).toString('base64url'),
      ],
    ])('rejects_%s_without_touching_the_upstream_or_the_quota', async (_name, cursor) => {
      const stub = unsplashStub();

      expectInvalidCursor(await failureOf(search(stub, { query: 'cats', cursor })));

      expect(stub.calls).toHaveLength(0);
      expect(quotaUsed(caller, 'image_search')).toBe(0);
    });

    it('rejects_a_cursor_of_an_upstream_that_does_not_exist', async () => {
      const stub = unsplashStub();
      const cursor = encodeCursor({ providerId: 'ghost', page: 2 });

      expectInvalidCursor(await failureOf(search(stub, { query: 'cats', cursor })));
      expect(stub.calls).toHaveLength(0);
    });

    it('rejects_a_cursor_of_an_upstream_that_has_been_disabled', async () => {
      const stub = unsplashStub();
      const cursor = encodeCursor({ providerId, page: 2 });
      execute('UPDATE capability_providers SET enabled = 0 WHERE id = ?', [providerId]);
      const other = unsplashProviderAt(HOST.secondary, { name: 'Second' });
      addCredential(other.id, 'b');

      expectInvalidCursor(await failureOf(search(stub, { query: 'cats', cursor })));
      expect(stub.calls).toHaveLength(0);
    });

    it("rejects_a_cursor_that_belongs_to_another_capability's_upstream", async () => {
      const pexels = createProviderAt('video_search', 'pexels', HOST.secondary);
      addCredential(pexels.id, 'v');
      const stub = unsplashStub();
      const cursor = encodeCursor({ providerId: pexels.id, page: 2 });

      expectInvalidCursor(await failureOf(search(stub, { query: 'cats', cursor })));
      expect(stub.calls).toHaveLength(0);
    });
  });

  describe('failures and refusals', () => {
    it('gives_the_unit_back_and_logs_the_failure_when_the_search_fails', async () => {
      const stub = unsplashStub(() => textReply('overloaded', 503));

      const error = await failureOf(search(stub));

      expect(error).toMatchObject({ failure: 'upstream_error' });
      expect(quotaUsed(caller, 'image_search')).toBe(0);
      const rows = readLogRows();
      expect(rows).toHaveLength(1);
      expect(rows[0]).toMatchObject({
        status: 502,
        error: 'upstream_error',
        capability: 'image_search',
      });
    });

    it('answers_429_with_the_retry_hint_when_every_key_is_rate_limited', async () => {
      const stub = unsplashStub(() => textReply('Rate Limit Exceeded', 403));

      const error = await failureOf(search(stub));

      expect(error).toMatchObject({ failure: 'rate_limited' });
      expect(quotaUsed(caller, 'image_search')).toBe(0);
    });

    it('rejects_an_unknown_filter_value_and_gives_the_unit_back', async () => {
      const stub = unsplashStub();

      const error = await failureOf(search(stub, { query: 'cats', orientation: 'diagonal' }));

      expect(error).toMatchObject({ code: 'invalid_request', field: 'orientation' });
      expect(stub.calls).toHaveLength(0);
      expect(quotaUsed(caller, 'image_search')).toBe(0);
    });

    it('rejects_a_missing_query', async () => {
      const stub = unsplashStub();

      const error = await failureOf(search(stub, {}));
      expect(error).toMatchObject({ code: 'invalid_request', field: 'query' });
    });

    it('counts_a_search_against_the_daily_quota_and_refuses_the_one_over_it', async () => {
      setCapabilityDefaultLimit('image_search', 2, 'test');
      const stub = unsplashStub();

      await search(stub);
      await search(stub);
      const error = await failureOf(search(stub));

      expect(error).toMatchObject({ code: 'quota_exceeded' });
      expect(stub.calls).toHaveLength(2);
      expect(quotaUsed(caller, 'image_search')).toBe(2);
    });

    it('refuses_a_disabled_capability_without_touching_the_upstream', async () => {
      setCapabilityEnabled('image_search', false, 'test');
      const stub = unsplashStub();

      expect(await failureOf(search(stub))).toMatchObject({ code: 'capability_disabled' });
      expect(stub.calls).toHaveLength(0);
    });
  });

  describe('the other two catalogues', () => {
    it('searches_videos_and_attaches_the_pexels_attribution', async () => {
      const pexels = createProviderAt('video_search', 'pexels', HOST.secondary);
      addCredential(pexels.id, 'v');
      const stub = createStub(() =>
        jsonReply({
          total_results: 1,
          next_page: null,
          videos: [
            {
              id: 77,
              width: 1920,
              height: 1080,
              duration: 12,
              url: 'https://www.pexels.com/video/77',
              image: 'https://images.pexels.com/videos/77.jpg',
              user: { name: 'Vic', url: 'https://www.pexels.com/@vic' },
              video_files: [
                {
                  link: 'https://videos.pexels.com/77.mp4',
                  file_type: 'video/mp4',
                  width: 1280,
                  height: 720,
                },
              ],
            },
          ],
        }),
      );

      const result = await searchCapability({
        caller,
        kind: 'videos',
        body: { query: 'sea' },
        path: '/api/v1/media/search/videos',
        fetchImpl: stub.fetchImpl,
      });

      expect(result.items).toHaveLength(1);
      expect(result.attribution.source).toBe('Pexels');
      expect(result.nextCursor).toBeNull();
      expect(readLogRows()[0]).toMatchObject({ capability: 'video_search' });
    });

    it('searches_sounds_and_attaches_the_freesound_attribution', async () => {
      const freesound = createProviderAt('audio_search', 'freesound', HOST.secondary);
      addCredential(freesound.id, 's');
      const stub = createStub(() =>
        jsonReply({
          count: 1,
          next: null,
          results: [
            {
              id: 5,
              name: 'rain on a roof',
              duration: 3.2,
              license: 'https://creativecommons.org/licenses/by/4.0/',
              username: 'sam',
              tags: ['rain'],
              previews: { 'preview-hq-mp3': 'https://cdn.freesound.org/previews/5-hq.mp3' },
            },
          ],
        }),
      );

      const result = await searchCapability({
        caller,
        kind: 'sounds',
        body: { query: 'rain' },
        path: '/api/v1/media/search/sounds',
        fetchImpl: stub.fetchImpl,
      });

      expect(result.items).toHaveLength(1);
      expect(result.attribution.source).toBe('Freesound');
      expect(readLogRows()[0]).toMatchObject({ capability: 'audio_search' });
    });
  });
});

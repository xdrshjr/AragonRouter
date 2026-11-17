import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { setCapabilityDefaultLimit } from '@/lib/media/catalog';
import { generateImages } from '@/lib/media/gateway/generate-image';
import { ingestAsset, type IngestRequest } from '@/lib/media/gateway/ingest';
import { searchCapability } from '@/lib/media/gateway/search';
import type { MediaAssetRow, MediaCaller } from '@/lib/media/types';
import { addCredential } from '../pool-fixtures';
import { memberCaller } from '../caller-fixtures';
import { PUBLIC_LOOKUP } from '../assets/fixtures';
import {
  HOST,
  closeWorld,
  createGate,
  createImageStub,
  createStub,
  imageProviderAt,
  jsonReply,
  openWorld,
  pngReply,
  quotaUsed,
  readLogRows,
  stalledReply,
  textReply,
  unsplashProviderAt,
  type GatewayWorld,
  type StubUpstream,
} from './gateway-fixtures';

/**
 * W3-5 c (RT-6): saving a search result downloads and stores a file, so it takes one of the
 * caller's `generate`-class concurrency slots, the budget images and speech share.
 */

const PATH = '/api/v1/media/ingest';
const UNSPLASH_API = 'https://api.unsplash.com';
const photoUrl = (n: number): string => `https://images.unsplash.com/photo-${n}.png`;

async function failureOf(promise: Promise<unknown>): Promise<unknown> {
  try {
    await promise;
  } catch (error) {
    return error;
  }
  throw new Error('expected the call to fail');
}

describe('ingest and the concurrency slot', () => {
  let world: GatewayWorld;
  let caller: MediaCaller;

  function ingest(
    stub: StubUpstream,
    n = 1,
    overrides: Partial<IngestRequest> = {},
  ): Promise<MediaAssetRow> {
    return ingestAsset({
      caller,
      body: { sourceUrl: photoUrl(n) },
      path: PATH,
      fetchImpl: stub.fetchImpl,
      lookup: PUBLIC_LOOKUP,
      ...overrides,
    });
  }

  /** A CDN that answers only once `gate` opens, so a save stays in flight until then. */
  function slowCdn(gate: { wait: Promise<void> }): StubUpstream {
    return createStub(async (call) => {
      await gate.wait;
      return pngReply(call.url.length);
    });
  }

  beforeEach(() => {
    world = openWorld();
    process.env.MEDIA_MAX_INFLIGHT_PER_CALLER = '1';
    caller = memberCaller();
    addCredential(unsplashProviderAt(UNSPLASH_API).id, 'a');
  });

  afterEach(() => {
    closeWorld(world);
  });

  it('refuses_a_second_save_while_the_first_still_holds_the_only_slot', async () => {
    const gate = createGate();
    const first = ingest(slowCdn(gate), 1);

    const refusal = await failureOf(ingest(createStub(() => pngReply(2)), 2));

    expect(refusal).toMatchObject({ code: 'too_many_inflight', retryAfterSeconds: 2 });
    gate.release();
    await first;
  });

  it('takes_back_nothing_it_never_took_when_the_slot_refuses_the_save', async () => {
    const gate = createGate();
    const first = ingest(slowCdn(gate), 1);

    await failureOf(ingest(createStub(() => pngReply(2)), 2));

    expect(quotaUsed(caller, 'image_search')).toBe(1);
    gate.release();
    await first;
    expect(quotaUsed(caller, 'image_search')).toBe(1);
    expect(readLogRows()).toHaveLength(1);
  });

  it('shares_the_budget_with_image_generation_in_both_directions', async () => {
    addCredential(imageProviderAt(HOST.primary).id, 'img');
    const gate = createGate();
    const saving = ingest(slowCdn(gate), 1);

    const generation = await failureOf(
      generateImages({
        caller,
        body: { prompt: 'a red apple' },
        path: '/api/v1/media/images/generations',
        fetchImpl: createImageStub().fetchImpl,
      }),
    );

    expect(generation).toMatchObject({ code: 'too_many_inflight' });
    gate.release();
    await saving;
    await expect(
      generateImages({
        caller,
        body: { prompt: 'a red apple' },
        path: '/api/v1/media/images/generations',
        fetchImpl: createImageStub().fetchImpl,
      }),
    ).resolves.toMatchObject({ failed: 0 });
  });

  it('still_lets_a_search_through_while_a_save_holds_the_slot', async () => {
    const gate = createGate();
    const saving = ingest(slowCdn(gate), 1);
    const searchStub = createStub(() => jsonReply({ total: 0, total_pages: 0, results: [] }));

    await expect(
      searchCapability({
        caller,
        kind: 'images',
        body: { query: 'cats' },
        path: '/api/v1/media/search/images',
        fetchImpl: searchStub.fetchImpl,
      }),
    ).resolves.toMatchObject({ items: [] });

    gate.release();
    await saving;
  });

  it('keeps_callers_apart_so_one_members_saves_never_block_another', async () => {
    const gate = createGate();
    const first = ingest(slowCdn(gate), 1);
    const other = memberCaller({ userId: 'user-2', key: 'user:user-2' });

    const answer = await ingest(createStub(() => pngReply(3)), 2, { caller: other });

    expect(answer.kind).toBe('image');
    gate.release();
    await first;
  });

  describe('every way a save can end frees its slot exactly once', () => {
    /** Slots the caller holds right now, read from the counters the access gate keeps. */
    function heldSlots(): number {
      const holder = globalThis as unknown as Record<symbol, { inflight: Map<string, number> }>;
      return holder[Symbol.for('aragon-router.media.concurrency')]?.inflight.get(caller.key) ?? 0;
    }

    it('holds_one_slot_while_the_download_runs_and_none_after_a_success', async () => {
      const gate = createGate();
      const saving = ingest(slowCdn(gate), 1);

      expect(heldSlots()).toBe(1);
      gate.release();
      await saving;

      expect(heldSlots()).toBe(0);
    });

    it('holds_no_slot_after_a_download_that_failed', async () => {
      await failureOf(ingest(createStub(() => textReply('gone', 404)), 1));

      expect(heldSlots()).toBe(0);
      expect(quotaUsed(caller, 'image_search')).toBe(0);
    });

    it('holds_no_slot_after_the_caller_hung_up_mid_download', async () => {
      const hangUp = new AbortController();
      const stalled = createStub((_call, init) => {
        setTimeout(() => hangUp.abort(), 15);
        return stalledReply(init.signal);
      });

      await failureOf(ingest(stalled, 1, { signal: hangUp.signal }));

      expect(heldSlots()).toBe(0);
    });

    it('holds_no_slot_after_a_refusal_the_quota_made_once_the_slot_was_taken', async () => {
      setCapabilityDefaultLimit('image_search', 1, 'admin');
      await ingest(createStub(() => pngReply(1)), 1);

      const refusal = await failureOf(ingest(createStub(() => pngReply(2)), 2));

      expect(refusal).toMatchObject({ code: 'quota_exceeded' });
      expect(heldSlots()).toBe(0);
    });
  });
});

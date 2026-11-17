import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { queryAll } from '@/lib/db';
import { authorizeCapabilityAccess } from '@/lib/media/access';
import { setCapabilityGrant } from '@/lib/media/catalog';
import { generateImages } from '@/lib/media/gateway/generate-image';
import { ingestAsset } from '@/lib/media/gateway/ingest';
import { searchCapability } from '@/lib/media/gateway/search';
import { speak } from '@/lib/media/gateway/speak';
import { submitVideo } from '@/lib/media/gateway/submit-video';
import type { MediaCaller } from '@/lib/media/types';
import { addCredential } from '../pool-fixtures';
import { NOW, adminCaller, memberCaller } from '../caller-fixtures';
import { PUBLIC_LOOKUP, chunkedBody } from '../assets/fixtures';
import {
  ARK_IMAGE_PATH,
  HOST,
  closeWorld,
  createImageStub,
  createStub,
  imageProviderAt,
  jsonReply,
  openWorld,
  pngReply,
  quotaUsed,
  speechAudio,
  speechProviderAt,
  stalledReply,
  textReply,
  ttsBody,
  ttsFrameLine,
  unsplashProviderAt,
  videoProviderAt,
  type GatewayWorld,
} from './gateway-fixtures';

/**
 * W3-5 a: every call site writes the quota units the call finally consumed into
 * `request_logs.capability_units` - the reserved units minus the ones handed back.
 */

const SENSITIVE = (): Response => jsonReply({ error: { message: 'sensitive content' } }, 400);
const UNSPLASH_API = 'https://api.unsplash.com';
const encoder = new TextEncoder();

/** The upstream's NDJSON answer delivered line by line, the way a chunked body arrives. */
function chunkedReply(lines: string[]): Response {
  return chunkedBody(
    lines.map((line) => encoder.encode(`${line}\n`)),
    { headers: { 'content-type': 'application/json' } },
  );
}

interface UnitsRow {
  units: number | null;
  status: number;
  error: string | null;
}

function loggedUnits(): UnitsRow[] {
  return queryAll<UnitsRow>(
    `SELECT capability_units AS units, status, error FROM request_logs
      ORDER BY created_at ASC, rowid ASC`,
  );
}

function unitsOnly(): Array<number | null> {
  return loggedUnits().map((row) => row.units);
}

async function failureOf(promise: Promise<unknown>): Promise<unknown> {
  try {
    await promise;
  } catch (error) {
    return error;
  }
  throw new Error('expected the call to fail');
}

describe('the units each media call site logs', () => {
  let world: GatewayWorld;
  let caller: MediaCaller;

  beforeEach(() => {
    world = openWorld();
    caller = memberCaller();
  });

  afterEach(() => {
    closeWorld(world);
  });

  describe('ai_image', () => {
    beforeEach(() => {
      addCredential(imageProviderAt(HOST.primary).id, 'a');
    });

    function generate(stub: ReturnType<typeof createImageStub>, count: number, who = caller) {
      return generateImages({
        caller: who,
        body: { prompt: 'a red apple', count },
        path: '/api/v1/media/images/generations',
        fetchImpl: stub.fetchImpl,
      });
    }

    it('logs_every_image_of_a_batch_that_succeeded', async () => {
      await generate(createImageStub(), 3);

      expect(unitsOnly()).toEqual([3]);
      expect(quotaUsed(caller, 'ai_image')).toBe(3);
    });

    it('logs_only_the_images_that_were_kept_when_one_failure_was_refunded', async () => {
      const stub = createImageStub((index) => (index === 1 ? SENSITIVE() : null));

      await generate(stub, 3);

      expect(unitsOnly()).toEqual([2]);
      expect(quotaUsed(caller, 'ai_image')).toBe(2);
    });

    it('logs_zero_when_the_whole_batch_failed_and_was_refunded', async () => {
      await failureOf(generate(createImageStub(() => SENSITIVE()), 3));

      expect(unitsOnly()).toEqual([0]);
      expect(quotaUsed(caller, 'ai_image')).toBe(0);
    });

    it('logs_the_unit_that_stays_spent_when_the_caller_hung_up', async () => {
      const hangUp = new AbortController();
      const stub = createStub((call, init) => {
        if (call.path !== ARK_IMAGE_PATH) return pngReply(0);
        setTimeout(() => hangUp.abort(), 15);
        return stalledReply(init.signal);
      });

      await failureOf(
        generateImages({
          caller,
          body: { prompt: 'a red apple' },
          path: '/api/v1/media/images/generations',
          fetchImpl: stub.fetchImpl,
          signal: hangUp.signal,
        }),
      );

      expect(unitsOnly()).toEqual([1]);
      expect(quotaUsed(caller, 'ai_image')).toBe(1);
    });

    it('counts_an_administrator_although_no_quota_is_taken_from_them', async () => {
      const admin = adminCaller();

      await generate(createImageStub(), 2, admin);

      expect(unitsOnly()).toEqual([2]);
      expect(quotaUsed(admin, 'ai_image')).toBe(0);
    });

    it('logs_zero_for_a_refused_field_after_admission', async () => {
      const error = await failureOf(
        generateImages({
          caller,
          body: { prompt: 'a red apple', size: 'huge' },
          path: '/api/v1/media/images/generations',
          fetchImpl: createImageStub().fetchImpl,
        }),
      );

      expect(error).toMatchObject({ code: 'invalid_request' });
      expect(unitsOnly()).toEqual([0]);
    });
  });

  describe('tts', () => {
    const goodFrames = (): string[] => {
      const audio = speechAudio();
      return [
        ttsFrameLine(0, audio.slice(0, 64)),
        ttsFrameLine(0, audio.slice(64)),
        ttsFrameLine(20_000_000),
      ];
    };

    beforeEach(() => {
      process.env.MEDIA_TTS_MAX_CHARS = '5000';
      addCredential(speechProviderAt(HOST.primary).id, 'a');
    });

    function say(stub: ReturnType<typeof createStub>, body: Record<string, unknown>) {
      return speak({
        caller,
        body,
        path: '/api/v1/media/audio/speech',
        fetchImpl: stub.fetchImpl,
      });
    }

    it.each([
      [1000, 1],
      [1001, 2],
      [2500, 3],
    ])('logs_%i_characters_as_%i_units', async (chars, units) => {
      const stub = createStub(() =>
        textReply(ttsBody(...goodFrames()), 200, { 'content-type': 'application/json' }),
      );

      await say(stub, { text: 'a'.repeat(chars) });

      expect(unitsOnly()).toEqual([units]);
    });

    it('logs_zero_when_the_upstream_failed_and_every_unit_was_refunded', async () => {
      const stub = createStub(() => SENSITIVE());

      await failureOf(say(stub, { text: 'a'.repeat(2500) }));

      expect(unitsOnly()).toEqual([0]);
    });

    it('logs_the_units_of_a_stream_when_it_ends', async () => {
      const stub = createStub(() => chunkedReply(goodFrames()));

      const result = await say(stub, { text: 'a'.repeat(2500), response: 'stream' });
      if (result.mode !== 'stream') throw new Error('expected a stream result');
      await result.response.arrayBuffer();

      expect(unitsOnly()).toEqual([3]);
    });

    it('keeps_the_units_of_a_stream_that_was_cut_after_the_first_audio', async () => {
      const audio = speechAudio();
      const stub = createStub(() =>
        chunkedReply([ttsFrameLine(0, audio), ttsFrameLine(55_000_000, undefined, 'boom')]),
      );

      const result = await say(stub, { text: 'hello there', response: 'stream' });
      if (result.mode !== 'stream') throw new Error('expected a stream result');
      await result.response.arrayBuffer().catch(() => undefined);

      expect(loggedUnits()).toEqual([{ units: 1, status: 200, error: 'stream_truncated' }]);
    });
  });

  describe('image_search', () => {
    beforeEach(() => {
      addCredential(unsplashProviderAt(HOST.primary).id, 'a');
    });

    function search(stub: ReturnType<typeof createStub>) {
      return searchCapability({
        caller,
        kind: 'images',
        body: { query: 'cats' },
        path: '/api/v1/media/search/images',
        fetchImpl: stub.fetchImpl,
      });
    }

    it('logs_one_unit_for_a_page_that_was_served', async () => {
      const stub = createStub(() => jsonReply({ total: 0, total_pages: 0, results: [] }));

      await search(stub);

      expect(unitsOnly()).toEqual([1]);
    });

    it('logs_zero_for_a_search_that_failed_because_a_failed_search_is_refunded', async () => {
      const stub = createStub(() => textReply('overloaded', 503));

      await failureOf(search(stub));

      expect(unitsOnly()).toEqual([0]);
      expect(quotaUsed(caller, 'image_search')).toBe(0);
    });
  });

  describe('ai_video', () => {
    beforeEach(() => {
      addCredential(videoProviderAt(HOST.primary).id, 'a');
    });

    function submit(stub: ReturnType<typeof createStub>) {
      return submitVideo({
        caller,
        body: { prompt: 'a calm lake at sunrise' },
        path: '/api/v1/media/videos/generations',
        fetchImpl: stub.fetchImpl,
      });
    }

    it('logs_one_unit_for_a_queued_job', async () => {
      await submit(createStub(() => jsonReply({ id: 'task-0' })));

      expect(unitsOnly()).toEqual([1]);
    });

    it('logs_zero_when_the_upstream_refused_the_submission', async () => {
      await failureOf(submit(createStub(() => SENSITIVE())));

      expect(unitsOnly()).toEqual([0]);
      expect(quotaUsed(caller, 'ai_video')).toBe(0);
    });

    it('logs_the_unit_that_stays_spent_when_the_outcome_of_the_submission_is_unknown', async () => {
      await submit(createStub(() => textReply('gateway timeout', 504)));

      expect(loggedUnits()).toEqual([{ units: 1, status: 202, error: 'submission_unknown' }]);
    });
  });

  describe('ingest', () => {
    beforeEach(() => {
      addCredential(unsplashProviderAt(UNSPLASH_API).id, 'a');
    });

    function ingest(stub: ReturnType<typeof createStub>) {
      return ingestAsset({
        caller,
        body: { sourceUrl: 'https://images.unsplash.com/photo-1.png' },
        path: '/api/v1/media/ingest',
        fetchImpl: stub.fetchImpl,
        lookup: PUBLIC_LOOKUP,
      });
    }

    it('logs_one_unit_for_a_saved_file', async () => {
      await ingest(createStub(() => pngReply(1)));

      expect(unitsOnly()).toEqual([1]);
    });

    it('logs_zero_when_the_download_failed_and_the_unit_was_refunded', async () => {
      await failureOf(ingest(createStub(() => textReply('gone', 404))));

      expect(unitsOnly()).toEqual([0]);
      expect(quotaUsed(caller, 'image_search')).toBe(0);
    });
  });

  describe('the tier refusal audit row', () => {
    it('logs_zero_because_a_refused_call_consumed_nothing', () => {
      setCapabilityGrant('ai_image', 'standard', false, 'admin', NOW);

      const verdict = authorizeCapabilityAccess(caller, 'ai_image', { units: 1, now: NOW });

      expect(verdict).toMatchObject({ ok: false, reason: 'tier_denied' });
      expect(loggedUnits()).toEqual([{ units: 0, status: 403, error: 'tier_denied' }]);
    });
  });
});

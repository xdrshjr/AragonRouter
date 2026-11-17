/**
 * AC-26 for the member Studio: the console's media client against the REAL route handlers.
 *
 * Every function of `api/media.ts` is driven through `capabilityRequest` / `meRequest` into the
 * handler that serves it, with the unit suite's scripted upstream behind it, so an envelope or a
 * field name that drifts between the two sides fails here instead of blanking the Studio
 * (lesson L-2). The only difference from a browser is that nothing travels over a socket.
 */

import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  ApiError,
  cancelMediaJob,
  deleteMyMediaAsset,
  generateMediaImages,
  getMediaJob,
  ingestMediaAsset,
  listMediaCapabilities,
  listMyMediaAssets,
  listMyMediaJobs,
  searchMedia,
  submitMediaVideo,
  synthesizeMediaSpeech,
} from '@/components/console/api';
import {
  describeErrorCode,
  describeMediaFailure,
} from '@/components/console/media/media-error-copy';
import {
  resetSessionExpiredListeners,
  subscribeSessionExpired,
} from '@/components/console/session-expiry';
import { closeDb } from '@/lib/db';
import * as capabilitiesRoute from '@/app/api/v1/capabilities/route';
import { seedJob } from '../../unit/media/caller-fixtures';
import {
  beginMediaApiTest,
  makeMember,
  provisionCapability,
  storeTestAsset,
  type Account,
  type MediaApiWorld,
} from '../../unit/media/api/fixtures';
import { en } from '../support/i18n';
import { createMediaHarness, type MediaHarness } from './support/media-harness';

let world: MediaApiWorld;
let harness: MediaHarness;
let alice: Account;
let bob: Account;
let videoProviderId: string;

beforeAll(() => {
  world = beginMediaApiTest();
  alice = makeMember('studio-alice');
  bob = makeMember('studio-bob');
  provisionCapability('ai_image');
  videoProviderId = provisionCapability('ai_video').providerId;
  provisionCapability('tts');
  provisionCapability('image_search');
  provisionCapability('video_search');
  provisionCapability('audio_search');
});

afterAll(() => {
  world.dispose();
  closeDb();
});

beforeEach(() => {
  world.resetTraffic();
  world.stub.arkOverride = null;
  harness = createMediaHarness(world, alice.cookie.cookie ?? null);
  vi.stubGlobal('fetch', harness.fetch);
});

afterEach(() => {
  resetSessionExpiredListeners();
});

async function failure(promise: Promise<unknown>): Promise<ApiError> {
  try {
    await promise;
  } catch (error) {
    if (error instanceof ApiError) return error;
    throw error;
  }
  throw new Error('expected an ApiError');
}

describe('capabilities', () => {
  it('reads the six capabilities exactly as the handler publishes them', async () => {
    const capabilities = await listMediaCapabilities();
    expect(capabilities.map((capability) => capability.id).sort()).toEqual([
      'ai_image',
      'ai_video',
      'audio_search',
      'image_search',
      'tts',
      'video_search',
    ]);
    const raw = (await (
      await capabilitiesRoute.GET(
        new Request('http://console.test/api/v1/capabilities', { headers: { cookie: alice.cookie.cookie ?? '' } }),
      )
    ).json()) as { data: unknown[] };
    // The normalised rows lose and invent nothing: a renamed field would break this equality.
    expect(capabilities).toEqual(expect.arrayContaining(raw.data.map((row) => expect.objectContaining(row as object))));
    for (const row of raw.data as Array<Record<string, unknown>>) {
      const mine = capabilities.find((capability) => capability.id === row.id);
      expect(mine?.available).toBe(row.available);
      expect(mine?.limits).toEqual(row.limits);
      expect(mine?.quota).toEqual(row.quota);
    }
  });

  it('carries the limits and the quota every form is built from', async () => {
    const image = (await listMediaCapabilities()).find((capability) => capability.id === 'ai_image');
    expect(image).toMatchObject({ available: true, unavailableReason: null, kind: 'generate' });
    expect(image?.limits.sizes).toBeInstanceOf(Array);
    expect(image?.quota).toMatchObject({ unit: 'image', dailyLimit: 20, used: 0, remaining: 20 });
    expect(image?.quota.resetsAt).toBeGreaterThan(Date.now());
  });

  it('never carries an upstream, a credential or a host', async () => {
    const capabilities = await listMediaCapabilities();
    const text = JSON.stringify(capabilities);
    expect(text).not.toMatch(/credential|api[_-]?key|base_?url|ark\.stub|unsplash\.stub|secret/i);
    for (const capability of capabilities) {
      expect(Object.keys(capability).sort()).toEqual(
        ['available', 'enabled', 'id', 'kind', 'label', 'limits', 'quota', 'unavailableReason'].sort(),
      );
    }
  });

  it('reads a capability nobody set up as unavailable, with the reason', async () => {
    // A second world is overkill: disable one capability the way an administrator would.
    const { execute } = await import('@/lib/db');
    execute("UPDATE capabilities SET enabled = 0 WHERE id = 'tts'");
    try {
      const tts = (await listMediaCapabilities()).find((capability) => capability.id === 'tts');
      expect(tts).toMatchObject({ available: false, enabled: false, unavailableReason: 'capability_disabled' });
    } finally {
      execute("UPDATE capabilities SET enabled = 1 WHERE id = 'tts'");
    }
  });
});

describe('images', () => {
  it('generates a batch and returns same-origin assets', async () => {
    const result = await generateMediaImages({ prompt: 'a calm lake', count: 2 });
    expect(result.failed).toBe(0);
    expect(result.assets).toHaveLength(2);
    for (const asset of result.assets) {
      expect(asset.url).toBe(`/api/v1/media/assets/${asset.id}`);
      expect(asset).toMatchObject({ kind: 'image', origin: 'generated' });
      expect(asset.expiresAt).toBeGreaterThan(Date.now());
    }
    expect(result.model).toBeTypeOf('string');
    expect(result.latencyMs).toBeGreaterThanOrEqual(0);
  });

  it('counts the units it spent', async () => {
    await generateMediaImages({ prompt: 'x', count: 3 });
    const image = (await listMediaCapabilities()).find((capability) => capability.id === 'ai_image');
    expect(image?.quota.used).toBe(3);
    expect(image?.quota.remaining).toBe(17);
  });

  it('reports a partial success with the failed count and a code the Studio can word', async () => {
    // The stub's own counter keeps running between tests, so the first creation of THIS test is
    // refused by hand: the upstream moderation answer for exactly one of the two images.
    let isFirst = true;
    world.stub.arkOverride = (call) => {
      if (call.pathname !== '/api/v3/images/generations' || !isFirst) return null;
      isFirst = false;
      const refusal = { error: { code: 'SensitiveContentDetected', message: 'sensitive content' } };
      return new Response(JSON.stringify(refusal), { status: 400 });
    };
    const result = await generateMediaImages({ prompt: 'x', count: 2 });
    expect(result.assets).toHaveLength(1);
    expect(result.failed).toBe(1);
    expect(result.errors).toHaveLength(1);
    expect(result.errors[0]?.code).toBe('content_rejected');
    expect(describeErrorCode(en, result.errors[0]?.code ?? null)).toBe(en('media.error.contentRejected'));
  });

  it('refuses an invalid request with a stable code, not the server English', async () => {
    const error = await failure(generateMediaImages({ prompt: '' }));
    expect(error.status).toBe(400);
    expect(error.code).toBe('invalid_request');
    expect(describeMediaFailure(en, error)).toBe(en('media.error.invalidRequest'));
  });

  it('accepts one of the member own assets as the reference, by its URL', async () => {
    const own = await storeTestAsset({ owner: { userId: alice.user.id, apiKeyId: null } });
    const result = await generateMediaImages({ prompt: 'again', referenceImage: `/api/v1/media/assets/${own.id}` });
    expect(result.assets).toHaveLength(1);
  });

  it('refuses somebody else asset as the reference', async () => {
    const theirs = await storeTestAsset({ owner: { userId: bob.user.id, apiKeyId: null } });
    const error = await failure(
      generateMediaImages({ prompt: 'again', referenceImage: `/api/v1/media/assets/${theirs.id}` }),
    );
    expect(error.status).toBe(400);
    expect(error.code).toBe('invalid_request');
  });
});

describe('video jobs', () => {
  it('accepts a job (202), reads it back and cancels it with the notice', async () => {
    const job = await submitMediaVideo({ prompt: 'a fox in snow', duration: 5, resolution: '720p', aspectRatio: '16:9' });
    expect(job.id).toBeTypeOf('string');
    expect(['queued', 'running']).toContain(job.status);
    expect(job.params).toMatchObject({ prompt: 'a fox in snow', duration: 5, resolution: '720p' });
    expect(job.error).toBeNull();
    expect(job.deadlineAt).toBeGreaterThan(Date.now());

    const read = await getMediaJob(job.id);
    expect(read.id).toBe(job.id);

    const cancelled = await cancelMediaJob(job.id);
    expect(cancelled.job.status).toBe('cancelled');
    expect(cancelled.upstreamStillRunning).toBe(true);
    expect(cancelled.notice).toBeTypeOf('string');
  });

  it('answers a second cancel with job_already_finished', async () => {
    const job = await submitMediaVideo({ prompt: 'x' });
    await cancelMediaJob(job.id);
    const error = await failure(cancelMediaJob(job.id));
    expect(error.status).toBe(409);
    expect(error.code).toBe('job_already_finished');
    expect(describeMediaFailure(en, error)).toBe(en('media.error.jobAlreadyFinished'));
  });

  it('does not reveal another member job: 404, the same as a job that does not exist', async () => {
    const theirs = seedJob(videoProviderId, { userId: bob.user.id });
    const mine = await failure(getMediaJob(theirs));
    const none = await failure(getMediaJob('no-such-job'));
    expect(mine.status).toBe(404);
    expect(none.status).toBe(404);
    expect(mine.message).toBe(none.message);
    expect((await failure(cancelMediaJob(theirs))).status).toBe(404);
  });

  it('rejects a mode the request lacks the frames for', async () => {
    const error = await failure(submitMediaVideo({ prompt: 'x', mode: 'keyframe' }));
    expect(error.status).toBe(400);
    expect(error.code).toBe('invalid_request');
  });
});

describe('speech', () => {
  it('synthesizes into a stored clip and returns it with the voice', async () => {
    const result = await synthesizeMediaSpeech({ text: 'hello there', response: 'url' });
    expect(result.asset).toMatchObject({ kind: 'audio', origin: 'generated' });
    expect(result.asset.url).toBe(`/api/v1/media/assets/${result.asset.id}`);
    expect(result.voice).toBeTypeOf('string');
  });

  it('refuses a text over the limit with text_too_long', async () => {
    const error = await failure(synthesizeMediaSpeech({ text: 'x'.repeat(5000), response: 'url' }));
    expect(error.status).toBe(400);
    expect(['text_too_long', 'invalid_request']).toContain(error.code);
  });
});

describe('search', () => {
  it('returns photos with the fields the grid draws, a cursor and the credit line', async () => {
    const page = await searchMedia('images', { query: 'lake' });
    expect(page.items.length).toBeGreaterThan(0);
    const photo = page.items[0];
    expect(photo).toMatchObject({ authorName: 'Ada' });
    expect(photo?.thumbUrl).toMatch(/^https:\/\//);
    expect(photo?.downloadUrl).toMatch(/^https:\/\//);
    expect(photo?.width).toBe(640);
    expect(page.hasMore).toBe(true);
    expect(page.nextCursor).toBeTypeOf('string');
    expect(page.attribution?.text.length).toBeGreaterThan(0);
  });

  it('follows the cursor to the next page, and the third', async () => {
    const first = await searchMedia('images', { query: 'lake' });
    const second = await searchMedia('images', { query: 'lake', cursor: first.nextCursor ?? '' });
    const third = await searchMedia('images', { query: 'lake', cursor: second.nextCursor ?? '' });
    expect(new Set([first.items[0]?.id, second.items[0]?.id, third.items[0]?.id]).size).toBe(3);
    expect(third.hasMore).toBe(false);
    expect(third.nextCursor).toBeNull();
  });

  it('reads clips and sounds into the same flat item shape', async () => {
    const clips = await searchMedia('videos', { query: 'sea' });
    expect(clips.items[0]).toMatchObject({ durationMs: 8000, authorName: 'Bo' });
    expect(clips.items[0]?.previewUrl).toMatch(/^https:\/\//);
    const sounds = await searchMedia('sounds', { query: 'rain' });
    expect(sounds.items[0]?.title).toContain('rain');
    expect(sounds.items[0]?.previewUrl).toMatch(/^https:\/\//);
    expect(sounds.items[0]?.tags).toEqual(['rain']);
  });

  it('answers a bad cursor with invalid_cursor', async () => {
    const error = await failure(searchMedia('images', { query: 'lake', cursor: 'not-a-cursor' }));
    expect(error.status).toBe(400);
    expect(error.code).toBe('invalid_cursor');
    expect(describeMediaFailure(en, error)).toBe(en('media.error.invalidCursor'));
  });

  it('counts a search as one unit of its own capability', async () => {
    await searchMedia('sounds', { query: 'rain' });
    const audio = (await listMediaCapabilities()).find((capability) => capability.id === 'audio_search');
    expect(audio?.quota.used).toBe(1);
  });
});

describe('saving a result and the member own lists', () => {
  it('saves a search result, lists it under my assets and deletes it', async () => {
    const page = await searchMedia('images', { query: 'lake' });
    const photo = page.items[0];
    const saved = await ingestMediaAsset({
      sourceUrl: photo?.downloadUrl ?? '',
      attribution: { text: 'Ada', url: 'https://example.com/ada' },
    });
    expect(saved).toMatchObject({ kind: 'image', origin: 'ingest' });
    expect(saved.attribution).toMatchObject({ text: 'Ada', url: 'https://example.com/ada' });

    const listed = await listMyMediaAssets();
    expect(listed.data.map((asset) => asset.id)).toContain(saved.id);

    await deleteMyMediaAsset(saved.id);
    expect((await listMyMediaAssets()).data.map((asset) => asset.id)).not.toContain(saved.id);
  });

  it('refuses to save from a host that is not a catalogue CDN', async () => {
    const error = await failure(ingestMediaAsset({ sourceUrl: 'https://evil.example/x.png' }));
    expect(error.status).toBe(400);
    expect(error.code).toBe('invalid_request');
  });

  it('refuses a credit link that is not http(s), as the Studio would never send one', async () => {
    const page = await searchMedia('images', { query: 'lake' });
    const error = await failure(
      ingestMediaAsset({
        sourceUrl: page.items[0]?.downloadUrl ?? '',
        attribution: { url: 'javascript:alert(1)' },
      }),
    );
    expect(error.status).toBe(400);
  });

  it('pages the member own assets with a keyset cursor and filters by kind', async () => {
    const mine = [
      await storeTestAsset({ owner: { userId: bob.user.id, apiKeyId: null } }),
    ];
    expect(mine).toHaveLength(1);
    harness.setCookie(bob.cookie.cookie ?? null);
    for (let index = 0; index < 3; index += 1) {
      await storeTestAsset({ kind: 'audio', owner: { userId: bob.user.id, apiKeyId: null } });
    }
    const first = await listMyMediaAssets({ limit: 2 });
    expect(first.data).toHaveLength(2);
    expect(first.nextCursor).toBeTypeOf('string');
    const second = await listMyMediaAssets({ limit: 2, cursor: first.nextCursor });
    const ids = [...first.data, ...second.data].map((asset) => asset.id);
    expect(new Set(ids).size).toBe(ids.length);

    const audio = await listMyMediaAssets({ kind: 'audio', limit: 50 });
    expect(audio.data.length).toBeGreaterThanOrEqual(3);
    expect(audio.data.every((asset) => asset.kind === 'audio')).toBe(true);
  });

  it('lists only the caller own assets', async () => {
    const theirs = await storeTestAsset({ owner: { userId: bob.user.id, apiKeyId: null } });
    harness.setCookie(alice.cookie.cookie ?? null);
    const listed = await listMyMediaAssets({ limit: 100 });
    expect(listed.data.map((asset) => asset.id)).not.toContain(theirs.id);
  });

  it('answers a delete of somebody else asset with 404', async () => {
    const theirs = await storeTestAsset({ owner: { userId: bob.user.id, apiKeyId: null } });
    harness.setCookie(alice.cookie.cookie ?? null);
    const error = await failure(deleteMyMediaAsset(theirs.id));
    expect(error.status).toBe(404);
    expect(error.code).toBe('not_found');
  });

  it('lists the member own jobs and filters them by status', async () => {
    const mine = seedJob(videoProviderId, { userId: alice.user.id, status: 'failed' });
    seedJob(videoProviderId, { userId: bob.user.id, status: 'failed' });
    const all = await listMyMediaJobs({ limit: 100 });
    expect(all.data.map((job) => job.id)).toContain(mine);
    const failed = await listMyMediaJobs({ status: 'failed', limit: 100 });
    expect(failed.data.every((job) => job.status === 'failed')).toBe(true);
    const queued = await listMyMediaJobs({ status: 'queued', limit: 100 });
    expect(queued.data.map((job) => job.id)).not.toContain(mine);
    const first = failed.data[0];
    expect(first?.params.prompt === undefined || typeof first.params.prompt === 'string').toBe(true);
  });
});

describe('the session', () => {
  it('raises the shell expiry signal and a sign-in sentence when the session is gone', async () => {
    const expired = vi.fn();
    subscribeSessionExpired(expired);
    harness.setCookie(null);
    const error = await failure(listMediaCapabilities());
    expect(error.status).toBe(401);
    expect(expired).toHaveBeenCalledTimes(1);
    expect(describeMediaFailure(en, error)).toBe(en('media.error.authenticationError'));
  });

  it('answers the same for the member own lists', async () => {
    harness.setCookie(null);
    expect((await failure(listMyMediaAssets())).status).toBe(401);
    expect((await failure(listMyMediaJobs())).status).toBe(401);
  });
});

describe('where the client sends its requests', () => {
  it('stays on this origin under /api/v1 and /api/me/media', async () => {
    await listMediaCapabilities();
    await searchMedia('images', { query: 'lake' });
    await listMyMediaAssets();
    await listMyMediaJobs();
    expect(harness.calls.length).toBeGreaterThanOrEqual(4);
    for (const call of harness.calls) {
      expect(call.path.startsWith('/api/v1/') || call.path.startsWith('/api/me/media/'), call.path).toBe(true);
    }
  });

  it('encodes an id into its path segment', async () => {
    await failure(getMediaJob('a/b?c'));
    expect(harness.calls.at(-1)?.path).toBe('/api/v1/media/jobs/a%2Fb%3Fc');
  });
});

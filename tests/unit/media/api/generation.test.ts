import fs from 'node:fs';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { POST as postSpeech } from '@/app/api/v1/media/audio/speech/route';
import { POST as postImages } from '@/app/api/v1/media/images/generations/route';
import { POST as cancelJob } from '@/app/api/v1/media/jobs/[id]/cancel/route';
import { GET as readJob } from '@/app/api/v1/media/jobs/[id]/route';
import { POST as postVideos } from '@/app/api/v1/media/videos/generations/route';
import { execute, queryOne } from '@/lib/db';
import { getAsset } from '@/lib/media/assets/repository';
import { CANCEL_NOTICE } from '@/lib/media/gateway';
import type { JobDto } from '@/lib/media/view-types';
import { seedJob } from '../caller-fixtures';
import {
  SPEECH_AUDIO,
  STUB_HOSTS,
  apiRequest,
  beginMediaApiTest,
  idContext,
  makeMember,
  provisionCapability,
  quotaUsed,
  readData,
  readError,
  readLogRows,
  resolveCaller,
  storeTestAsset,
  type Account,
  type MediaApiWorld,
  type ProvisionedUpstream,
} from './fixtures';

const IMAGES = '/api/v1/media/images/generations';
const VIDEOS = '/api/v1/media/videos/generations';
const SPEECH = '/api/v1/media/audio/speech';
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;
/** What no client-facing body may ever contain about the upstream side. */
const UPSTREAM_DETAIL = /Stub ai_|ark\.stub|tts\.stub|Bearer |Client-ID|x-api-key|sk-test-/i;

interface ImageBatch {
  assets: Array<{ id: string; kind: string; mime: string; url: string; origin: string }>;
  failed: number;
  errors?: Array<{ code: string; message: string }>;
  model: string;
  latencyMs: number;
}

function generate(headers: Record<string, string>, body: Record<string, unknown>) {
  return postImages(apiRequest('POST', IMAGES, { headers, body }));
}

function submit(headers: Record<string, string>, body: Record<string, unknown>) {
  return postVideos(apiRequest('POST', VIDEOS, { headers, body }));
}

function speak(headers: Record<string, string>, body: Record<string, unknown>) {
  return postSpeech(apiRequest('POST', SPEECH, { headers, body }));
}

function countRows(table: 'media_assets' | 'media_jobs'): number {
  return Number(queryOne<{ total: number }>(`SELECT COUNT(*) AS total FROM ${table}`)?.total);
}

describe('AI images (AC-15 route level)', () => {
  let world: MediaApiWorld;
  let alice: Account;
  let upstream: ProvisionedUpstream;
  beforeEach(() => {
    world = beginMediaApiTest();
    alice = makeMember('alice');
    upstream = provisionCapability('ai_image');
  });
  afterEach(() => world.dispose());

  it('returns_one_stored_asset_and_nothing_about_the_upstream', async () => {
    const response = await generate(alice.cookie, { prompt: 'a cat in a hat' });

    expect(response.status).toBe(200);
    const text = await response.clone().text();
    expect(text).not.toMatch(UPSTREAM_DETAIL);
    const batch = await readData<ImageBatch>(response);
    expect(batch).toMatchObject({ failed: 0 });
    expect(batch).not.toHaveProperty('errors');
    expect(typeof batch.model).toBe('string');
    expect(typeof batch.latencyMs).toBe('number');
    const [asset] = batch.assets;
    expect(asset).toMatchObject({ kind: 'image', mime: 'image/png', origin: 'generated' });
    expect(asset?.id).toMatch(UUID);
    expect(asset?.url).toBe(`/api/v1/media/assets/${asset?.id}`);
    const row = getAsset(asset?.id ?? '');
    expect(row).toMatchObject({ user_id: alice.user.id, capability_id: 'ai_image' });
    expect(fs.existsSync(path.join(world.assetsRoot, row?.storage_path ?? ''))).toBe(true);
  });

  it('sends_the_upstream_its_own_key_as_a_bearer_token_and_never_the_callers', async () => {
    await generate(alice.cookie, { prompt: 'a cat' });

    const [call] = world.stub.callsTo(STUB_HOSTS.ark);
    expect(call?.headers.authorization).toBe(`Bearer ${upstream.secret}`);
    expect(JSON.stringify(call?.headers)).not.toContain('cookie');
  });

  it('delivers_every_requested_image_and_counts_each_one_against_the_quota', async () => {
    const response = await generate(alice.cookie, { prompt: 'a cat', count: 3 });

    const batch = await readData<ImageBatch>(response);
    expect(batch.assets).toHaveLength(3);
    expect(batch.failed).toBe(0);
    expect(world.stub.callsTo(STUB_HOSTS.ark)).toHaveLength(3);
    expect(quotaUsed(resolveCaller(alice.cookie), 'ai_image')).toBe(3);
  });

  it('answers_200_with_failed_1_when_one_of_three_images_is_refused_upstream', async () => {
    world.stub.moderatedImageCalls.add(1);

    const response = await generate(alice.cookie, { prompt: 'a cat', count: 3 });

    expect(response.status).toBe(200);
    const batch = await readData<ImageBatch>(response);
    expect(batch.assets).toHaveLength(2);
    expect(batch.failed).toBe(1);
    expect(batch.errors).toHaveLength(1);
    expect(batch.errors?.[0]?.code).toBe('content_rejected');
    expect(JSON.stringify(batch)).not.toMatch(UPSTREAM_DETAIL);
    // Three units were reserved and the failed image's unit went back.
    expect(quotaUsed(resolveCaller(alice.cookie), 'ai_image')).toBe(2);
    expect(readLogRows().filter((row) => row.capability === 'ai_image')).toHaveLength(1);
  });

  it('answers_the_first_failure_and_refunds_everything_when_no_image_succeeded', async () => {
    world.stub.moderatedImageCalls.add(0).add(1);

    const response = await generate(alice.cookie, { prompt: 'a cat', count: 2 });

    expect(response.status).toBe(422);
    expect((await readError(response)).code).toBe('content_rejected');
    expect(countRows('media_assets')).toBe(0);
    expect(quotaUsed(resolveCaller(alice.cookie), 'ai_image')).toBe(0);
    const [row] = readLogRows();
    expect(row).toMatchObject({ status: 422, error: 'content_rejected', capability: 'ai_image' });
  });

  it('hides_what_the_upstream_said_when_it_rejects_the_key', async () => {
    world.stub.arkOverride = () =>
      new Response(
        JSON.stringify({ error: { message: `invalid api key ${upstream.secret}` } }),
        { status: 401 },
      );

    const response = await generate(alice.cookie, { prompt: 'a cat' });

    expect(response.status).toBe(503);
    const text = await response.text();
    expect(JSON.parse(text).error.code).toBe('capability_unavailable');
    expect(text).not.toContain(upstream.secret);
    expect(text).not.toMatch(/invalid api key|HTTP 401|credential/i);
    expect(quotaUsed(resolveCaller(alice.cookie), 'ai_image')).toBe(0);
  });

  it('passes_the_retry_hint_of_a_rate_limited_upstream_on_to_the_client', async () => {
    world.stub.arkOverride = () =>
      new Response('{"error":{"message":"slow down"}}', {
        status: 429,
        headers: { 'retry-after': '12' },
      });

    const response = await generate(alice.cookie, { prompt: 'a cat' });

    expect(response.status).toBe(429);
    expect((await readError(response)).code).toBe('upstream_rate_limited');
    expect(response.headers.get('retry-after')).toBe('12');
  });

  it.each([
    ['a count above four', { prompt: 'a cat', count: 5 }, 'count'],
    ['a count that is not an integer', { prompt: 'a cat', count: 1.5 }, 'count'],
    ['a count that is not a number', { prompt: 'a cat', count: 'two' }, 'count'],
    ['no prompt', { count: 1 }, 'prompt'],
    ['a blank prompt', { prompt: '   ' }, 'prompt'],
    ['a size outside the list', { prompt: 'a cat', size: '1x1' }, 'size'],
  ])('answers_400_naming_the_field_for_%s', async (_label, body, field) => {
    const response = await generate(alice.cookie, body);

    expect(response.status).toBe(400);
    const error = await readError(response);
    expect(error.code).toBe('invalid_request');
    expect(error.field).toBe(field);
    expect(error.message).toContain(field);
    expect(world.stub.calls).toEqual([]);
    expect(quotaUsed(resolveCaller(alice.cookie), 'ai_image')).toBe(0);
  });
});

describe('AI video jobs (AC-15 route level)', () => {
  let world: MediaApiWorld;
  let alice: Account;
  let upstream: ProvisionedUpstream;
  beforeEach(() => {
    world = beginMediaApiTest();
    alice = makeMember('alice');
    upstream = provisionCapability('ai_video');
  });
  afterEach(() => world.dispose());

  async function submitJob(): Promise<JobDto> {
    const response = await submit(alice.cookie, { prompt: 'a cat walks' });
    expect(response.status).toBe(202);
    return (await readData<{ job: JobDto }>(response)).job;
  }

  it('accepts_a_submission_as_a_queued_job_with_the_members_view_of_it', async () => {
    const response = await submit(alice.cookie, { prompt: 'a cat walks', duration: 6 });

    expect(response.status).toBe(202);
    expect(await response.clone().text()).not.toMatch(UPSTREAM_DETAIL);
    const { job } = await readData<{ job: JobDto }>(response);
    expect(job.id).toMatch(UUID);
    expect(job).toMatchObject({ status: 'queued', phase: 'queued', asset: null, error: null });
    expect(job.params).toMatchObject({ prompt: 'a cat walks', duration: 6, promptChars: 11 });
    expect(job.deadlineAt).toBeGreaterThan(Date.now());
    for (const adminOnly of ['userId', 'apiKeyId', 'providerId', 'origin']) {
      expect(job).not.toHaveProperty(adminOnly);
    }
    const stored = queryOne<{ upstream_task_id: string; user_id: string }>(
      'SELECT upstream_task_id, user_id FROM media_jobs WHERE id = ?',
      [job.id],
    );
    expect(stored).toMatchObject({ upstream_task_id: 'cgt-stub-1', user_id: alice.user.id });
    expect(quotaUsed(resolveCaller(alice.cookie), 'ai_video')).toBe(1);
    expect(readLogRows().at(-1)).toMatchObject({ status: 202, capability: 'ai_video' });
    expect(world.stub.callsTo(STUB_HOSTS.ark)[0]?.headers.authorization).toBe(
      `Bearer ${upstream.secret}`,
    );
  });

  it.each([
    ['a duration outside the range', { prompt: 'a cat', duration: 99 }],
    ['no prompt', { duration: 5 }],
    ['an unknown aspect ratio', { prompt: 'a cat', aspectRatio: '3:1' }],
  ])('answers_400_and_creates_no_job_for_%s', async (_label, body) => {
    const response = await submit(alice.cookie, body);

    expect(response.status).toBe(400);
    expect((await readError(response)).code).toBe('invalid_request');
    expect(countRows('media_jobs')).toBe(0);
    expect(quotaUsed(resolveCaller(alice.cookie), 'ai_video')).toBe(0);
  });

  it('shows_the_owner_the_job_and_nobody_else', async () => {
    const job = await submitJob();

    const own = await readJob(
      apiRequest('GET', `/api/v1/media/jobs/${job.id}`, { headers: alice.cookie }),
      idContext(job.id),
    );
    const stranger = await readJob(
      apiRequest('GET', `/api/v1/media/jobs/${job.id}`, { headers: makeMember('bob').cookie }),
      idContext(job.id),
    );

    expect(own.status).toBe(200);
    expect((await readData<{ job: JobDto }>(own)).job.id).toBe(job.id);
    expect(stranger.status).toBe(404);
    expect((await readError(stranger)).code).toBe('not_found');
  });

  it('includes_the_asset_of_a_succeeded_job_until_that_asset_is_deleted', async () => {
    const asset = await storeTestAsset({
      kind: 'image',
      owner: { userId: alice.user.id, apiKeyId: null },
    });
    const id = seedJob(upstream.providerId, { userId: alice.user.id, status: 'succeeded' });
    execute("UPDATE media_jobs SET phase = 'ready', asset_id = ? WHERE id = ?", [asset.id, id]);
    const read = async (): Promise<JobDto> =>
      (
        await readData<{ job: JobDto }>(
          await readJob(
            apiRequest('GET', `/api/v1/media/jobs/${id}`, { headers: alice.cookie }),
            idContext(id),
          ),
        )
      ).job;

    expect((await read()).asset?.id).toBe(asset.id);
    execute('UPDATE media_assets SET deleted_at = ? WHERE id = ?', [Date.now(), asset.id]);
    expect((await read()).asset).toBeNull();
  });

  it('cancels_a_live_job_locally_and_says_that_the_upstream_keeps_running', async () => {
    const job = await submitJob();

    const response = await cancelJob(
      apiRequest('POST', `/api/v1/media/jobs/${job.id}/cancel`, { headers: alice.cookie }),
      idContext(job.id),
    );

    expect(response.status).toBe(202);
    const body = await readData<{
      job: JobDto;
      upstreamStillRunning: boolean;
      notice: string;
    }>(response);
    expect(body.job).toMatchObject({ id: job.id, status: 'cancelled' });
    expect(body.upstreamStillRunning).toBe(true);
    expect(body.notice).toBe(CANCEL_NOTICE);
    // The upstream cannot be told to stop, so the unit stays spent.
    expect(quotaUsed(resolveCaller(alice.cookie), 'ai_video')).toBe(1);
  });

  it.each(['cancelled', 'succeeded', 'failed', 'expired'])(
    'answers_409_job_already_finished_when_cancelling_a_%s_job',
    async (status) => {
      const id = seedJob(upstream.providerId, { userId: alice.user.id, status });

      const response = await cancelJob(
        apiRequest('POST', `/api/v1/media/jobs/${id}/cancel`, { headers: alice.cookie }),
        idContext(id),
      );

      expect(response.status).toBe(409);
      expect((await readError(response)).code).toBe('job_already_finished');
    },
  );

  it('answers_404_when_cancelling_an_unknown_job', async () => {
    const response = await cancelJob(
      apiRequest('POST', '/api/v1/media/jobs/nope/cancel', { headers: alice.cookie }),
      idContext('nope'),
    );

    expect(response.status).toBe(404);
  });
});

describe('speech synthesis (AC-8 route level)', () => {
  let world: MediaApiWorld;
  let alice: Account;
  let upstream: ProvisionedUpstream;
  beforeEach(() => {
    world = beginMediaApiTest({ MEDIA_TTS_MAX_CHARS: '50' });
    alice = makeMember('alice');
    upstream = provisionCapability('tts');
  });
  afterEach(() => world.dispose());

  it('answers_with_an_audio_asset_by_default', async () => {
    const response = await speak(alice.cookie, { text: 'hello there' });

    expect(response.status).toBe(200);
    expect(await response.clone().text()).not.toMatch(UPSTREAM_DETAIL);
    const body = await readData<{
      asset: { id: string; kind: string; mime: string };
      voice: string;
      durationMs: number | null;
    }>(response);
    expect(body.asset).toMatchObject({ kind: 'audio', mime: 'audio/mpeg' });
    expect(typeof body.voice).toBe('string');
    expect(body).toHaveProperty('durationMs');
    expect(getAsset(body.asset.id)).toMatchObject({ user_id: alice.user.id, capability_id: 'tts' });
    expect(world.stub.callsTo(STUB_HOSTS.tts)[0]?.headers['x-api-key']).toBe(upstream.secret);
    expect(quotaUsed(resolveCaller(alice.cookie), 'tts')).toBe(1);
  });

  it('streams_the_audio_itself_without_storing_anything_when_asked_to', async () => {
    const response = await speak(alice.cookie, { text: 'hello there', response: 'stream' });

    expect(response.status).toBe(200);
    expect(response.headers.get('content-type')).toBe('audio/mpeg');
    expect(response.headers.get('x-content-type-options')).toBe('nosniff');
    expect(response.headers.has('x-media-truncated')).toBe(false);
    expect(new Uint8Array(await response.arrayBuffer())).toEqual(SPEECH_AUDIO);
    expect(countRows('media_assets')).toBe(0);
  });

  it('answers_a_json_error_when_the_upstream_fails_before_the_first_audio_frame', async () => {
    world.stub.speechFrames = [JSON.stringify({ code: 55_000_000, message: 'service busy' })];

    const response = await speak(alice.cookie, { text: 'hello there', response: 'stream' });

    expect(response.status).toBe(502);
    expect(response.headers.get('content-type')).toContain('application/json');
    expect((await readError(response)).code).toBe('invalid_provider_response');
    expect(quotaUsed(resolveCaller(alice.cookie), 'tts')).toBe(0);
  });

  it('refuses_a_text_longer_than_the_limit_with_text_too_long_and_calls_nothing', async () => {
    const response = await speak(alice.cookie, { text: 'x'.repeat(51) });

    expect(response.status).toBe(400);
    const error = await readError(response);
    expect(error.code).toBe('text_too_long');
    expect(error.field).toBe('text');
    expect(world.stub.calls).toEqual([]);
    expect(quotaUsed(resolveCaller(alice.cookie), 'tts')).toBe(0);
  });

  it('accepts_a_text_of_exactly_the_limit', async () => {
    const response = await speak(alice.cookie, { text: 'x'.repeat(50) });

    expect(response.status).toBe(200);
  });

  it.each([
    ['no text', {}, 'text'],
    ['a blank text', { text: '   ' }, 'text'],
    ['a text that is not a string', { text: 42 }, 'text'],
    ['an unknown response mode', { text: 'hello', response: 'blob' }, 'response'],
  ])('answers_400_invalid_request_for_%s', async (_label, body, field) => {
    const response = await speak(alice.cookie, body);

    expect(response.status).toBe(400);
    const error = await readError(response);
    expect(error.code).toBe('invalid_request');
    expect(error.field).toBe(field);
    expect(world.stub.calls).toEqual([]);
  });
});

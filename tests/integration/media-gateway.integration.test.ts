import fs from 'node:fs';
import { describe, expect, it } from 'vitest';
import * as capabilityJobsRoute from '@/app/api/admin/capability-jobs/route';
import * as meJobsRoute from '@/app/api/me/media/jobs/route';
import * as clientCapabilitiesRoute from '@/app/api/v1/capabilities/route';
import * as assetRoute from '@/app/api/v1/media/assets/[id]/route';
import * as speechRoute from '@/app/api/v1/media/audio/speech/route';
import * as imagesRoute from '@/app/api/v1/media/images/generations/route';
import * as cancelRoute from '@/app/api/v1/media/jobs/[id]/cancel/route';
import * as jobRoute from '@/app/api/v1/media/jobs/[id]/route';
import * as videosRoute from '@/app/api/v1/media/videos/generations/route';
import { runSchedulerBeat } from '@/lib/media/jobs/scheduler';
import type {
  AssetDto,
  CapabilityClientDto,
  JobDto,
} from '@/lib/media/view-types';
import {
  createMember,
  freezeClock,
  provisionUpstream,
  readLogRows,
  readUntilError,
  send,
  sendRaw,
  useMediaWorld,
  type Actor,
} from './media-harness';
import { FIXTURES, STUB_KEYS, TTS_FIRST_FRAME_BYTES } from './media-stub-upstream.mjs';

/**
 * AC-15 against the real stub: AI images (a batch with one failure), AI video (queued ->
 * running -> downloading -> succeeded, driven beat by beat, then read with `Range`, and a
 * second job cancelled mid-flight) and speech (`url` and `stream`, including a stream the
 * upstream cuts after its first frame).
 *
 * Image call number 2 is the one the stub fails, so every test that generates an image knows
 * exactly which call to expect it on.
 */

const world = useMediaWorld({
  stub: { failImageCalls: [2] },
  env: { MEDIA_MAX_INFLIGHT_PER_CALLER: '1' },
});

const ASSET_PATH = '/api/v1/media/assets';

function assetRequest(as: Actor, id: string, headers: Record<string, string> = {}) {
  return send(assetRoute.GET, 'GET', `${ASSET_PATH}/${id}`, { as, params: { id }, headers });
}

async function readQuota(as: Actor, id: string): Promise<CapabilityClientDto['quota']> {
  const reply = await send(clientCapabilitiesRoute.GET, 'GET', '/api/v1/capabilities', { as });
  const found = reply.data<CapabilityClientDto[]>().find((entry) => entry.id === id);
  if (!found) throw new Error(`capability ${id} is missing from the client list`);
  return found.quota;
}

describe('AI images (spec 5.7.A)', () => {
  it('returns_two_images_and_counts_the_failed_one_once_in_quota_and_log', async () => {
    await provisionUpstream(world, 'image');
    const member = await createMember('imogen');

    const reply = await send(imagesRoute.POST, 'POST', '/api/v1/media/images/generations', {
      as: member.apiKey,
      body: { prompt: 'three red apples', count: 3 },
    });

    expect(reply.status, reply.text).toBe(200);
    const result = reply.data<{
      assets: AssetDto[];
      failed: number;
      errors?: Array<{ code: string; message: string }>;
      model: string;
    }>();
    expect(result.failed).toBe(1);
    expect(result.assets).toHaveLength(2);
    expect(result.errors).toHaveLength(1);
    expect(result.errors?.[0]?.code).toBe('upstream_unavailable');
    expect(world.stub.requestsTo('ark-images')).toHaveLength(3);
    // The failed image gave its unit back: two images delivered, two units used.
    expect((await readQuota(member.apiKey, 'ai_image')).used).toBe(2);
    // One logical call, one row: a batch never writes a row per image.
    const rows = readLogRows('ai_image');
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({
      protocol: 'media',
      status: 200,
      error: null,
      capability: 'ai_image',
      input_tokens: null,
      output_tokens: null,
      user_id: member.id,
      api_key_id: expect.any(String),
    });
    for (const asset of result.assets) {
      const bytes = await assetRequest(member.session, asset.id);
      expect(bytes.status).toBe(200);
      expect(bytes.bytes.equals(FIXTURES.png)).toBe(true);
    }
    // Identical pictures share one file on disk, whatever the number of rows.
    const files = fs
      .readdirSync(world.assetsDir, { recursive: true, withFileTypes: true })
      .filter((entry) => entry.isFile());
    expect(files).toHaveLength(1);
  });

  it('words_a_failed_batch_entry_without_the_upstream_status_or_body', async () => {
    await provisionUpstream(world, 'image');
    const member = await createMember('ilse');

    const reply = await send(imagesRoute.POST, 'POST', '/api/v1/media/images/generations', {
      as: member.apiKey,
      body: { prompt: 'three red apples', count: 3 },
    });

    const [failure] = reply.data<{ errors: Array<{ code: string; message: string }> }>().errors;
    // The same neutral wording the whole-request 502 uses: the upstream's own words stay in
    // the admin log (spec 5.14).
    expect(failure?.message).not.toMatch(/HTTP \d{3}/);
    expect(failure?.message).not.toContain('stub:');
  });

  it('answers_with_the_first_failure_and_refunds_everything_when_no_image_succeeds', async () => {
    await provisionUpstream(world, 'image');
    const member = await createMember('ivan');
    world.stub.fault('ark-images', { status: 500 });

    const reply = await send(imagesRoute.POST, 'POST', '/api/v1/media/images/generations', {
      as: member.apiKey,
      body: { prompt: 'doomed', count: 2 },
    });

    expect([reply.status, reply.errorCode()]).toEqual([502, 'upstream_unavailable']);
    expect((await readQuota(member.apiKey, 'ai_image')).used).toBe(0);
    expect(readLogRows('ai_image')).toHaveLength(1);
  });
});

/* ------------------------------------------------------------------ video */

const VIDEO_PATH = '/api/v1/media/videos/generations';
const STEP_MS = 31_000;

interface Videos {
  submit: (as: Actor, prompt?: string) => Promise<JobDto>;
  read: (as: Actor, id: string) => Promise<JobDto>;
}

function videoHelpers(): Videos {
  return {
    submit: async (as, prompt = 'a calm lake at sunrise') => {
      const reply = await send(videosRoute.POST, 'POST', VIDEO_PATH, {
        as,
        body: { prompt, duration: 5, resolution: '720p', aspectRatio: '16:9' },
      });
      expect(reply.status, reply.text).toBe(202);
      return reply.data<{ job: JobDto }>().job;
    },
    read: async (as, id) => {
      const reply = await send(jobRoute.GET, 'GET', `/api/v1/media/jobs/${id}`, {
        as,
        params: { id },
      });
      expect(reply.status, reply.text).toBe(200);
      return reply.data<{ job: JobDto }>().job;
    },
  };
}

function pollsOf(taskId: string): number {
  return world.stub.state.videoPolls.get(taskId) ?? -1;
}

describe('AI video (spec 5.7.B)', () => {
  it('moves_a_job_queued_running_downloading_succeeded_only_when_the_scheduler_beats', async () => {
    await provisionUpstream(world, 'video');
    const member = await createMember('victor');
    const { submit, read } = videoHelpers();
    const clock = freezeClock();

    const submitted = await submit(member.apiKey);
    expect(submitted).toMatchObject({ status: 'queued', phase: 'queued', asset: null });
    expect(submitted.params).toMatchObject({
      duration: 5,
      resolution: '720p',
      mode: 'description',
    });
    const create = world.stub.requestsTo('ark-video-create');
    expect(create).toHaveLength(1);
    expect(create[0]).toMatchObject({ authKind: 'bearer', credential: STUB_KEYS.ark });
    expect(create[0]?.body).toMatchObject({ resolution: '720p', duration: 5 });
    // Reading a job that is not due yet nudges nothing.
    expect((await read(member.apiKey, submitted.id)).status).toBe('queued');
    expect(pollsOf('task-1')).toBe(0);

    clock.advance(3_000);
    await runSchedulerBeat();
    expect(pollsOf('task-1')).toBe(1);
    expect(await read(member.apiKey, submitted.id)).toMatchObject({
      status: 'queued',
      phase: 'queued',
    });

    clock.advance(STEP_MS);
    await runSchedulerBeat();
    expect(pollsOf('task-1')).toBe(2);
    expect(await read(member.apiKey, submitted.id)).toMatchObject({
      status: 'running',
      phase: 'generating',
    });

    // The third poll finds the result; the download is held open to look at the phase.
    const download = world.stub.hold('cdn');
    clock.advance(STEP_MS);
    const beat = runSchedulerBeat();
    await download.arrived;
    expect(await read(member.apiKey, submitted.id)).toMatchObject({
      status: 'running',
      phase: 'downloading',
    });
    download.release();
    await beat;

    const finished = await read(member.apiKey, submitted.id);
    expect(finished).toMatchObject({ status: 'succeeded', phase: 'ready', error: null });
    const asset = finished.asset as AssetDto;
    expect(asset).toMatchObject({ kind: 'video', mime: 'video/mp4', origin: 'generated' });
    expect(world.stub.requestsTo('cdn')).toHaveLength(1);
    expect(world.stub.requestsTo('cdn')[0]?.authKind).toBe('none');
    // Every poll the upstream saw was a scheduler beat; the reads above added none.
    clock.advance(STEP_MS);
    await runSchedulerBeat();
    expect(world.stub.requestsTo('ark-video-poll')).toHaveLength(3);
    // A job logs once, at submission; its terminal state lives in the job row.
    const rows = readLogRows('ai_video');
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ status: 202, job_id: submitted.id, input_tokens: null });

    // The browser's `<video>` seeks with Range and has only the cookie.
    const size = FIXTURES.mp4.length;
    const full = await assetRequest(member.session, asset.id);
    expect(full.status).toBe(200);
    expect(full.headers.get('accept-ranges')).toBe('bytes');
    expect(full.bytes.equals(FIXTURES.mp4)).toBe(true);
    const head = await assetRequest(member.session, asset.id, { range: 'bytes=0-9' });
    expect(head.status).toBe(206);
    expect(head.headers.get('content-range')).toBe(`bytes 0-9/${size}`);
    expect(head.bytes.equals(FIXTURES.mp4.subarray(0, 10))).toBe(true);
    const tail = await assetRequest(member.session, asset.id, { range: 'bytes=-8' });
    expect(tail.status).toBe(206);
    expect(tail.bytes.equals(FIXTURES.mp4.subarray(size - 8))).toBe(true);
    const beyond = await assetRequest(member.session, asset.id, { range: `bytes=${size + 5}-` });
    expect(beyond.status).toBe(416);
    expect(beyond.headers.get('content-range')).toBe(`bytes */${size}`);

    // The job shows up in the member's own list, and in the admin's with the prompt hidden.
    const mine = await send(meJobsRoute.GET, 'GET', '/api/me/media/jobs', { as: member.session });
    expect(mine.data<JobDto[]>().map((job) => job.id)).toContain(submitted.id);
    const admin = await send(capabilityJobsRoute.GET, 'GET', '/api/admin/capability-jobs', {
      as: world.admin,
    });
    const adminJob = admin.data<JobDto[]>().find((job) => job.id === submitted.id);
    expect(adminJob?.params.prompt).toBeUndefined();
    expect(adminJob?.params.promptChars).toBe('a calm lake at sunrise'.length);
  });

  it('cancels_a_job_locally_and_never_completes_it_though_upstream_keeps_running', async () => {
    await provisionUpstream(world, 'video');
    const member = await createMember('carla');
    const other = await createMember('otto');
    const { submit, read } = videoHelpers();
    const clock = freezeClock();
    const job = await submit(member.apiKey, 'a flight over the ice');
    clock.advance(3_000);
    await runSchedulerBeat();
    clock.advance(STEP_MS);
    await runSchedulerBeat();
    expect((await read(member.apiKey, job.id)).status).toBe('running');
    expect(pollsOf('task-1')).toBe(2);

    const cancelPath = `/api/v1/media/jobs/${job.id}/cancel`;
    const stranger = await send(cancelRoute.POST, 'POST', cancelPath, {
      as: other.apiKey,
      params: { id: job.id },
    });
    expect([stranger.status, stranger.errorCode()]).toEqual([404, 'not_found']);
    const cancelled = await send(cancelRoute.POST, 'POST', cancelPath, {
      as: member.apiKey,
      params: { id: job.id },
    });

    expect(cancelled.status, cancelled.text).toBe(202);
    const body = cancelled.data<{ job: JobDto; upstreamStillRunning: boolean; notice: string }>();
    expect(body.upstreamStillRunning).toBe(true);
    expect(body.notice).toMatch(/still billed/i);
    expect(body.job.status).toBe('cancelled');
    // The upstream would finish on its next poll; nobody asks it any more.
    for (let beat = 0; beat < 3; beat += 1) {
      clock.advance(STEP_MS);
      await runSchedulerBeat();
    }
    expect(pollsOf('task-1')).toBe(2);
    expect(world.stub.requestsTo('cdn')).toHaveLength(0);
    expect(await read(member.apiKey, job.id)).toMatchObject({ status: 'cancelled', asset: null });
    const again = await send(cancelRoute.POST, 'POST', cancelPath, {
      as: member.apiKey,
      params: { id: job.id },
    });
    expect([again.status, again.errorCode()]).toEqual([409, 'job_already_finished']);
  });
});

/* ------------------------------------------------------------------ speech */

const SPEECH_PATH = '/api/v1/media/audio/speech';
const SENTENCE = 'Hello from the integration suite.';

describe('speech (spec 5.7.C)', () => {
  it('stores_the_audio_as_an_asset_when_the_answer_is_url', async () => {
    await provisionUpstream(world, 'speech');
    const member = await createMember('sofia');

    const reply = await send(speechRoute.POST, 'POST', SPEECH_PATH, {
      as: member.apiKey,
      body: { text: SENTENCE, response: 'url' },
    });

    expect(reply.status, reply.text).toBe(200);
    const result = reply.data<{ asset: AssetDto; voice: string }>();
    expect(result.asset).toMatchObject({ kind: 'audio', mime: 'audio/mpeg' });
    expect(result.voice).toBe('zh_male_shaonianzixin_uranus_bigtts');
    const sent = world.stub.requestsTo('tts')[0];
    expect(sent).toMatchObject({
      authKind: 'x-api-key',
      credential: STUB_KEYS.tts,
      resourceId: 'seed-tts-2.0',
    });
    const bytes = await assetRequest(member.session, result.asset.id);
    expect(bytes.headers.get('content-type')).toBe('audio/mpeg');
    expect(bytes.bytes.equals(FIXTURES.mp3)).toBe(true);
    expect(readLogRows('tts')[0]).toMatchObject({
      status: 200,
      stream: 0,
      asset_id: result.asset.id,
    });
  });

  it('streams_the_upstream_frames_and_holds_the_slot_until_the_stream_ends', async () => {
    await provisionUpstream(world, 'speech');
    const member = await createMember('stefan');
    const body = { text: SENTENCE, response: 'stream' };

    const open = await sendRaw(speechRoute.POST, 'POST', SPEECH_PATH, { as: member.apiKey, body });

    expect(open.status).toBe(200);
    expect(open.headers.get('content-type')).toBe('audio/mpeg');
    expect(open.headers.get('x-media-truncated')).toBeNull();
    // One slot per caller: while this stream is open a second call has to wait.
    const crowded = await send(speechRoute.POST, 'POST', SPEECH_PATH, {
      as: member.apiKey,
      body: { text: SENTENCE },
    });
    expect([crowded.status, crowded.errorCode()]).toEqual([429, 'too_many_inflight']);
    const { bytes, error } = await readUntilError(open);
    expect(error).toBeNull();
    expect(bytes.equals(FIXTURES.mp3)).toBe(true);
    const [row] = readLogRows('tts');
    expect(row).toMatchObject({ status: 200, stream: 1, error: null, asset_id: null });
    // The slot came back with the end of the stream.
    const next = await send(speechRoute.POST, 'POST', SPEECH_PATH, {
      as: member.apiKey,
      body: { text: SENTENCE },
    });
    expect(next.status, next.text).toBe(200);
  });

  it('cuts_the_stream_and_logs_stream_truncated_after_one_frame', async () => {
    await provisionUpstream(world, 'speech');
    const member = await createMember('tamsin');
    world.stub.state.behavior.ttsBreakAfterFirstFrame = true;

    try {
      const response = await sendRaw(speechRoute.POST, 'POST', SPEECH_PATH, {
        as: member.apiKey,
        body: { text: SENTENCE, response: 'stream' },
      });
      expect(response.status).toBe(200);
      expect(response.headers.get('x-media-truncated')).toBeNull();
      const { bytes, error } = await readUntilError(response);
      expect(error).not.toBeNull();
      expect(bytes.equals(FIXTURES.mp3.subarray(0, TTS_FIRST_FRAME_BYTES))).toBe(true);
    } finally {
      world.stub.state.behavior.ttsBreakAfterFirstFrame = false;
    }

    const [row] = readLogRows('tts');
    expect(row).toMatchObject({ status: 200, stream: 1, error: 'stream_truncated' });
  });

  it('frees_the_slot_and_logs_stream_truncated_when_the_client_walks_away', async () => {
    await provisionUpstream(world, 'speech');
    const member = await createMember('wanda');
    const open = await sendRaw(speechRoute.POST, 'POST', SPEECH_PATH, {
      as: member.apiKey,
      body: { text: SENTENCE, response: 'stream' },
    });
    expect(open.status).toBe(200);

    const reader = open.body?.getReader();
    await reader?.read();
    await reader?.cancel();

    expect(readLogRows('tts')[0]).toMatchObject({
      status: 200,
      stream: 1,
      error: 'stream_truncated',
    });
    const next = await send(speechRoute.POST, 'POST', SPEECH_PATH, {
      as: member.apiKey,
      body: { text: SENTENCE },
    });
    expect(next.status, next.text).toBe(200);
  });

  it('judges_a_voice_by_the_resource_generation_before_the_upstream_is_called', async () => {
    await provisionUpstream(world, 'speech');
    const member = await createMember('vasco');
    const speak = (voice: string) =>
      send(speechRoute.POST, 'POST', SPEECH_PATH, {
        as: member.apiKey,
        body: { text: SENTENCE, voice },
      });

    // A 1.0 voice on the 2.0 resource would fail upstream: it fails here, for free.
    const wrong = await speak('zh_male_shaonianzixin_moon_bigtts');
    expect([wrong.status, wrong.errorCode()]).toEqual([400, 'invalid_request']);
    expect(world.stub.requestsTo('tts')).toHaveLength(0);
    expect((await readQuota(member.apiKey, 'tts')).used).toBe(0);
    // A voice the table has never heard of is let through: the upstream adds voices.
    const unknown = await speak('en_female_new_voice_uranus_bigtts');
    expect(unknown.status, unknown.text).toBe(200);
    expect(world.stub.requestsTo('tts')[0]?.body).toMatchObject({
      req_params: { speaker: 'en_female_new_voice_uranus_bigtts' },
    });
    const malformed = await speak('not a voice!');
    expect([malformed.status, malformed.errorCode()]).toEqual([400, 'invalid_request']);
  });

  it('answers_a_failure_before_the_first_frame_with_json_and_refunds_the_quota', async () => {
    await provisionUpstream(world, 'speech');
    const member = await createMember('theo');
    world.stub.fault('tts', { status: 500 });

    const reply = await send(speechRoute.POST, 'POST', SPEECH_PATH, {
      as: member.apiKey,
      body: { text: SENTENCE, response: 'stream' },
    });

    expect([reply.status, reply.errorCode()]).toEqual([502, 'upstream_unavailable']);
    expect(reply.headers.get('content-type')).toContain('application/json');
    expect((await readQuota(member.apiKey, 'tts')).used).toBe(0);
  });
});

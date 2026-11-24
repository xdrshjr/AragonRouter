import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { execute, queryAll } from '@/lib/db';
import { getMediaMaxLiveJobsPerCaller } from '@/lib/env';
import { setCapabilityEnabled } from '@/lib/media/catalog';
import { storeAssetFromBytes } from '@/lib/media/assets/store';
import { cancelJob } from '@/lib/media/jobs/cancel';
import { getJob } from '@/lib/media/jobs/repository';
import { submitVideo, type VideoRequest } from '@/lib/media/gateway/submit-video';
import type { MediaCaller, MediaJobRow } from '@/lib/media/types';
import { makeDataUri } from '../adapters/helpers';
import { addCredential } from '../pool-fixtures';
import { memberCaller, systemKeyCaller, NOW } from '../caller-fixtures';
import { pngOfLength, pngOfSize } from '../assets/fixtures';
import {
  ARK_TASKS_PATH,
  HOST,
  closeWorld,
  countRows,
  createGate,
  createStub,
  healthOf,
  jsonReply,
  networkError,
  openWorld,
  quotaUsed,
  readLogRows,
  textReply,
  videoProviderAt,
  type GatewayWorld,
  type RecordedCall,
  type StubUpstream,
} from './gateway-fixtures';

const PATH = '/api/v1/media/videos/generations';
const FIFTEEN_MINUTES = 15 * 60_000;

const sensitiveContentReply = (): Response =>
  jsonReply({ error: { message: 'sensitive content' } }, 400);

/** Switch an upstream off, leaving the others to serve. */
function disable(providerId: string): void {
  execute('UPDATE capability_providers SET enabled = 0 WHERE id = ?', [providerId]);
}

async function failureOf(promise: Promise<unknown>): Promise<unknown> {
  try {
    await promise;
  } catch (error) {
    return error;
  }
  throw new Error('expected the call to fail');
}

/** An ARK video upstream whose create call answers with a sequential task id. */
function createVideoStub(
  reply?: (index: number, call: RecordedCall) => Response | Promise<Response>,
) {
  let creates = 0;
  return createStub((call) => {
    const index = creates;
    creates += 1;
    return reply?.(index, call) ?? jsonReply({ id: `task-${index}` });
  });
}

describe('submitVideo', () => {
  let world: GatewayWorld;
  let caller: MediaCaller;
  let providerId: string;
  let credentialId: string;

  function submit(
    stub: StubUpstream,
    body: Record<string, unknown> = { prompt: 'a calm lake at sunrise' },
    overrides: Partial<VideoRequest> = {},
  ) {
    return submitVideo({ caller, body, path: PATH, fetchImpl: stub.fetchImpl, ...overrides });
  }

  function paramsOf(job: MediaJobRow): Record<string, unknown> {
    return JSON.parse(job.params_json) as Record<string, unknown>;
  }

  beforeEach(() => {
    world = openWorld();
    caller = memberCaller();
    providerId = videoProviderAt(HOST.primary).id;
    credentialId = addCredential(providerId, 'a').id;
  });

  afterEach(() => {
    closeWorld(world);
  });

  describe('a successful submission', () => {
    it('writes_a_queued_job_for_the_task_the_upstream_accepted', async () => {
      const stub = createVideoStub();

      const job = await submit(
        stub,
        { prompt: 'a calm lake at sunrise', duration: 6 },
        { now: () => NOW },
      );

      expect(job).toMatchObject({
        capability_id: 'ai_video',
        provider_id: providerId,
        credential_id: credentialId,
        user_id: 'user-1',
        api_key_id: null,
        status: 'queued',
        phase: 'queued',
        upstream_task_id: 'task-0',
        model: 'doubao-seedance-2-0-260128',
        origin: 'api',
        attempts: 1,
        poll_count: 0,
        deadline_at: NOW + FIFTEEN_MINUTES,
        next_poll_at: NOW + 2000,
        error_code: null,
        asset_id: null,
      });
      expect(paramsOf(job)).toMatchObject({
        prompt: 'a calm lake at sunrise',
        duration: 6,
        resolution: '720p',
        aspectRatio: '16:9',
        mode: 'description',
      });
      expect(quotaUsed(caller, 'ai_video')).toBe(1);
      expect(stub.calls).toHaveLength(1);
    });

    it('sends_the_create_request_the_upstream_documents', async () => {
      const stub = createVideoStub();

      await submit(stub, { prompt: 'a calm lake', duration: 4, resolution: '480p' });

      const call = stub.calls[0];
      expect(call).toMatchObject({ method: 'POST', path: ARK_TASKS_PATH });
      expect(JSON.parse(call?.body ?? '{}')).toMatchObject({
        model: 'doubao-seedance-2-0-260128',
        duration: 4,
        resolution: '480p',
        ratio: '16:9',
        generate_audio: false,
        content: [{ type: 'text', text: 'a calm lake' }],
      });
    });

    it('writes_exactly_one_log_row_at_submission', async () => {
      const stub = createVideoStub();

      const job = await submit(stub);

      const rows = readLogRows();
      expect(rows).toHaveLength(1);
      expect(rows[0]).toMatchObject({
        protocol: 'media',
        capability: 'ai_video',
        status: 202,
        error: null,
        job_id: job.id,
        capability_provider_id: providerId,
        credential_id: credentialId,
        model: 'doubao-seedance-2-0-260128',
        user_id: 'user-1',
        input_tokens: null,
        output_tokens: null,
      });
    });

    it('charges_a_system_level_key_to_the_key_not_to_an_account', async () => {
      const stub = createVideoStub();
      const key = systemKeyCaller();

      const job = await submit(stub, undefined, { caller: key });

      expect(job).toMatchObject({ user_id: null, api_key_id: 'key-system-1' });
      expect(quotaUsed(key, 'ai_video')).toBe(1);
    });
  });

  describe('picture references (RV-10, AC-29)', () => {
    it('keeps_base64_out_of_params_json_and_records_where_each_picture_came_from', async () => {
      const source = await storeAssetFromBytes(pngOfSize(640, 480, 1024, 4), {
        owner: { userId: 'user-1', apiKeyId: null, isAdmin: false },
        origin: 'generated',
        declaredMime: 'image/png',
      });
      const inline = makeDataUri('image/png');
      const stub = createVideoStub();

      const job = await submit(stub, {
        prompt: 'zoom out slowly',
        mode: 'keyframe',
        firstFrameUrl: `/api/v1/media/assets/${source?.id}`,
        lastFrameUrl: inline,
      });

      const text = job.params_json;
      expect(text).not.toContain('base64');
      expect(text).not.toContain('data:');
      expect(paramsOf(job)).toMatchObject({
        firstFrame: { type: 'asset', id: source?.id },
        lastFrame: { type: 'inline', mime: 'image/png' },
      });
      const sent = JSON.parse(stub.calls[0]?.body ?? '{}') as {
        content: Array<{ image_url?: { url: string }; role?: string }>;
      };
      const frames = sent.content.filter((part) => part.image_url);
      expect(frames.map((frame) => frame.role)).toEqual(['first_frame', 'last_frame']);
      for (const frame of frames) expect(frame.image_url?.url).toMatch(/^data:image\/png;base64,/);
      // Neither the asset nor the inline picture caused a fetch: only the create call went out.
      expect(stub.calls).toHaveLength(1);
    });

    it('records_public_urls_of_a_reference_mode_request_as_urls', async () => {
      const stub = createVideoStub();

      const job = await submit(stub, {
        prompt: 'zoom out slowly',
        mode: 'reference',
        referenceImageUrls: ['https://example.com/a.png', 'https://example.com/b.png'],
      });

      expect(paramsOf(job).references).toEqual([
        { type: 'url', url: 'https://example.com/a.png' },
        { type: 'url', url: 'https://example.com/b.png' },
      ]);
    });

    it('keeps_params_json_within_8_kib_by_dropping_the_picture_list', async () => {
      const urls = Array.from(
        { length: 4 },
        (_value, index) => `https://example.com/${index}/${'x'.repeat(500)}.png`,
      );
      const stub = createVideoStub();

      const job = await submit(stub, {
        prompt: '湖'.repeat(1990),
        mode: 'reference',
        referenceImageUrls: urls,
      });

      expect(Buffer.byteLength(job.params_json)).toBeLessThanOrEqual(8 * 1024);
      expect(paramsOf(job)).toMatchObject({ mode: 'reference' });
      expect(paramsOf(job).references).toBeUndefined();
    });

    it("rejects_somebody_else's_asset_as_a_first_frame_before_anything_is_spent", async () => {
      const foreign = await storeAssetFromBytes(pngOfLength(1024, 5), {
        owner: { userId: 'someone-else', apiKeyId: null, isAdmin: false },
        origin: 'generated',
        declaredMime: 'image/png',
      });
      const stub = createVideoStub();

      const error = await failureOf(
        submit(stub, {
          prompt: 'zoom out slowly',
          mode: 'keyframe',
          firstFrameUrl: `/api/v1/media/assets/${foreign?.id}`,
        }),
      );

      expect(error).toMatchObject({ code: 'invalid_request', field: 'firstFrameUrl' });
      expect(stub.calls).toHaveLength(0);
      expect(quotaUsed(caller, 'ai_video')).toBe(0);
    });
  });

  describe('a frame the upstream would refuse (RW-9, AC-37)', () => {
    async function ownPicture(width: number, height: number, salt: number) {
      return storeAssetFromBytes(pngOfSize(width, height, 1024, salt), {
        owner: { userId: 'user-1', apiKeyId: null, isAdmin: false },
        origin: 'generated',
        declaredMime: 'image/png',
      });
    }

    it.each([
      ['firstFrameUrl', { mode: 'keyframe' }],
      ['lastFrameUrl', { mode: 'keyframe' }],
    ])('refuses_an_undersized_%s_before_anything_is_spent', async (field, extra) => {
      const tiny = await ownPicture(299, 299, 6);
      const stub = createVideoStub();

      const error = await failureOf(
        submit(stub, {
          prompt: 'zoom out slowly',
          ...extra,
          [field]: `/api/v1/media/assets/${tiny?.id}`,
        }),
      );

      expect(error).toMatchObject({ code: 'invalid_request', field, status: 400 });
      expect(stub.calls).toHaveLength(0);
      expect(quotaUsed(caller, 'ai_video')).toBe(0);
    });

    it('refuses_a_badly_proportioned_reference_and_names_its_index', async () => {
      const fine = await ownPicture(640, 480, 7);
      const stripe = await ownPicture(2000, 400, 8);
      const stub = createVideoStub();

      const error = await failureOf(
        submit(stub, {
          prompt: 'zoom out slowly',
          mode: 'reference',
          referenceImageUrls: [
            `/api/v1/media/assets/${fine?.id}`,
            `/api/v1/media/assets/${stripe?.id}`,
          ],
        }),
      );

      expect(error).toMatchObject({ field: 'referenceImageUrls[1]' });
      expect(stub.calls).toHaveLength(0);
    });
  });

  describe('a submission of unknown outcome', () => {
    it.each([
      ['a_504', () => textReply('gateway timeout', 504), 'HTTP 504'],
      ['a_502', () => textReply('bad gateway', 502), 'HTTP 502'],
      [
        'a_connection_reset',
        () => {
          throw networkError('ECONNRESET');
        },
        'no HTTP answer: fetch failed: ECONNRESET',
      ],
    ])('ends_as_an_already_failed_job_after_%s', async (_name, answer, detail) => {
      const stub = createVideoStub(answer);

      const job = await submit(stub, { prompt: 'a calm lake at sunrise' }, { now: () => NOW });

      expect(job).toMatchObject({
        status: 'failed',
        phase: null,
        error_code: 'submission_unknown',
        upstream_task_id: null,
        next_poll_at: null,
        finished_at: NOW,
        provider_id: providerId,
        credential_id: credentialId,
      });
      expect(stub.calls).toHaveLength(1);
      // The upstream may have started (and be billing) the task: the unit is not refunded.
      expect(quotaUsed(caller, 'ai_video')).toBe(1);
      expect(healthOf(credentialId)).toMatchObject({ health: 'unknown', failures: 0 });
      const rows = readLogRows();
      expect(rows).toHaveLength(1);
      expect(rows[0]).toMatchObject({ status: 202, error: 'submission_unknown', job_id: job.id });
      // The sentence behind the code: an answered call leads with its status, a transport
      // failure with `no HTTP answer`, so the operator needs no probe to tell them apart.
      expect(rows[0]?.error_detail).toContain(detail);
    });

    it('records_the_upstream_that_actually_received_the_request', async () => {
      const second = videoProviderAt(HOST.secondary, { name: 'Second' });
      const secondKey = addCredential(second.id, 'b');
      const stub = createVideoStub((_index, call) =>
        call.origin === HOST.primary
          ? textReply('overloaded', 503)
          : textReply('gateway timeout', 504),
      );

      const job = await submit(stub);

      expect(stub.calls.map((call) => call.origin)).toEqual([HOST.primary, HOST.secondary]);
      expect(job).toMatchObject({
        status: 'failed',
        error_code: 'submission_unknown',
        provider_id: second.id,
        credential_id: secondKey.id,
      });
    });

    it('never_produces_an_unknown_submission_when_the_connect_never_opened', async () => {
      // A connect-phase failure proves the paid request never left: the classifier says
      // `unreachable`, so no job row is written, the unit is refunded and the client gets a
      // retryable 502 instead of a dead-ended 202 with a failed job inside it.
      const stub = createVideoStub(() => {
        throw new TypeError('fetch failed', {
          cause: Object.assign(
            new AggregateError([
              Object.assign(new Error('connect ETIMEDOUT 180.184.47.154:443'), {
                code: 'ETIMEDOUT',
                syscall: 'connect',
              }),
              Object.assign(new Error('connect ENETUNREACH 2406:d440::2:443'), {
                code: 'ENETUNREACH',
                syscall: 'connect',
              }),
            ]),
            { code: 'ETIMEDOUT' },
          ),
        });
      });

      const error = await failureOf(
        submit(stub, { prompt: 'a calm lake at sunrise' }, { now: () => NOW }),
      );

      expect(error).toMatchObject({ failure: 'unreachable' });
      expect(countRows('media_jobs')).toBe(0);
      expect(quotaUsed(caller, 'ai_video')).toBe(0);
      const rows = readLogRows();
      expect(rows).toHaveLength(1);
      expect(rows[0]).toMatchObject({ status: 502, error: 'unreachable', job_id: null });
      expect(rows[0]?.capability_units).toBe(0);
      // F5': the transport evidence survives into the row, tied to no job but with the address.
      expect(rows[0]?.error_detail).toContain('no HTTP answer');
      expect(rows[0]?.error_detail).toContain('connect ETIMEDOUT 180.184.47.154:443');
    });

    it('is_never_polled', async () => {
      const stub = createVideoStub(() => textReply('gateway timeout', 504));

      const job = await submit(stub);

      expect(queryAll('SELECT id FROM media_jobs WHERE next_poll_at IS NOT NULL')).toEqual([]);
      expect(getJob(job.id)?.status).toBe('failed');
    });
  });

  describe('a failed submission', () => {
    it('refunds_the_quota_writes_no_job_and_logs_once', async () => {
      const stub = createVideoStub(() => sensitiveContentReply());

      const error = await failureOf(submit(stub));

      expect(error).toMatchObject({ failure: 'content_rejected' });
      expect(quotaUsed(caller, 'ai_video')).toBe(0);
      expect(countRows('media_jobs')).toBe(0);
      const rows = readLogRows();
      expect(rows).toHaveLength(1);
      expect(rows[0]).toMatchObject({ status: 422, error: 'content_rejected', job_id: null });
    });

    it('refuses_an_unusable_task_id_without_leaving_a_job_behind', async () => {
      const stub = createVideoStub(() => jsonReply({ id: 'not a valid id!' }));

      const error = await failureOf(submit(stub));

      expect(error).toMatchObject({ failure: 'invalid_provider_response' });
      expect(countRows('media_jobs')).toBe(0);
      expect(quotaUsed(caller, 'ai_video')).toBe(0);
    });

    it('rejects_keyframe_mode_without_a_first_frame_and_gives_the_unit_back', async () => {
      const stub = createVideoStub();

      const error = await failureOf(submit(stub, { prompt: 'a lake', mode: 'keyframe' }));

      expect(error).toMatchObject({ code: 'invalid_request', field: 'firstFrameUrl' });
      expect(stub.calls).toHaveLength(0);
      expect(quotaUsed(caller, 'ai_video')).toBe(0);
    });

    it('says_so_when_no_configured_upstream_can_serve_the_request', async () => {
      const stub = createVideoStub();
      // Only an upstream whose model has no 1080p tier is left in the pool.
      const fast = videoProviderAt(HOST.secondary, {
        name: 'Fast only',
        params: { defaultModel: 'doubao-seedance-2-0-fast-260128' },
      });
      addCredential(fast.id, 'f');
      disable(providerId);

      const error = await failureOf(submit(stub, { prompt: 'a lake', resolution: '1080p' }));

      expect(error).toMatchObject({ code: 'invalid_request' });
      expect((error as Error).message).toContain('no configured upstream');
      expect(stub.calls).toHaveLength(0);
    });

    it('refuses_a_disabled_capability_without_touching_the_upstream', async () => {
      setCapabilityEnabled('ai_video', false, 'test');
      const stub = createVideoStub();

      const error = await failureOf(submit(stub));

      expect(error).toMatchObject({ code: 'capability_disabled' });
      expect(stub.calls).toHaveLength(0);
    });
  });

  describe('concurrent submissions (RV-6, AC-5)', () => {
    it('admits_exactly_the_live_job_limit_when_the_upstream_answers_slowly', async () => {
      const limit = getMediaMaxLiveJobsPerCaller();
      const gate = createGate();
      const stub = createVideoStub(async () => {
        await gate.wait;
        return jsonReply({ id: `task-${stub.calls.length}` });
      });

      const everyOutcome = Promise.allSettled(
        Array.from({ length: limit + 2 }, (_value, index) =>
          submit(stub, { prompt: `lake number ${index}` }),
        ),
      );
      // Let every submission reach admission before the upstream answers any of them.
      await new Promise((resolve) => setTimeout(resolve, 20));
      gate.release();
      const settled = await everyOutcome;

      const admitted = settled.filter((entry) => entry.status === 'fulfilled');
      const refused = settled.filter((entry) => entry.status === 'rejected');
      expect(admitted).toHaveLength(limit);
      expect(refused).toHaveLength(2);
      for (const entry of refused) {
        expect((entry as PromiseRejectedResult).reason).toMatchObject({ code: 'too_many_jobs' });
      }
      expect(stub.calls).toHaveLength(limit);
      expect(countRows('media_jobs')).toBe(limit);
      expect(quotaUsed(caller, 'ai_video')).toBe(limit);
    });

    it('frees_the_submitting_mark_when_a_submission_is_refused_by_the_upstream', async () => {
      process.env.MEDIA_MAX_LIVE_JOBS_PER_CALLER = '1';
      const stub = createVideoStub((index) =>
        index === 0 ? sensitiveContentReply() : jsonReply({ id: 'task-ok' }),
      );

      await failureOf(submit(stub));
      const job = await submit(stub);

      expect(job.status).toBe('queued');
    });

    it('frees_the_submitting_mark_once_the_job_row_exists', async () => {
      process.env.MEDIA_MAX_LIVE_JOBS_PER_CALLER = '2';
      const stub = createVideoStub();

      const first = await submit(stub);
      const second = await submit(stub);
      const third = await failureOf(submit(stub));
      cancelJob(caller, first.id);
      const fourth = await submit(stub);

      // Only the two database rows counted: a leaked mark would have refused the second call.
      expect(second.status).toBe('queued');
      expect(third).toMatchObject({ code: 'too_many_jobs' });
      expect(fourth.status).toBe('queued');
      expect(countRows('media_jobs', "status = 'queued'")).toBe(2);
    });

    it('does_not_count_another_callers_jobs', async () => {
      process.env.MEDIA_MAX_LIVE_JOBS_PER_CALLER = '1';
      const stub = createVideoStub();

      await submit(stub);
      const other = await submit(stub, undefined, {
        caller: memberCaller({ userId: 'user-2', key: 'user:user-2' }),
      });

      expect(other.status).toBe('queued');
    });
  });
});

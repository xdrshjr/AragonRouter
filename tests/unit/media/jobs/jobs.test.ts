import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { execute, queryAll, queryOne } from '@/lib/db';
import { getAsset } from '@/lib/media/assets/repository';
import { storeAssetFromBytes } from '@/lib/media/assets/store';
import { deleteCapabilityCredential } from '@/lib/media/credentials/crud';
import { JobAlreadyFinishedError, MediaAssetNotFoundError } from '@/lib/media/errors';
import { CANCEL_NOTICE, readJobFor } from '@/lib/media/gateway';
import { submitVideo } from '@/lib/media/gateway/submit-video';
import { cancelJob } from '@/lib/media/jobs/cancel';
import * as jobsRepository from '@/lib/media/jobs/repository';
import {
  claimJob,
  expireOverdueJobs,
  getJob,
  insertJob,
  type NewJob,
} from '@/lib/media/jobs/repository';
import {
  runSchedulerBeat,
  startMediaJobScheduler,
  stopMediaJobScheduler,
} from '@/lib/media/jobs/scheduler';
import { pollBackoffMs, pollJobIfDue, type PollResult } from '@/lib/media/jobs/worker';
import type { MediaCaller, MediaJobRow } from '@/lib/media/types';
import { ADMIN_CONTEXT, addCredential, patchCredential } from '../pool-fixtures';
import { NOW, adminCaller, memberCaller, systemKeyCaller } from '../caller-fixtures';
import { buildMp4, listFiles, padTo, PUBLIC_LOOKUP, seedAsset } from '../assets/fixtures';
import {
  ARK_TASKS_PATH,
  CDN,
  HOST,
  bindToEmptyAirport,
  closeWorld,
  countRows,
  createGate,
  createStub,
  healthOf,
  jsonReply,
  mp4Reply,
  networkError,
  openWorld,
  quotaUsed,
  readLogRows,
  textReply,
  videoProviderAt,
  type GatewayWorld,
  type RecordedCall,
  type StubUpstream,
} from '../gateway/gateway-fixtures';

const RESULT_URL = `${CDN}/v/out.mp4`;
const FIFTEEN_MINUTES = 15 * 60_000;
const FIRST_POLL_AT = NOW + 2000;

/** Which credential a call carried (`keyFor(tag)` is `sk-test-<tag>-...`). */
function tagOf(call: RecordedCall): string {
  return /sk-test-(.+)-0123456789abcdef$/.exec(call.headers.authorization ?? '')?.[1] ?? 'none';
}

const isTaskStatusCall = (call: RecordedCall): boolean => call.path.startsWith(ARK_TASKS_PATH);

/** An upstream whose task status is `body` and whose CDN serves a small MP4. */
function createPollStub(
  status: (call: RecordedCall, index: number) => Response | Promise<Response>,
): StubUpstream {
  let polls = 0;
  return createStub((call) => {
    if (isTaskStatusCall(call)) {
      const index = polls;
      polls += 1;
      return status(call, index);
    }
    return mp4Reply();
  });
}

const statusReply = (body: Record<string, unknown>) => () => jsonReply(body);
const succeededReply = statusReply({ status: 'succeeded', content: { video_url: RESULT_URL } });

describe('video jobs', () => {
  let world: GatewayWorld;
  let providerId: string;
  let credentialA: string;

  function seedJob(overrides: Partial<NewJob> = {}): MediaJobRow {
    const id = insertJob({
      capabilityId: 'ai_video',
      providerId,
      credentialId: credentialA,
      userId: 'user-1',
      apiKeyId: null,
      upstreamTaskId: 'task-1',
      model: 'doubao-seedance-2-0-260128',
      paramsJson: JSON.stringify({ prompt: 'a calm lake at sunrise' }),
      deadlineAt: NOW + FIFTEEN_MINUTES,
      now: NOW,
      ...overrides,
    });
    const job = getJob(id);
    if (!job) throw new Error('fixture: the job was not written');
    return job;
  }

  function poll(job: MediaJobRow, stub: StubUpstream, at = FIRST_POLL_AT): Promise<PollResult> {
    return pollJobIfDue(job.id, {
      now: () => at,
      fetchImpl: stub.fetchImpl,
      lookup: PUBLIC_LOOKUP,
    });
  }

  function current(job: MediaJobRow): MediaJobRow {
    const row = getJob(job.id);
    if (!row) throw new Error(`fixture: job ${job.id} is gone`);
    return row;
  }

  beforeEach(() => {
    world = openWorld();
    providerId = videoProviderAt(HOST.primary).id;
    credentialA = addCredential(providerId, 'a').id;
    addCredential(providerId, 'b');
  });

  afterEach(() => {
    stopMediaJobScheduler();
    vi.unstubAllGlobals();
    closeWorld(world);
  });

  describe('the state table of §5.7.B', () => {
    it.each([
      ['queued', 'queued', 'queued'],
      ['running', 'running', 'generating'],
    ])('keeps_polling_a_%s_task', async (upstreamStatus, status, phase) => {
      const job = seedJob();
      const stub = createPollStub(statusReply({ status: upstreamStatus }));

      const result = await poll(job, stub);

      expect(result).toBe('progress');
      expect(current(job)).toMatchObject({
        status,
        phase,
        poll_count: 1,
        next_poll_at: FIRST_POLL_AT + 2000,
        last_polled_at: FIRST_POLL_AT,
        error_code: null,
        finished_at: null,
      });
    });

    it('downloads_the_result_and_completes_the_job_for_a_succeeded_task', async () => {
      const job = seedJob();
      let seenWhileDownloading: Pick<MediaJobRow, 'status' | 'phase'> | null = null;
      const stub = createStub((call) => {
        if (isTaskStatusCall(call)) return succeededReply();
        const row = getJob(job.id);
        seenWhileDownloading = { status: row?.status ?? 'queued', phase: row?.phase ?? null };
        return mp4Reply();
      });

      const result = await poll(job, stub);

      expect(result).toBe('succeeded');
      expect(seenWhileDownloading).toEqual({ status: 'running', phase: 'downloading' });
      const done = current(job);
      expect(done).toMatchObject({
        status: 'succeeded',
        phase: 'ready',
        finished_at: FIRST_POLL_AT,
      });
      const asset = getAsset(done.asset_id ?? '');
      expect(asset).toMatchObject({
        kind: 'video',
        mime: 'video/mp4',
        origin: 'generated',
        job_id: job.id,
        user_id: 'user-1',
        provider_id: providerId,
        capability_id: 'ai_video',
        title: 'a calm lake at sunrise',
      });
      expect(stub.calls.map((call) => call.origin)).toEqual([HOST.primary, CDN]);
      expect(listFiles(world.assetsRoot)).toHaveLength(1);
    });

    it('files_the_video_of_an_admin_test_job_as_a_throwaway_that_expires_in_a_day', async () => {
      const job = seedJob({ origin: 'admin_test' });

      await poll(job, createPollStub(succeededReply));

      const asset = getAsset(current(job).asset_id ?? '');
      expect(asset).toMatchObject({
        origin: 'admin_test',
        created_at: FIRST_POLL_AT,
        expires_at: FIRST_POLL_AT + 86_400_000,
      });
    });

    it('fails_a_succeeded_task_that_has_no_video_url', async () => {
      const job = seedJob();
      const stub = createPollStub(statusReply({ status: 'succeeded', content: {} }));

      const result = await poll(job, stub);

      expect(result).toBe('failed');
      expect(current(job)).toMatchObject({
        status: 'failed',
        error_code: 'invalid_provider_response',
        asset_id: null,
      });
      expect(stub.callsTo(CDN)).toHaveLength(0);
    });

    it.each(['failed', 'cancelled', 'canceled', 'error'])(
      'fails_the_job_when_the_upstream_reports_%s',
      async (upstreamStatus) => {
        const job = seedJob();
        const stub = createPollStub(
          statusReply({ status: upstreamStatus, error: { code: 'content_blocked' } }),
        );

        const result = await poll(job, stub);

        expect(result).toBe('failed');
        expect(current(job)).toMatchObject({
          status: 'failed',
          phase: null,
          error_code: 'upstream_generation_failed',
          error_message: 'the upstream task failed (content_blocked)',
          finished_at: FIRST_POLL_AT,
        });
      },
    );

    it.each(['expired', 'timeout'])('expires_the_job_on_%s', async (upstreamStatus) => {
      const job = seedJob();
      const stub = createPollStub(statusReply({ status: upstreamStatus }));

      const result = await poll(job, stub);

      expect(result).toBe('expired');
      expect(current(job)).toMatchObject({
        status: 'expired',
        error_code: 'upstream_task_expired',
      });
    });

    it('fails_a_garbled_status_answer_as_an_invalid_provider_response', async () => {
      const job = seedJob();
      const stub = createPollStub(statusReply({ status: 'dancing' }));

      expect(await poll(job, stub)).toBe('failed');
      expect(current(job).error_code).toBe('invalid_provider_response');
    });

    it('retries_a_failed_download_over_the_next_polls_and_fails_the_third_time', async () => {
      const job = seedJob();
      const stub = createStub((call) =>
        isTaskStatusCall(call) ? succeededReply() : textReply('storage hiccup', 500),
      );
      const rounds: Array<[number, PollResult]> = [];

      let at = FIRST_POLL_AT;
      for (let round = 0; round < 3; round += 1) {
        rounds.push([round, await poll(job, stub, at)]);
        at = Number(current(job).next_poll_at);
      }

      expect(rounds.map(([, result]) => result)).toEqual(['rescheduled', 'rescheduled', 'failed']);
      expect(current(job)).toMatchObject({
        status: 'failed',
        error_code: 'asset_download_failed',
        asset_id: null,
      });
      expect(stub.callsTo(CDN)).toHaveLength(3);
      expect(countRows('media_assets')).toBe(0);
    });

    it('fails_at_once_without_another_download_when_the_file_is_not_a_video', async () => {
      // Retrying would fetch the same page twice more (up to the size limit each time).
      const job = seedJob();
      const stub = createStub((call) =>
        isTaskStatusCall(call) ? succeededReply() : textReply('<!doctype html><p>nope</p>', 200),
      );

      const result = await poll(job, stub);

      expect(result).toBe('failed');
      expect(current(job)).toMatchObject({ status: 'failed', error_code: 'asset_download_failed' });
      expect(stub.callsTo(CDN)).toHaveLength(1);
    });

    it('keeps_the_cdn_host_and_status_out_of_the_error_a_member_reads', async () => {
      const job = seedJob();
      const stub = createStub((call) =>
        isTaskStatusCall(call) ? succeededReply() : textReply('storage hiccup', 500),
      );
      const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined);

      let at = FIRST_POLL_AT;
      for (let round = 0; round < 3; round += 1) {
        await poll(job, stub, at);
        at = Number(current(job).next_poll_at);
      }

      const message = String(current(job).error_message);
      expect(message).toBe('the generated file could not be downloaded from the provider; try again later');
      expect(message).not.toMatch(/HTTP|cdn/i);
      // The operator still gets the host and the status, in the log.
      expect(warn).toHaveBeenCalledWith(
        '[media] job download failed:',
        job.id,
        expect.stringContaining('HTTP 500'),
      );
    });

    it('stays_in_the_downloading_phase_between_failed_downloads', async () => {
      const job = seedJob();
      const stub = createStub((call) =>
        isTaskStatusCall(call) ? succeededReply() : textReply('storage hiccup', 500),
      );

      await poll(job, stub);

      expect(current(job)).toMatchObject({
        status: 'running',
        phase: 'downloading',
        attempts: 2,
        next_poll_at: FIRST_POLL_AT + 2000,
      });
    });

    it('expires_a_job_past_its_local_deadline_without_asking_the_upstream', async () => {
      const job = seedJob({ deadlineAt: NOW + 5000 });
      const stub = createPollStub(statusReply({ status: 'running' }));

      const result = await poll(job, stub, NOW + 5001);

      expect(result).toBe('expired');
      expect(current(job)).toMatchObject({
        status: 'expired',
        error_code: 'local_deadline_exceeded',
      });
      expect(stub.calls).toHaveLength(0);
    });

    it('expires_a_job_whose_upstream_was_deleted_in_the_meantime', async () => {
      const job = seedJob();
      execute('DELETE FROM capability_providers WHERE id = ?', [providerId]);
      const stub = createPollStub(statusReply({ status: 'running' }));

      expect(await poll(job, stub)).toBe('expired');
      expect(current(job).error_code).toBe('upstream_task_expired');
      expect(stub.calls).toHaveLength(0);
    });

    it('backs_off_by_doubling_up_to_thirty_seconds', () => {
      const delays = [0, 1, 2, 3, 4, 10, 50].map(pollBackoffMs);
      expect(delays).toEqual([2000, 4000, 8000, 16000, 30000, 30000, 30000]);
    });
  });

  describe('a poll that itself fails', () => {
    async function seedRunningJob(): Promise<MediaJobRow> {
      const job = seedJob();
      await poll(job, createPollStub(statusReply({ status: 'running' })));
      return current(job);
    }

    it.each([
      ['a_500', () => textReply('boom', 500)],
      ['a_503', () => textReply('overloaded', 503)],
      ['a_408', () => textReply('slow', 408)],
      [
        'a_network_error',
        () => {
          throw networkError('ECONNRESET');
        },
      ],
    ])('keeps_the_state_and_only_reschedules_after_%s', async (_name, answer) => {
      const before = await seedRunningJob();
      const at = Number(before.next_poll_at);
      const stub = createPollStub(answer);

      const result = await poll(before, stub, at);

      expect(result).toBe('rescheduled');
      expect(current(before)).toMatchObject({
        status: 'running',
        phase: 'generating',
        error_code: null,
        error_message: null,
        finished_at: null,
        deadline_at: before.deadline_at,
        poll_count: before.poll_count + 1,
        next_poll_at: at + pollBackoffMs(before.poll_count),
      });
    });

    it('waits_for_the_upstreams_retry_after_when_it_is_longer_than_the_backoff', async () => {
      const before = await seedRunningJob();
      const at = Number(before.next_poll_at);
      const stub = createPollStub(() => textReply('slow down', 429, { 'retry-after': '60' }));

      const result = await poll(before, stub, at);

      expect(result).toBe('rescheduled');
      expect(current(before)).toMatchObject({ status: 'running', error_code: null });
      expect(Number(current(before).next_poll_at)).toBe(at + 60_000);
    });

    it.each([401, 403])('tries_the_next_credential_after_a_%i', async (status) => {
      const job = seedJob();
      const stub = createPollStub((call) =>
        tagOf(call) === 'a' ? textReply('revoked', status) : jsonReply({ status: 'running' }),
      );

      const result = await poll(job, stub);

      expect(result).toBe('progress');
      expect(stub.calls.map(tagOf)).toEqual(['a', 'b']);
      expect(current(job).status).toBe('running');
    });

    it('treats_a_pool_that_rejects_every_key_as_a_transient_failure', async () => {
      const job = seedJob();
      const stub = createPollStub(() => textReply('revoked', 401));

      const result = await poll(job, stub);

      expect(result).toBe('rescheduled');
      expect(current(job)).toMatchObject({ status: 'queued', error_code: null });
      expect(stub.calls.map(tagOf)).toEqual(['a', 'b']);
    });

    it('expires_the_job_only_when_every_credential_says_the_task_does_not_exist', async () => {
      const job = seedJob();
      const stub = createPollStub(() => textReply('no such task', 404));

      const result = await poll(job, stub);

      expect(result).toBe('expired');
      expect(current(job)).toMatchObject({
        status: 'expired',
        error_code: 'upstream_task_expired',
      });
      expect(stub.calls.map(tagOf)).toEqual(['a', 'b']);
      // "Not under this key" is nobody's fault: nothing was booked against the keys.
      expect(healthOf(credentialA)).toMatchObject({ health: 'unknown', failures: 0 });
    });

    it('finds_a_task_that_lives_under_another_credential_of_the_same_upstream', async () => {
      const job = seedJob();
      const stub = createPollStub((call) =>
        tagOf(call) === 'a' ? textReply('no such task', 404) : jsonReply({ status: 'running' }),
      );

      expect(await poll(job, stub)).toBe('progress');
      expect(current(job).status).toBe('running');
    });

    it('does_not_expire_the_job_when_a_404_is_followed_by_an_outage', async () => {
      const job = seedJob();
      const stub = createPollStub((call) =>
        tagOf(call) === 'a' ? textReply('no such task', 404) : textReply('overloaded', 503),
      );

      expect(await poll(job, stub)).toBe('rescheduled');
      expect(current(job).status).toBe('queued');
    });

    it.each([
      ['is_throttled', 429, 'slow down'],
      ['is_rejected', 401, 'bad key'],
    ])(
      'does_not_expire_the_job_when_the_submitting_credential_%s_and_another_says_404',
      async (_label, status, body) => {
        // The only key that can see the task could not answer; the next one's "no such task"
        // is not proof the paid video is gone.
        const job = seedJob();
        const stub = createPollStub((call) =>
          tagOf(call) === 'a' ? textReply(body, status) : textReply('no such task', 404),
        );

        const result = await poll(job, stub);

        expect(result).toBe('rescheduled');
        expect(current(job).status).toBe('queued');
        expect(current(job).error_code).toBeNull();
        expect(stub.calls.map(tagOf)).toEqual(['a', 'b']);
      },
    );

    it('prefers_the_submitting_credential_even_when_it_has_been_disabled', async () => {
      const job = seedJob();
      patchCredential(credentialA, { enabled: 0 });
      const stub = createPollStub(statusReply({ status: 'running' }));

      await poll(job, stub);

      expect(stub.calls.map(tagOf)).toEqual(['a']);
    });

    it('moves_on_to_the_pool_when_the_submitting_credential_was_deleted', async () => {
      const job = seedJob();
      deleteCapabilityCredential(providerId, credentialA, ADMIN_CONTEXT);
      const stub = createPollStub(statusReply({ status: 'running' }));

      expect(await poll(job, stub)).toBe('progress');
      expect(stub.calls.map(tagOf)).toEqual(['b']);
    });

    it('polls_through_the_upstreams_egress_plan_and_never_directly', async () => {
      const job = seedJob();
      bindToEmptyAirport(providerId, false);
      const stub = createPollStub(statusReply({ status: 'running' }));

      const result = await poll(job, stub);

      expect(result).toBe('rescheduled');
      expect(stub.calls).toHaveLength(0);
      expect(healthOf(credentialA).failures).toBe(0);
    });

    it('downloads_through_the_upstreams_egress_plan_and_never_directly', async () => {
      const job = seedJob();
      const stub = createPollStub(() => {
        // The binding changes between the poll and the download.
        bindToEmptyAirport(providerId, false);
        return jsonReply({ status: 'succeeded', content: { video_url: RESULT_URL } });
      });

      const result = await poll(job, stub);

      expect(result).toBe('rescheduled');
      expect(stub.callsTo(CDN)).toHaveLength(0);
    });
  });

  describe('claiming a job', () => {
    it('lets_exactly_one_caller_win_and_pushes_the_job_behind_its_lease', () => {
      const job = seedJob();
      const lease = 180_000;

      const first = claimJob(job.id, FIRST_POLL_AT, lease);
      const second = claimJob(job.id, FIRST_POLL_AT, lease);

      expect(first).toBe(true);
      expect(second).toBe(false);
      expect(current(job).next_poll_at).toBe(FIRST_POLL_AT + lease);
    });

    it('lets_the_lease_expire_so_another_worker_can_take_over', () => {
      const job = seedJob();
      claimJob(job.id, FIRST_POLL_AT, 180_000);

      expect(claimJob(job.id, FIRST_POLL_AT + 179_999, 180_000)).toBe(false);
      expect(claimJob(job.id, FIRST_POLL_AT + 180_000, 180_000)).toBe(true);
    });

    it('does_not_claim_a_job_that_is_not_due_or_already_finished', () => {
      const early = seedJob();
      const finished = seedJob({ upstreamTaskId: 'task-2' });
      cancelJob(adminCaller(), finished.id, NOW);

      expect(claimJob(early.id, NOW + 1999, 1000)).toBe(false);
      expect(claimJob(finished.id, FIRST_POLL_AT, 1000)).toBe(false);
    });

    it('polls_once_when_two_callers_ask_at_the_same_moment', async () => {
      const job = seedJob();
      const stub = createPollStub(statusReply({ status: 'running' }));

      const results = await Promise.all([poll(job, stub), poll(job, stub)]);

      expect([...results].sort()).toEqual(['not_due', 'progress']);
      expect(stub.calls).toHaveLength(1);
    });

    it('leaves_a_finished_job_alone', async () => {
      const job = seedJob();
      cancelJob(adminCaller(), job.id, NOW);
      const stub = createPollStub(statusReply({ status: 'running' }));

      expect(await poll(job, stub)).toBe('finished_elsewhere');
      expect(stub.calls).toHaveLength(0);
    });
  });

  describe('completion against cancellation (RV-5)', () => {
    it('lets_a_cancel_that_arrives_during_the_download_win_and_leaves_nothing_behind', async () => {
      const job = seedJob();
      const gate = createGate();
      const stub = createStub(async (call) => {
        if (isTaskStatusCall(call)) return succeededReply();
        await gate.wait;
        return mp4Reply();
      });

      const polling = poll(job, stub);
      await vi.waitFor(() => expect(stub.callsTo(CDN)).toHaveLength(1));
      expect(current(job)).toMatchObject({ status: 'running', phase: 'downloading' });
      cancelJob(memberCaller(), job.id, FIRST_POLL_AT);
      gate.release();
      const result = await polling;

      expect(result).toBe('cancel_won');
      expect(current(job)).toMatchObject({ status: 'cancelled', asset_id: null });
      expect(countRows('media_assets')).toBe(0);
      expect(listFiles(world.assetsRoot)).toEqual([]);
    });

    it('keeps_a_file_another_account_owns_when_a_late_completion_rolls_back', async () => {
      const job = seedJob();
      const gate = createGate();
      const sameBytes = padTo(buildMp4(), 512, 0);
      const keeper = await storeAssetFromBytes(sameBytes, {
        owner: { userId: 'user-2', apiKeyId: null, isAdmin: false },
        origin: 'generated',
        declaredMime: 'video/mp4',
      });
      const stub = createStub(async (call) => {
        if (isTaskStatusCall(call)) return succeededReply();
        await gate.wait;
        return mp4Reply(0);
      });

      const polling = poll(job, stub);
      await vi.waitFor(() => expect(stub.callsTo(CDN)).toHaveLength(1));
      cancelJob(memberCaller(), job.id, FIRST_POLL_AT);
      gate.release();
      await polling;

      expect(getAsset(keeper?.id ?? '')).not.toBeNull();
      expect(listFiles(world.assetsRoot)).toHaveLength(1);
    });

    it('lets_a_cancel_that_arrives_during_the_poll_win_before_any_download_starts', async () => {
      const job = seedJob();
      const gate = createGate();
      const stub = createStub(async (call) => {
        if (!isTaskStatusCall(call)) return mp4Reply();
        await gate.wait;
        return succeededReply();
      });

      const polling = poll(job, stub);
      await vi.waitFor(() => expect(stub.calls).toHaveLength(1));
      cancelJob(memberCaller(), job.id, FIRST_POLL_AT);
      gate.release();
      const result = await polling;

      expect(result).toBe('cancel_won');
      expect(current(job).status).toBe('cancelled');
      expect(stub.callsTo(CDN)).toHaveLength(0);
    });

    it('answers_409_to_a_cancel_that_arrives_after_the_completion', async () => {
      const job = seedJob();
      await poll(job, createPollStub(succeededReply));

      expect(() => cancelJob(memberCaller(), job.id, FIRST_POLL_AT + 1)).toThrow(
        JobAlreadyFinishedError,
      );
      expect(current(job).status).toBe('succeeded');
      expect(getAsset(current(job).asset_id ?? '')).not.toBeNull();
    });
  });

  describe('cancelling', () => {
    it('cancels_a_live_job_of_the_caller_and_stops_polling_it', async () => {
      const job = seedJob();

      const cancelled = cancelJob(memberCaller(), job.id, FIRST_POLL_AT);

      expect(cancelled).toMatchObject({
        status: 'cancelled',
        phase: null,
        error_code: null,
        finished_at: FIRST_POLL_AT,
      });
      const stub = createPollStub(statusReply({ status: 'running' }));
      expect(await poll(job, stub)).toBe('finished_elsewhere');
      expect(stub.calls).toHaveLength(0);
    });

    it("answers_not_found_for_somebody_else's_job_and_for_a_job_that_does_not_exist", () => {
      const job = seedJob();
      const stranger = memberCaller({ userId: 'user-2', key: 'user:user-2' });

      expect(() => cancelJob(stranger, job.id)).toThrow(MediaAssetNotFoundError);
      expect(() => cancelJob(memberCaller(), 'no-such-job')).toThrow(MediaAssetNotFoundError);
      expect(current(job).status).toBe('queued');
    });

    it('answers_job_already_finished_for_every_terminal_state', () => {
      for (const status of ['succeeded', 'failed', 'expired', 'cancelled']) {
        const job = seedJob();
        execute('UPDATE media_jobs SET status = ? WHERE id = ?', [status, job.id]);
        expect(() => cancelJob(memberCaller(), job.id)).toThrow(JobAlreadyFinishedError);
        expect(current(job).status).toBe(status);
      }
    });

    it('lets_an_administrator_cancel_anybodys_job', () => {
      const job = seedJob();

      expect(cancelJob(adminCaller(), job.id).status).toBe('cancelled');
    });

    it('lets_a_system_key_cancel_its_own_job_but_not_a_members', () => {
      const own = seedJob({ userId: null, apiKeyId: 'key-system-1' });
      const members = seedJob({ upstreamTaskId: 'task-2' });
      const key = systemKeyCaller();

      expect(cancelJob(key, own.id).status).toBe('cancelled');
      expect(() => cancelJob(key, members.id)).toThrow(MediaAssetNotFoundError);
      const another = systemKeyCaller('key-system-2');
      expect(() => cancelJob(another, own.id)).toThrow(MediaAssetNotFoundError);
    });

    it('does_not_refund_the_quota_and_never_touches_the_upstream', async () => {
      const caller = memberCaller();
      const stub = createStub(() => jsonReply({ id: 'task-9' }));
      const submitted = await submitVideo({
        caller,
        body: { prompt: 'a calm lake at sunrise' },
        path: '/api/v1/media/videos/generations',
        fetchImpl: stub.fetchImpl,
      });

      cancelJob(caller, submitted.id);

      expect(quotaUsed(caller, 'ai_video')).toBe(1);
      expect(stub.calls).toHaveLength(1);
    });

    it('carries_the_notice_that_the_upstream_keeps_billing', () => {
      expect(CANCEL_NOTICE).toMatch(/still billed/);
    });
  });

  describe('expiring overdue jobs (L-9)', () => {
    it('expires_jobs_nobody_asked_about_a_bounded_batch_at_a_time', () => {
      for (let index = 0; index < 60; index += 1) {
        seedJob({ deadlineAt: NOW - 1, upstreamTaskId: `late-${index}` });
      }
      const fresh = seedJob({ upstreamTaskId: 'fresh' });
      const finished = seedJob({ deadlineAt: NOW - 1, upstreamTaskId: 'done' });
      execute("UPDATE media_jobs SET status = 'succeeded' WHERE id = ?", [finished.id]);

      const first = expireOverdueJobs(NOW, 50);
      const second = expireOverdueJobs(NOW, 50);
      const third = expireOverdueJobs(NOW, 50);

      expect([first, second, third]).toEqual([50, 10, 0]);
      expect(countRows('media_jobs', "status = 'expired'")).toBe(60);
      expect(current(fresh).status).toBe('queued');
      expect(current(finished).status).toBe('succeeded');
      const sample = queryAll<MediaJobRow>(
        "SELECT * FROM media_jobs WHERE status = 'expired' LIMIT 1",
      )[0];
      expect(sample).toMatchObject({
        error_code: 'local_deadline_exceeded',
        phase: null,
        finished_at: NOW,
      });
    });

    it('does_not_expire_a_job_that_is_exactly_on_its_deadline', () => {
      const job = seedJob({ deadlineAt: NOW });

      expect(expireOverdueJobs(NOW)).toBe(0);
      expect(current(job).status).toBe('queued');
    });
  });

  describe('the scheduler', () => {
    function stubGlobalFetch(stub: StubUpstream): void {
      vi.stubGlobal('fetch', stub.fetchImpl);
    }

    /** A job whose first poll is already due on the real clock. */
    function seedDueJob(upstreamTaskId = 'task-1'): MediaJobRow {
      const now = Date.now();
      return seedJob({ now: now - 10_000, deadlineAt: now + FIFTEEN_MINUTES, upstreamTaskId });
    }

    it('drives_a_job_to_success_in_one_beat', async () => {
      const job = seedDueJob();
      const stub = createPollStub(succeededReply);
      stubGlobalFetch(stub);

      await runSchedulerBeat(Date.now());

      expect(current(job)).toMatchObject({ status: 'succeeded', phase: 'ready' });
      expect(getAsset(current(job).asset_id ?? '')?.kind).toBe('video');
    });

    it('expires_an_overdue_job_nobody_polls_before_it_polls_anything', async () => {
      const now = Date.now();
      const late = seedJob({ now: now - 60_000, deadlineAt: now - 1, upstreamTaskId: 'late' });
      execute('UPDATE media_jobs SET next_poll_at = ? WHERE id = ?', [now + 3_600_000, late.id]);
      const stub = createPollStub(statusReply({ status: 'running' }));
      stubGlobalFetch(stub);

      await runSchedulerBeat(now);

      expect(current(late)).toMatchObject({
        status: 'expired',
        error_code: 'local_deadline_exceeded',
      });
      expect(stub.calls).toHaveLength(0);
    });

    it('polls_at_most_four_due_jobs_per_beat', async () => {
      for (let index = 0; index < 6; index += 1) seedDueJob(`task-${index}`);
      const stub = createPollStub(statusReply({ status: 'running' }));
      stubGlobalFetch(stub);

      await runSchedulerBeat(Date.now());

      expect(stub.calls).toHaveLength(4);
    });

    it('survives_a_job_whose_poll_blows_up_and_still_polls_the_others', async () => {
      const broken = seedDueJob('task-broken');
      const healthy = seedDueJob('task-healthy');
      execute("UPDATE media_jobs SET upstream_task_id = 'bad id!' WHERE id = ?", [broken.id]);
      const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
      const stub = createPollStub(statusReply({ status: 'running' }));
      stubGlobalFetch(stub);

      await runSchedulerBeat(Date.now());

      expect(current(healthy).status).toBe('running');
      expect(warn).toHaveBeenCalled();
    });

    it('finishes_the_hourly_clean_up_before_the_beat_ends', async () => {
      const longAgo = NOW;
      const stored = await storeAssetFromBytes(padTo(buildMp4(), 256, 9), {
        owner: { userId: 'user-1', apiKeyId: null, isAdmin: false },
        origin: 'generated',
        declaredMime: 'video/mp4',
        now: longAgo,
      });
      execute('UPDATE media_assets SET deleted_at = ? WHERE id = ?', [longAgo, stored?.id ?? '']);
      expect(listFiles(world.assetsRoot)).toHaveLength(1);

      await runSchedulerBeat(Date.now() + 3_600_000 * 2);

      expect(getAsset(stored?.id ?? '')).toBeNull();
      expect(listFiles(world.assetsRoot)).toEqual([]);
    });

    it('reports_a_failing_clean_up_step_instead_of_leaving_an_unhandled_rejection', async () => {
      // A stored path that climbs out of the asset root makes the purge throw, not just skip.
      seedAsset({ storage_path: '../escape.png', deleted_at: NOW, user_id: 'user-1' });
      const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined);

      await runSchedulerBeat(Date.now() + 3_600_000 * 4);
      await new Promise((resolve) => setTimeout(resolve, 20));

      expect(warn).toHaveBeenCalledWith(
        expect.stringContaining('housekeeping step "purge assets" failed'),
        expect.anything(),
      );
    });

    it('does_not_start_when_jobs_are_switched_off', () => {
      process.env.MEDIA_JOBS = 'off';

      expect(startMediaJobScheduler()).toBe(false);
    });

    it('keeps_its_timer_chain_when_reading_the_next_delay_fails', () => {
      // `running` would stay true with no timer armed, and nothing could restart it.
      vi.useFakeTimers();
      try {
        vi.spyOn(jobsRepository, 'hasLiveJobs').mockImplementationOnce(() => {
          throw new Error('database hiccup');
        });
        const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined);

        expect(() => startMediaJobScheduler()).not.toThrow();

        expect(vi.getTimerCount()).toBe(1);
        expect(warn).toHaveBeenCalledWith(
          expect.stringContaining('could not read the scheduler state'),
          expect.any(Error),
        );
      } finally {
        stopMediaJobScheduler();
        vi.useRealTimers();
      }
    });

    it('starts_once_per_process', () => {
      expect(startMediaJobScheduler()).toBe(true);
      expect(startMediaJobScheduler()).toBe(false);
      stopMediaJobScheduler();
      expect(startMediaJobScheduler()).toBe(true);
    });
  });

  describe('reading a job', () => {
    it('returns_the_current_row_at_once_and_nudges_a_due_job_in_the_background', async () => {
      const now = Date.now();
      const job = seedJob({ now: now - 10_000, deadlineAt: now + FIFTEEN_MINUTES });
      const stub = createPollStub(statusReply({ status: 'running' }));
      vi.stubGlobal('fetch', stub.fetchImpl);

      const read = readJobFor(memberCaller(), job.id);

      expect(read.job.status).toBe('queued');
      expect(read.asset).toBeNull();
      await vi.waitFor(() => expect(stub.calls).toHaveLength(1));
    });

    it('does_not_nudge_a_due_job_on_a_standby_host_running_with_jobs_off', async () => {
      process.env.MEDIA_JOBS = 'off';
      const now = Date.now();
      const job = seedJob({ now: now - 10_000, deadlineAt: now + FIFTEEN_MINUTES });
      const stub = createPollStub(statusReply({ status: 'running' }));
      vi.stubGlobal('fetch', stub.fetchImpl);

      const read = readJobFor(memberCaller(), job.id);
      await new Promise((resolve) => setTimeout(resolve, 20));

      expect(read.job.id).toBe(job.id);
      expect(stub.calls).toHaveLength(0);
    });

    it('does_not_nudge_a_job_that_is_not_due_yet', async () => {
      const job = seedJob({ now: Date.now() + 60_000, deadlineAt: Date.now() + FIFTEEN_MINUTES });
      const stub = createPollStub(statusReply({ status: 'running' }));
      vi.stubGlobal('fetch', stub.fetchImpl);

      readJobFor(memberCaller(), job.id);
      await new Promise((resolve) => setTimeout(resolve, 20));

      expect(stub.calls).toHaveLength(0);
    });

    it('answers_not_found_to_a_stranger', () => {
      const job = seedJob();
      const stranger: MediaCaller = memberCaller({ userId: 'user-2', key: 'user:user-2' });

      expect(() => readJobFor(stranger, job.id)).toThrow(MediaAssetNotFoundError);
    });

    it('returns_the_asset_of_a_finished_job_unless_deleted_or_expired', async () => {
      const job = seedJob();
      await poll(job, createPollStub(succeededReply));
      const sql = 'SELECT expires_at FROM media_assets WHERE job_id = ?';
      const expiresAt = Number(queryOne<{ expires_at: number }>(sql, [job.id])?.expires_at);
      vi.useFakeTimers({ toFake: ['Date'] }); // the read uses the real clock, the fixtures NOW

      vi.setSystemTime(expiresAt - 1);
      expect(readJobFor(memberCaller(), job.id).asset?.kind).toBe('video');
      vi.setSystemTime(expiresAt); // a dead link until the hourly purge, so none is handed out
      expect(readJobFor(memberCaller(), job.id).asset).toBeNull();
      vi.setSystemTime(NOW);
      execute('UPDATE media_assets SET deleted_at = ? WHERE job_id = ?', [NOW, job.id]);
      expect(readJobFor(memberCaller(), job.id).asset).toBeNull();
      vi.useRealTimers();
    });
  });

  describe('the log', () => {
    it('writes_no_second_row_when_a_job_finishes', async () => {
      const caller = memberCaller();
      const stub = createStub((call) => {
        if (call.method === 'POST') return jsonReply({ id: 'task-9' });
        return call.path.startsWith(ARK_TASKS_PATH) ? succeededReply() : mp4Reply();
      });
      const submitted = await submitVideo({
        caller,
        body: { prompt: 'a calm lake at sunrise' },
        path: '/api/v1/media/videos/generations',
        fetchImpl: stub.fetchImpl,
      });
      expect(readLogRows()).toHaveLength(1);

      const result = await pollJobIfDue(submitted.id, {
        now: () => Number(submitted.next_poll_at),
        fetchImpl: stub.fetchImpl,
        lookup: PUBLIC_LOOKUP,
      });

      expect(result).toBe('succeeded');
      expect(readLogRows()).toHaveLength(1);
    });
  });
});

import { describe, expect, it, vi } from 'vitest';
import * as capabilityJobCancelRoute from '@/app/api/admin/capability-jobs/[id]/cancel/route';
import * as clientCapabilitiesRoute from '@/app/api/v1/capabilities/route';
import * as cancelRoute from '@/app/api/v1/media/jobs/[id]/cancel/route';
import * as jobRoute from '@/app/api/v1/media/jobs/[id]/route';
import * as videosRoute from '@/app/api/v1/media/videos/generations/route';
import { queryOne } from '@/lib/db';
import { runSchedulerBeat } from '@/lib/media/jobs/scheduler';
import type { CapabilityClientDto, JobDto } from '@/lib/media/view-types';
import {
  createMember,
  freezeClock,
  provisionUpstream,
  send,
  testUpstream,
  useMediaWorld,
  type Actor,
  type Reply,
} from './media-harness';

/**
 * The corners of the video job state machine (spec 5.7.B, RV-5, RV-6, L-9) with a real
 * scheduler beat, a real stub and a frozen `Date`: a job nobody asks about still expires, an
 * upstream failure and a broken download end in the right error code, a due job read by a
 * client is polled by exactly one caller, and a race of submissions admits exactly the limit.
 */

const world = useMediaWorld();

const VIDEO_PATH = '/api/v1/media/videos/generations';
const STEP_MS = 31_000;
const DEADLINE_PADDING_MS = 16 * 60_000;

function submit(as: Actor, prompt = 'a calm lake'): Promise<Reply> {
  return send(videosRoute.POST, 'POST', VIDEO_PATH, { as, body: { prompt, duration: 5 } });
}

async function submitJob(as: Actor, prompt?: string): Promise<JobDto> {
  const reply = await submit(as, prompt);
  expect(reply.status, reply.text).toBe(202);
  return reply.data<{ job: JobDto }>().job;
}

async function readJob(as: Actor, id: string): Promise<JobDto> {
  const reply = await send(jobRoute.GET, 'GET', `/api/v1/media/jobs/${id}`, {
    as,
    params: { id },
  });
  expect(reply.status, reply.text).toBe(200);
  return reply.data<{ job: JobDto }>().job;
}

async function readVideoUsed(as: Actor): Promise<number> {
  const reply = await send(clientCapabilitiesRoute.GET, 'GET', '/api/v1/capabilities', { as });
  const found = reply.data<CapabilityClientDto[]>().find((entry) => entry.id === 'ai_video');
  return found?.quota.used ?? -1;
}

/** Beat until the job leaves the live states (bounded, so a stuck job fails the test). */
async function beatUntilFinished(
  clock: { advance: (milliseconds: number) => void },
  as: Actor,
  id: string,
  limit = 8,
): Promise<JobDto> {
  for (let beat = 0; beat < limit; beat += 1) {
    clock.advance(STEP_MS);
    await runSchedulerBeat();
    const job = await readJob(as, id);
    if (job.status !== 'queued' && job.status !== 'running') return job;
  }
  throw new Error(`job ${id} was still live after ${limit} beats`);
}

describe('a job nobody asks about (L-9)', () => {
  it('expires_past_its_deadline_on_a_beat_without_asking_the_upstream', async () => {
    await provisionUpstream(world, 'video');
    const member = await createMember('ursula');
    const clock = freezeClock();
    const job = await submitJob(member.apiKey);

    clock.advance(DEADLINE_PADDING_MS);
    await runSchedulerBeat();

    expect(await readJob(member.apiKey, job.id)).toMatchObject({
      status: 'expired',
      error: { code: 'local_deadline_exceeded' },
    });
    expect(world.stub.requestsTo('ark-video-poll')).toHaveLength(0);
    const late = await send(cancelRoute.POST, 'POST', `/api/v1/media/jobs/${job.id}/cancel`, {
      as: member.apiKey,
      params: { id: job.id },
    });
    expect([late.status, late.errorCode()]).toEqual([409, 'job_already_finished']);
  });
});

describe('what the upstream says about its own task', () => {
  it('fails_the_job_with_the_upstream_code_and_hides_its_words_from_the_member', async () => {
    await provisionUpstream(world, 'video');
    const member = await createMember('fay');
    const clock = freezeClock();
    const job = await submitJob(member.apiKey);
    world.stub.fault('ark-video-poll', {
      status: 200,
      body: {
        id: 'task-1',
        status: 'failed',
        error: { code: 'PolicyViolation', message: 'internal-detail-9' },
      },
      times: 1,
    });

    clock.advance(3_000);
    await runSchedulerBeat();

    const failed = await readJob(member.apiKey, job.id);
    expect(failed).toMatchObject({
      status: 'failed',
      error: { code: 'upstream_generation_failed' },
    });
    expect(JSON.stringify(failed)).not.toContain('internal-detail-9');
    // A failed generation is not refunded: the upstream did the work (and billed it).
    expect(await readVideoUsed(member.apiKey)).toBe(1);
  });

  it('retries_a_broken_download_on_later_polls_and_succeeds_on_the_next_attempt', async () => {
    await provisionUpstream(world, 'video');
    const member = await createMember('dora');
    const clock = freezeClock();
    const job = await submitJob(member.apiKey);
    world.stub.fault('cdn', { status: 500, times: 1 });

    const finished = await beatUntilFinished(clock, member.apiKey, job.id);

    expect(finished).toMatchObject({ status: 'succeeded', phase: 'ready' });
    expect(world.stub.requestsTo('cdn')).toHaveLength(2);
  });

  it('gives_up_with_asset_download_failed_after_the_third_failed_download', async () => {
    await provisionUpstream(world, 'video');
    const member = await createMember('gus');
    const clock = freezeClock();
    const job = await submitJob(member.apiKey);
    world.stub.fault('cdn', { status: 500 });

    const finished = await beatUntilFinished(clock, member.apiKey, job.id);

    expect(finished).toMatchObject({ status: 'failed', error: { code: 'asset_download_failed' } });
    expect(finished.asset).toBeNull();
    expect(world.stub.requestsTo('cdn')).toHaveLength(3);
  });
});

describe('the live test of a video upstream (spec 5.10, AC-27)', () => {
  it('creates_an_admin_test_job_that_the_scheduler_finishes_like_any_other', async () => {
    const provider = await provisionUpstream(world, 'video');
    const clock = freezeClock();

    const live = await testUpstream(world, provider.id, { mode: 'live', confirmBilled: true });

    expect(live.status, live.text).toBe(200);
    const jobId = live.data<{ preview: { jobId: string } }>().preview.jobId;
    expect(jobId).toEqual(expect.any(String));
    const created = world.stub.requestsTo('ark-video-create')[0]?.body;
    // The fixed minimal sample: short and small, so a test costs as little as it can.
    expect(created).toMatchObject({ duration: 4, resolution: '480p' });
    const row = queryOne<{ origin: string; user_id: string | null }>(
      'SELECT origin, user_id FROM media_jobs WHERE id = ?',
      [jobId],
    );
    expect(row?.origin).toBe('admin_test');
    expect(row?.user_id).toEqual(expect.any(String));
    const finished = await beatUntilFinished(clock, world.admin, jobId);
    expect(finished.status).toBe('succeeded');
    expect(finished.asset).toMatchObject({ kind: 'video', origin: 'admin_test' });
  });
});

describe('who polls and who is admitted', () => {
  it('lets_one_poller_win_when_several_clients_read_a_due_job_at_once', async () => {
    await provisionUpstream(world, 'video');
    const member = await createMember('pablo');
    const clock = freezeClock();
    const job = await submitJob(member.apiKey);
    clock.advance(3_000);

    // A read nudges the job only on a host that polls: a standby runs MEDIA_JOBS=off (IM-24).
    const previousMode = process.env.MEDIA_JOBS;
    process.env.MEDIA_JOBS = 'on';
    try {
      // Each read answers with the current row at once and nudges the job in the background.
      const reads = await Promise.all(
        [1, 2, 3].map(() => readJob(member.apiKey, job.id)),
      );

      expect(reads.every((read) => read.status === 'queued')).toBe(true);
      await vi.waitFor(() => expect(world.stub.requestsTo('ark-video-poll')).toHaveLength(1), {
        timeout: 3_000,
      });
      // Nobody else polled behind the winner's back, and the job moved on exactly one step.
      await new Promise((resolve) => setTimeout(resolve, 150));
      expect(world.stub.requestsTo('ark-video-poll')).toHaveLength(1);
    } finally {
      if (previousMode === undefined) delete process.env.MEDIA_JOBS;
      else process.env.MEDIA_JOBS = previousMode;
    }
  });

  it('does_not_nudge_a_due_job_on_a_read_when_the_host_does_not_poll', async () => {
    await provisionUpstream(world, 'video');
    const member = await createMember('quinn');
    const clock = freezeClock();
    const job = await submitJob(member.apiKey);
    clock.advance(3_000);

    const read = await readJob(member.apiKey, job.id);
    await new Promise((resolve) => setTimeout(resolve, 150));

    expect(read.status).toBe('queued');
    expect(world.stub.requestsTo('ark-video-poll')).toHaveLength(0);
  });

  it('admits_exactly_the_live_job_limit_when_submissions_race_the_create_call', async () => {
    await provisionUpstream(world, 'video');
    const member = await createMember('rita');
    const parked = world.stub.hold('ark-video-create');

    // Five submissions at once; the create call takes as long as the test says. The job row
    // does not exist yet, so only the in-process "being submitted" count can stop the race.
    const attempts = Array.from({ length: 5 }, () => submit(member.apiKey));
    await parked.arrived;
    await vi.waitFor(() => expect(world.stub.requestsTo('ark-video-create')).toHaveLength(3), {
      timeout: 3_000,
    });
    parked.release();
    const replies = await Promise.all(attempts);

    const statuses = replies.map((reply) => reply.status).sort();
    expect(statuses).toEqual([202, 202, 202, 429, 429]);
    const refused = replies.filter((reply) => reply.status === 429);
    expect(refused.every((reply) => reply.errorCode() === 'too_many_jobs')).toBe(true);
    expect(world.stub.requestsTo('ark-video-create')).toHaveLength(3);
    // The refused ones consumed nothing.
    expect(await readVideoUsed(member.apiKey)).toBe(3);
  });

  it('lets_an_administrator_cancel_a_members_job', async () => {
    await provisionUpstream(world, 'video');
    const member = await createMember('mabel');
    const job = await submitJob(member.apiKey);

    const cancelled = await send(
      capabilityJobCancelRoute.POST,
      'POST',
      `/api/admin/capability-jobs/${job.id}/cancel`,
      { as: world.admin, params: { id: job.id } },
    );

    expect(cancelled.status, cancelled.text).toBe(202);
    expect(cancelled.data<{ upstreamStillRunning: boolean }>().upstreamStillRunning).toBe(true);
    expect((await readJob(member.apiKey, job.id)).status).toBe('cancelled');
  });
});

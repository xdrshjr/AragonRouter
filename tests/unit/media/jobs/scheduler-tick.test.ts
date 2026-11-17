import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { insertJob } from '@/lib/media/jobs/repository';
import { SLOW_BEAT_MS, runSchedulerBeat } from '@/lib/media/jobs/scheduler';
import { addCredential } from '../pool-fixtures';
import {
  HOST,
  closeWorld,
  createStub,
  jsonReply,
  openWorld,
  videoProviderAt,
  type GatewayWorld,
} from '../gateway/gateway-fixtures';

/**
 * AC-38 (RW-10): a beat that took over a minute is logged, so the day downloads start to hold
 * the scheduler up is visible. The schedule itself is untouched. The clock is injected: the
 * beat is real, only the measurement of its duration is scripted.
 */

const FIFTEEN_MINUTES = 15 * 60_000;

/** A clock that reads `first` at the start of a beat and `first + tookMs` at its end. */
function clockOf(first: number, tookMs: number): () => number {
  const readings = [first, first + tookMs];
  return () => readings.shift() ?? first + tookMs;
}

describe('the scheduler beat measure', () => {
  let world: GatewayWorld;
  let providerId: string;
  let credentialId: string;
  let warn: ReturnType<typeof vi.spyOn>;

  function seedDueJob(upstreamTaskId: string): void {
    const now = Date.now();
    insertJob({
      capabilityId: 'ai_video',
      providerId,
      credentialId,
      userId: 'user-1',
      apiKeyId: null,
      upstreamTaskId,
      model: 'doubao-seedance-2-0-260128',
      paramsJson: JSON.stringify({ prompt: 'a calm lake at sunrise' }),
      deadlineAt: now + FIFTEEN_MINUTES,
      now: now - 10_000,
    });
  }

  beforeEach(() => {
    world = openWorld();
    providerId = videoProviderAt(HOST.primary).id;
    credentialId = addCredential(providerId, 'a').id;
    vi.stubGlobal('fetch', createStub(() => jsonReply({ status: 'running' })).fetchImpl);
    warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    closeWorld(world);
  });

  function slowBeatWarnings(): string[] {
    return warn.mock.calls.map((call) => String(call[0])).filter((text) => text.includes('tick took'));
  }

  it('warns_exactly_once_with_the_duration_and_the_job_count_when_a_beat_exceeds_a_minute', async () => {
    seedDueJob('task-1');
    seedDueJob('task-2');

    await runSchedulerBeat(Date.now(), clockOf(1_000, SLOW_BEAT_MS + 1));

    expect(slowBeatWarnings()).toEqual([
      `[media-jobs] tick took ${SLOW_BEAT_MS + 1} ms (2 jobs)`,
    ]);
  });

  it('stays_quiet_for_a_beat_of_exactly_a_minute_and_for_a_quick_one', async () => {
    seedDueJob('task-1');

    await runSchedulerBeat(Date.now(), clockOf(0, SLOW_BEAT_MS));
    await runSchedulerBeat(Date.now(), clockOf(0, 250));

    expect(slowBeatWarnings()).toEqual([]);
  });

  it('counts_zero_jobs_for_a_slow_beat_that_only_did_clean_up_work', async () => {
    await runSchedulerBeat(Date.now(), clockOf(0, SLOW_BEAT_MS * 2));

    expect(slowBeatWarnings()).toEqual([`[media-jobs] tick took ${SLOW_BEAT_MS * 2} ms (0 jobs)`]);
  });

  it('polls_the_due_jobs_as_before_whatever_the_measure_says', async () => {
    seedDueJob('task-1');
    const fetchSpy = vi.fn(createStub(() => jsonReply({ status: 'running' })).fetchImpl);
    vi.stubGlobal('fetch', fetchSpy);

    await runSchedulerBeat(Date.now(), clockOf(0, SLOW_BEAT_MS + 5_000));

    expect(fetchSpy).toHaveBeenCalledTimes(1);
  });
});

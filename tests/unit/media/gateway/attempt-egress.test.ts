import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { queryAll } from '@/lib/db';
import { createAirport } from '@/lib/egress/airports/crud';
import { putProviderEgress } from '@/lib/egress/binding';
import { resetNodeAgents } from '@/lib/egress/dialer/agent';
import { createNode } from '@/lib/egress/nodes/crud';
import { getImageAdapter } from '@/lib/media/adapters/registry';
import type { ImageGenerationOutput } from '@/lib/media/adapters/types';
import { CapabilityRequestError } from '@/lib/media/errors';
import { runAttempts, type RunAttemptsInput } from '@/lib/media/gateway/attempt';
import { planCandidates } from '@/lib/media/gateway/candidates';
import { submitVideo } from '@/lib/media/gateway/submit-video';
import type { MediaCaller } from '@/lib/media/types';
import { addCredential } from '../pool-fixtures';
import { memberCaller } from '../caller-fixtures';
import {
  settle,
  startStubEgress,
  waitUntil,
  type StubEgress,
  type TunnelBehaviour,
} from '../../egress-stub';
import {
  closeWorld,
  healthOf,
  imageProviderAt,
  openWorld,
  quotaUsed,
  readLogRows,
  videoProviderAt,
  type GatewayWorld,
} from './gateway-fixtures';

/**
 * RW-2 / AC-32: a paid POST that was already written to a node is never sent again.
 *
 * The egress layer is real, not mocked: two `CONNECT` proxies (the nodes) in front of two
 * HTTP servers (the upstream instances), reached through the same dialer production uses.
 * A mock would assert the very thing under test back at itself. What each case proves is
 * counted at the wire: how many `CONNECT`s the proxies saw and how many complete requests
 * each upstream received.
 */

const IMAGE_ANSWER = JSON.stringify({ data: [{ url: 'https://93.184.216.34/out/generated.png' }] });
const VIDEO_PATH = '/api/v1/media/videos/generations';

let world: GatewayWorld;
let egress: StubEgress | null = null;
let credentials: string[];

/** Two upstream instances, two http nodes and a binding that forbids a direct fallback. */
async function openEgress(
  script: (dial: number) => TunnelBehaviour,
  options: {
    reply?: 'hang';
    video?: boolean;
    timeoutMs?: number;
  } = {},
): Promise<StubEgress> {
  egress = await startStubEgress({
    reply: ({ path }) => {
      if (options.reply === 'hang') return 'hang';
      return path.includes('/contents/generations/tasks')
        ? { status: 200, body: JSON.stringify({ id: 'task-1' }) }
        : { status: 200, body: IMAGE_ANSWER };
    },
    script,
    proxyCount: 2,
    upstreamCount: 2,
  });
  process.env.MEDIA_ALLOW_PRIVATE_UPSTREAM = 'on';
  const airport = createAirport({
    name: 'Stub airport',
    subscriptionUrl: 'https://sub.example.invalid/link?token=fake',
  });
  egress.proxies.forEach((proxy, index) => {
    createNode({
      airportId: airport.id,
      raw: { name: `stub-${index}`, protocol: 'http', server: '127.0.0.1', port: proxy.port },
    });
  });
  const makeProvider = options.video ? videoProviderAt : imageProviderAt;
  credentials = egress.upstreams.map((upstream, index) => {
    const provider = makeProvider(`http://127.0.0.1:${upstream.port}`, {
      name: `Upstream ${index}`,
      ...(options.timeoutMs ? { timeoutMs: options.timeoutMs } : {}),
    });
    putProviderEgress(
      { kind: 'capability', id: provider.id },
      { mode: 'airport', airportIds: [airport.id], allowDirectFallback: false },
    );
    return addCredential(provider.id, `k${index}`).id;
  });
  return egress;
}

function runImage(extra: Partial<RunAttemptsInput<ImageGenerationOutput>> = {}) {
  const plan = planCandidates({
    capabilityId: 'ai_image',
    raw: { prompt: 'a red apple on a white table' },
    now: Date.now(),
    adapterFor: getImageAdapter,
  });
  return runAttempts<ImageGenerationOutput>({
    candidates: plan.providers,
    call: plan.call,
    idempotent: false,
    ...extra,
  });
}

async function failureOf(promise: Promise<unknown>): Promise<unknown> {
  try {
    await promise;
  } catch (error) {
    return error;
  }
  throw new Error('expected the call to fail');
}

/** Failures booked against the nodes, summed: a node failure is recorded as usual. */
function nodeFailures(): number {
  return queryAll<{ failure_count: number }>('SELECT failure_count FROM airport_nodes').reduce(
    (total, row) => total + Number(row.failure_count),
    0,
  );
}

/** Nothing the egress did may leak onto the credential: an egress failure is not its fault. */
function expectCredentialsUntouched(): void {
  for (const id of credentials) {
    expect(healthOf(id)).toMatchObject({ health: 'unknown', failures: 0 });
  }
}

beforeEach(() => {
  world = openWorld();
});

afterEach(async () => {
  await egress?.close();
  egress = null;
  resetNodeAgents();
  closeWorld(world);
});

describe('a paid call whose request was written to a node (AC-32)', () => {
  it('is_never_sent_again_through_another_node_or_to_another_upstream', async () => {
    const stub = await openEgress(() => 'cut-after-request');

    const error = await failureOf(runImage());
    await waitUntil(() => stub.upstreams[0]?.requests.length === 1);
    await settle();

    expect(error).toBeInstanceOf(CapabilityRequestError);
    expect(error).toMatchObject({ failure: 'submission_unknown' });
    // One tunnel in total: not the second node, and not the second upstream instance.
    expect(stub.dials).toEqual(['cut-after-request']);
    expect(stub.upstreams.map((upstream) => upstream.requests.length)).toEqual([1, 0]);
    expectCredentialsUntouched();
    expect(nodeFailures()).toBe(1);
  });

  it('ends_as_submission_unknown_when_the_upstream_goes_silent_after_the_write', async () => {
    const stub = await openEgress(() => 'tunnel', { reply: 'hang', timeoutMs: 1000 });

    const error = await failureOf(runImage());
    await settle();

    expect(error).toMatchObject({ failure: 'submission_unknown' });
    expect(stub.dials).toEqual(['tunnel']);
    expect(stub.upstreams.map((upstream) => upstream.requests.length)).toEqual([1, 0]);
    // No node assertion here: the call's own deadline and the dialer's idle timeout are both
    // `timeoutMs`, and whichever fires first decides whether the node is booked. What matters
    // is that neither one resends the request.
    expectCredentialsUntouched();
  });

  it('moves_to_the_next_node_when_the_tunnel_failed_before_anything_was_written', async () => {
    const stub = await openEgress((dial) => (dial === 0 ? 'refuse' : 'tunnel'));

    const won = await runImage();

    expect(won.output).toEqual({ url: 'https://93.184.216.34/out/generated.png' });
    expect(won.nodeAttempts).toBe(2);
    expect(stub.dials).toEqual(['refuse', 'tunnel']);
    // The refused tunnel never carried the request: the upstream saw it exactly once.
    expect(stub.upstreams.map((upstream) => upstream.requests.length)).toEqual([1, 0]);
    expect(nodeFailures()).toBe(1);
    expect(healthOf(credentials[0] as string).health).toBe('ok');
  });

  it('is_repeated_through_the_next_node_for_a_read_that_may_safely_be_asked_again', async () => {
    const stub = await openEgress((dial) => (dial === 0 ? 'cut-after-request' : 'tunnel'));

    const won = await runImage({ idempotent: true });

    expect(won.output).toEqual({ url: 'https://93.184.216.34/out/generated.png' });
    expect(stub.dials).toEqual(['cut-after-request', 'tunnel']);
    expect(stub.upstreams[0]?.requests).toHaveLength(2);
    expect(nodeFailures()).toBe(1);
  });
});

describe('a video submission whose request was written to a node (AC-32 ④)', () => {
  let caller: MediaCaller;

  beforeEach(() => {
    caller = memberCaller();
  });

  it('ends_as_a_failed_job_of_unknown_outcome_after_one_tunnel_and_one_request', async () => {
    const stub = await openEgress(() => 'cut-after-request', { video: true });

    const job = await submitVideo({
      caller,
      body: { prompt: 'a calm lake at sunrise' },
      path: VIDEO_PATH,
    });
    await waitUntil(() => stub.upstreams[0]?.requests.length === 1);
    await settle();

    expect(job).toMatchObject({
      status: 'failed',
      error_code: 'submission_unknown',
      upstream_task_id: null,
      next_poll_at: null,
    });
    expect(stub.dials).toEqual(['cut-after-request']);
    expect(stub.upstreams.map((upstream) => upstream.requests.length)).toEqual([1, 0]);
    // The upstream may have started the task and be billing it: the unit is not refunded.
    expect(quotaUsed(caller, 'ai_video')).toBe(1);
    expect(readLogRows()).toEqual([
      expect.objectContaining({ status: 202, error: 'submission_unknown', job_id: job.id }),
    ]);
    expect(queryAll('SELECT id FROM media_jobs WHERE next_poll_at IS NOT NULL')).toEqual([]);
  });
});

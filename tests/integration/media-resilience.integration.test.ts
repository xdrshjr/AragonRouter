import { describe, expect, it } from 'vitest';
import * as airportsRoute from '@/app/api/admin/airports/route';
import * as egressRoute from '@/app/api/admin/capability-providers/[id]/egress/route';
import * as providerRoute from '@/app/api/admin/capability-providers/[id]/route';
import * as mediaAssetsRoute from '@/app/api/admin/media-assets/route';
import * as clientCapabilitiesRoute from '@/app/api/v1/capabilities/route';
import * as speechRoute from '@/app/api/v1/media/audio/speech/route';
import * as imagesRoute from '@/app/api/v1/media/images/generations/route';
import * as jobRoute from '@/app/api/v1/media/jobs/[id]/route';
import * as imageSearchRoute from '@/app/api/v1/media/search/images/route';
import * as videosRoute from '@/app/api/v1/media/videos/generations/route';
import { execute } from '@/lib/db';
import { runSchedulerBeat } from '@/lib/media/jobs/scheduler';
import type {
  AssetAdminDto,
  CapabilityClientDto,
  JobDto,
  LiveTestResultDto,
  ProbeResultDto,
  ProviderDto,
} from '@/lib/media/view-types';
import {
  WRONG_STUB_KEY,
  addKey,
  createMember,
  createUpstream,
  freezeClock,
  listCredentials,
  provisionUpstream,
  readLogRows,
  send,
  testUpstream,
  useMediaWorld,
  type Actor,
  type Reply,
  type UpstreamKind,
} from './media-harness';
import { STUB_KEYS, startMediaStub } from './media-stub-upstream.mjs';
import type { MediaStub } from './media-stub-upstream.mjs';

/**
 * AC-15 (the seven probe answers), AC-13 (an empty airport never falls back to a direct call;
 * a stalled upstream is cut off and frees its slot), AC-24 (a paid POST is never repeated
 * after a 502; a read is) and the multi-upstream failover of spec 5.5, against real sockets.
 */

const world = useMediaWorld({ env: { MEDIA_MAX_INFLIGHT_PER_CALLER: '1' } });

const IMAGE_PATH = '/api/v1/media/images/generations';

function generate(as: Actor, body: Record<string, unknown> = { prompt: 'a cat' }): Promise<Reply> {
  return send(imagesRoute.POST, 'POST', IMAGE_PATH, { as, body });
}

async function readUsed(as: Actor, id: string): Promise<number> {
  const reply = await send(clientCapabilitiesRoute.GET, 'GET', '/api/v1/capabilities', { as });
  return reply.data<CapabilityClientDto[]>().find((entry) => entry.id === id)?.quota.used ?? -1;
}

/** A second stub for the duration of one test. */
async function withStub<T>(run: (stub: MediaStub) => Promise<T>): Promise<T> {
  const stub = await startMediaStub({ enforceAuth: true });
  try {
    return await run(stub);
  } finally {
    await stub.stop();
  }
}

/** The base URL of a port nothing listens on any more. */
async function deadBaseUrl(): Promise<string> {
  return withStub(async (stub) => stub.baseUrl);
}

/* ------------------------------------------------------------------ the seven probe answers */

/** What a case changes about the upstream it probes. */
interface ProbeSetup {
  baseUrl?: string;
  key?: string;
}

interface ProbeCase {
  outcome: ProbeResultDto['outcome'];
  /** Health of the credential afterwards: only a verdict about the key itself moves it. */
  health: string;
  /** Scripts the stub (or names a different key / dead address) before the probe runs. */
  prepare: (stub: MediaStub) => Promise<ProbeSetup> | ProbeSetup;
}

const PROBE_CASES: ProbeCase[] = [
  { outcome: 'ok', health: 'ok', prepare: () => ({}) },
  { outcome: 'invalid_credentials', health: 'invalid', prepare: () => ({ key: WRONG_STUB_KEY }) },
  {
    outcome: 'not_entitled',
    health: 'unknown',
    prepare: (stub) => {
      stub.fault('ark-images', { status: 403 });
      return {};
    },
  },
  {
    outcome: 'rate_limited',
    health: 'rate_limited',
    prepare: (stub) => {
      stub.fault('ark-images', { status: 429, headers: { 'retry-after': '17' } });
      return {};
    },
  },
  {
    outcome: 'upstream_error',
    health: 'unknown',
    prepare: (stub) => {
      stub.fault('ark-images', { status: 500 });
      return {};
    },
  },
  {
    outcome: 'unreachable',
    health: 'unknown',
    prepare: async () => ({ baseUrl: await deadBaseUrl() }),
  },
  { outcome: 'unverifiable', health: 'error', prepare: () => ({}) },
];

describe('the probe has exactly seven answers (spec 4.8, AC-15)', () => {
  it.each(PROBE_CASES)('reports $outcome and books only what it learned', async (probeCase) => {
    const setup = await probeCase.prepare(world.stub);
    const provider = await createUpstream(world, 'image', { baseUrl: setup.baseUrl });
    await addKey(world, provider.id, setup.key ?? STUB_KEYS.ark, 'probed');
    if (probeCase.outcome === 'unverifiable') {
      // A row that cannot be decrypted (a rotated ENCRYPTION_KEY, a corrupt backup).
      execute("UPDATE capability_credentials SET key_enc = 'not-a-sealed-value'");
    }

    const reply = await testUpstream(world, provider.id, { mode: 'probe' });

    expect(reply.status, reply.text).toBe(200);
    const result = reply.data<ProbeResultDto>();
    expect(result.outcome).toBe(probeCase.outcome);
    expect(result.reason).toEqual(expect.any(String));
    const [credential] = await listCredentials(world, provider.id);
    expect(credential).toMatchObject({
      health: probeCase.health,
      lastCheckOutcome: probeCase.outcome,
    });
    // The result is also the upstream's "last test", which feeds its readiness.
    const stored = await send(
      providerRoute.GET,
      'GET',
      `/api/admin/capability-providers/${provider.id}`,
      { as: world.admin, params: { id: provider.id } },
    );
    expect(stored.data<ProviderDto>().lastTest?.outcome).toBe(probeCase.outcome);
  });

  it('proves_a_speech_key_by_synthesising_and_reads_an_unentitled_resource', async () => {
    const provider = await provisionUpstream(world, 'speech');

    const good = await testUpstream(world, provider.id, { mode: 'probe' });
    expect(good.data<ProbeResultDto>().outcome).toBe('ok');
    expect(world.stub.requestsTo('tts')).toHaveLength(1);

    world.stub.fault('tts', {
      status: 200,
      body: { code: 45000000, message: 'resource ID is mismatched with speaker related resource' },
    });
    const refused = await testUpstream(world, provider.id, { mode: 'probe' });
    expect(refused.status).toBe(200);
    expect(refused.data<ProbeResultDto>().outcome).toBe('not_entitled');
    const [credential] = await listCredentials(world, provider.id);
    // Not entitled says nothing against the key itself: it stays healthy.
    expect(credential?.health).toBe('ok');
  });
});

describe('the probe throttle (spec 5.10)', () => {
  it('refuses_a_second_probe_of_one_key_with_retry_after_and_asks_upstream_once', async () => {
    const provider = await provisionUpstream(world, 'image');
    process.env.MEDIA_PROBE_THROTTLE_MS = '60000';

    try {
      const first = await testUpstream(world, provider.id, { mode: 'probe' });
      const second = await testUpstream(world, provider.id, { mode: 'probe' });

      expect(first.status).toBe(200);
      expect([second.status, second.errorCode()]).toEqual([429, 'probe_throttled']);
      expect(Number(second.headers.get('retry-after'))).toBeGreaterThan(0);
      expect(world.stub.requestsTo('ark-images')).toHaveLength(1);
    } finally {
      process.env.MEDIA_PROBE_THROTTLE_MS = '0';
    }
  });
});

/* ------------------------------------------------------------------ egress */

async function bindEmptyAirport(
  providerId: string,
  options: { allowDirectFallback: boolean },
): Promise<void> {
  const airport = await send(airportsRoute.POST, 'POST', '/api/admin/airports', {
    as: world.admin,
    body: { name: 'Empty airport', subscriptionUrl: 'https://sub.example.invalid/x?token=t' },
  });
  expect(airport.status, airport.text).toBe(201);
  const airportId = airport.data<{ airport: { id: string } }>().airport.id;
  const bound = await send(egressRoute.PUT, 'PUT', '/x', {
    as: world.admin,
    params: { id: providerId },
    body: { mode: 'airport', airportIds: [airportId], strategy: 'failover', ...options },
  });
  expect(bound.status, bound.text).toBe(200);
}

describe('an empty airport never becomes a direct call (spec 5.12, AC-13)', () => {
  it('answers_503_egress_unavailable_and_the_stub_sees_zero_requests', async () => {
    const provider = await provisionUpstream(world, 'image');
    const member = await createMember('egon');
    await bindEmptyAirport(provider.id, { allowDirectFallback: false });

    const reply = await generate(member.apiKey);

    expect([reply.status, reply.errorCode()]).toEqual([503, 'egress_unavailable']);
    expect(world.stub.state.requests).toHaveLength(0);
    const [row] = readLogRows('ai_image');
    expect(row).toMatchObject({ status: 503, error: 'egress_unavailable' });
    expect(await readUsed(member.apiKey, 'ai_image')).toBe(0);
    // The tunnel failing is not the key's fault.
    expect((await listCredentials(world, provider.id))[0]?.health).toBe('unknown');

    // The probe and the live test leave from the same plan, so they stop there as well.
    const probe = await testUpstream(world, provider.id, { mode: 'probe' });
    expect(probe.data<ProbeResultDto>().outcome).toBe('unreachable');
    const live = await testUpstream(world, provider.id, { mode: 'live', confirmBilled: true });
    expect(live.data<LiveTestResultDto>()).toMatchObject({ ok: false, outcome: 'unreachable' });
    expect(world.stub.state.requests).toHaveLength(0);
  });

  it('goes_direct_only_when_the_administrator_allowed_the_fallback', async () => {
    const provider = await provisionUpstream(world, 'image');
    const member = await createMember('fiona');
    await bindEmptyAirport(provider.id, { allowDirectFallback: true });

    const reply = await generate(member.apiKey);

    expect(reply.status, reply.text).toBe(200);
    expect(world.stub.requestsTo('ark-images')).toHaveLength(1);
  });

  it('polls_a_job_through_the_same_plan_and_resumes_when_the_binding_is_lifted', async () => {
    const provider = await provisionUpstream(world, 'video');
    const member = await createMember('ellis');
    const clock = freezeClock();
    const submitted = await send(videosRoute.POST, 'POST', '/api/v1/media/videos/generations', {
      as: member.apiKey,
      body: { prompt: 'a calm lake', duration: 5 },
    });
    expect(submitted.status, submitted.text).toBe(202);
    const job = submitted.data<{ job: JobDto }>().job;
    await bindEmptyAirport(provider.id, { allowDirectFallback: false });

    clock.advance(3_000);
    await runSchedulerBeat();

    // The poll could not leave: nothing reached the upstream and the job is just later.
    expect(world.stub.requestsTo('ark-video-poll')).toHaveLength(0);
    const waiting = await send(jobRoute.GET, 'GET', `/api/v1/media/jobs/${job.id}`, {
      as: member.apiKey,
      params: { id: job.id },
    });
    expect(waiting.data<{ job: JobDto }>().job).toMatchObject({ status: 'queued', error: null });

    const lifted = await send(egressRoute.PUT, 'PUT', '/x', {
      as: world.admin,
      params: { id: provider.id },
      body: { mode: 'direct' },
    });
    expect(lifted.status, lifted.text).toBe(200);
    clock.advance(31_000);
    await runSchedulerBeat();
    expect(world.stub.requestsTo('ark-video-poll')).toHaveLength(1);
  });
});

/* ------------------------------------------------------------------ stalled upstreams */

describe('an upstream that sends headers and never a body (RV-3, AC-13)', () => {
  it('ends_within_the_timeout_frees_the_slot_keeps_the_unit_spent_and_never_retries', async () => {
    const provider = await createUpstream(world, 'image', { timeoutMs: 1000 });
    await addKey(world, provider.id, STUB_KEYS.ark, 'one');
    await addKey(world, provider.id, STUB_KEYS.ark.replace('0001', '0002'), 'two');
    const member = await createMember('tobias');
    world.stub.fault('ark-images', { hang: 'after-headers', times: 1 });

    const startedAt = Date.now();
    const stalled = await generate(member.apiKey);
    const elapsed = Date.now() - startedAt;

    // A paid POST that may have reached the upstream is never repeated on another key.
    expect([stalled.status, stalled.errorCode()]).toEqual([502, 'upstream_unavailable']);
    expect(elapsed).toBeGreaterThanOrEqual(900);
    expect(elapsed).toBeLessThan(5_000);
    expect(world.stub.requestsTo('ark-images')).toHaveLength(1);
    // The upstream may be generating (and billing) the picture: the unit is not given back
    // (IM-18), or a hung connection would turn into a free paid call.
    expect(await readUsed(member.apiKey, 'ai_image')).toBe(1);
    const keys = await listCredentials(world, provider.id);
    expect(keys.map((key) => key.health)).toEqual(['unknown', 'unknown']);
    // One slot per caller: if the stalled call still held it, this would be too_many_inflight.
    const next = await generate(member.apiKey);
    expect(next.status, next.text).toBe(200);
  });

  it('bounds_a_probe_by_the_same_timeout_and_calls_it_unreachable', async () => {
    const provider = await createUpstream(world, 'image', { timeoutMs: 1000 });
    await addKey(world, provider.id, STUB_KEYS.ark);
    world.stub.fault('ark-images', { hang: 'after-headers', times: 1 });

    const startedAt = Date.now();
    const probe = await testUpstream(world, provider.id, { mode: 'probe' });

    expect(probe.data<ProbeResultDto>().outcome).toBe('unreachable');
    expect(Date.now() - startedAt).toBeLessThan(5_000);
  });

  it('records_an_unknown_video_submission_as_a_failed_job_without_retry_or_refund', async () => {
    const provider = await createUpstream(world, 'video', { timeoutMs: 1000 });
    await addKey(world, provider.id, STUB_KEYS.ark);
    const member = await createMember('vera');
    world.stub.fault('ark-video-create', { hang: 'after-headers', times: 1 });

    const reply = await send(videosRoute.POST, 'POST', '/api/v1/media/videos/generations', {
      as: member.apiKey,
      body: { prompt: 'a calm lake', duration: 5 },
    });

    expect(reply.status, reply.text).toBe(202);
    expect(reply.data<{ job: JobDto }>().job).toMatchObject({
      status: 'failed',
      error: { code: 'submission_unknown' },
    });
    expect(world.stub.requestsTo('ark-video-create')).toHaveLength(1);
    // The upstream may be billing a task we have no id for, so the unit stays spent.
    expect(await readUsed(member.apiKey, 'ai_video')).toBe(1);
    expect(readLogRows('ai_video')[0]).toMatchObject({ status: 202, error: 'submission_unknown' });
  });
});

/* ------------------------------------------------------------------ failover */

async function assetProviderIds(): Promise<string[]> {
  const reply = await send(mediaAssetsRoute.GET, 'GET', '/api/admin/media-assets', {
    as: world.admin,
  });
  return reply.data<AssetAdminDto[]>().map((asset) => asset.providerId ?? '');
}

/** Two upstreams of one kind in failover order: the world's stub first, `second` behind it. */
async function provisionPair(
  kind: UpstreamKind,
  second: MediaStub,
): Promise<{ first: ProviderDto; backup: ProviderDto }> {
  const first = await provisionUpstream(world, kind, { name: 'primary-upstream' });
  const backup = await provisionUpstream(world, kind, {
    name: 'backup-upstream',
    baseUrl: second.baseUrl,
  });
  return { first, backup };
}

describe('several upstreams for one capability (spec 5.5)', () => {
  it('serves_from_the_second_upstream_after_a_500_and_counts_both_attempts', async () => {
    await withStub(async (second) => {
      const { first, backup } = await provisionPair('image', second);
      const member = await createMember('fabian');
      world.stub.fault('ark-images', { status: 500 });

      const reply = await generate(member.apiKey);

      expect(reply.status, reply.text).toBe(200);
      expect(world.stub.requestsTo('ark-images')).toHaveLength(1);
      expect(second.requestsTo('ark-images')).toHaveLength(1);
      expect(await assetProviderIds()).toEqual([backup.id]);
      // The member learns nothing about which upstream served; the log keeps the count.
      expect(reply.text).not.toContain('backup-upstream');
      const [row] = readLogRows('ai_image');
      expect(row).toMatchObject({ status: 200, attempts: 2, credential_attempts: 2 });
      expect((await listCredentials(world, first.id))[0]?.health).toBe('error');
      expect((await listCredentials(world, backup.id))[0]?.health).toBe('ok');
    });
  });

  it('never_repeats_a_paid_post_on_the_next_upstream_after_a_502', async () => {
    await withStub(async (second) => {
      await provisionPair('image', second);
      const member = await createMember('gina');
      world.stub.fault('ark-images', { status: 502 });

      const reply = await generate(member.apiKey);

      expect([reply.status, reply.errorCode()]).toEqual([502, 'upstream_unavailable']);
      expect(world.stub.requestsTo('ark-images')).toHaveLength(1);
      expect(second.requestsTo('ark-images')).toHaveLength(0);
      // A gateway-level 502 does not prove the upstream did nothing: the unit stays spent.
      expect(await readUsed(member.apiKey, 'ai_image')).toBe(1);
    });
  });

  it('repeats_a_search_on_the_next_upstream_after_a_502_because_a_read_costs_nothing', async () => {
    await withStub(async (second) => {
      await provisionPair('photos', second);
      const member = await createMember('hana');
      world.stub.fault('unsplash', { status: 502 });

      const reply = await send(imageSearchRoute.POST, 'POST', '/api/v1/media/search/images', {
        as: member.apiKey,
        body: { query: 'ocean' },
      });

      expect(reply.status, reply.text).toBe(200);
      expect(world.stub.requestsTo('unsplash')).toHaveLength(1);
      expect(second.requestsTo('unsplash')).toHaveLength(1);
      expect(readLogRows('image_search')[0]).toMatchObject({ status: 200, attempts: 2 });
    });
  });

  it('fails_a_speech_call_over_to_the_second_upstream_on_a_500', async () => {
    await withStub(async (second) => {
      await provisionPair('speech', second);
      const member = await createMember('ivo');
      world.stub.fault('tts', { status: 500 });

      const reply = await send(speechRoute.POST, 'POST', '/api/v1/media/audio/speech', {
        as: member.apiKey,
        body: { text: 'failover please', response: 'url' },
      });

      expect(reply.status, reply.text).toBe(200);
      expect(second.requestsTo('tts')).toHaveLength(1);
    });
  });
});


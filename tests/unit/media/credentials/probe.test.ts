import { beforeEach, describe, expect, it, vi } from 'vitest';
import { createAirport } from '@/lib/egress/airports/crud';
import { putProviderEgress } from '@/lib/egress/binding';
import { upstreamFetch } from '@/lib/egress/dispatch';
import { createNode } from '@/lib/egress/nodes/crud';
import { execute, queryAll } from '@/lib/db';
import { probeCredential, probeProvider } from '@/lib/media/credentials/probe';
import type { ProbeResult } from '@/lib/media/credentials/probe';
import { getCredential } from '@/lib/media/credentials/repository';
import {
  CapabilityNotFoundError,
  NoCredentialError,
  ProbeThrottledError,
} from '@/lib/media/errors';
import { createProvider } from '@/lib/media/providers/crud';
import { getProvider } from '@/lib/media/providers/repository';
import { getCapability, setCapabilityEnabled } from '@/lib/media/catalog';
import { INVALID_COOLDOWN_STEPS_MS } from '@/lib/provider-credentials/health';
import {
  ADMIN_CONTEXT,
  NOW,
  addCredential,
  createImageProvider,
  createSearchProvider,
  createSpeechProvider,
  keyFor,
  patchCredential,
  readEvents,
  readRawCredential,
  resetMediaPool,
} from '../pool-fixtures';

// The direct branch of the real dispatcher is kept (it calls the injected `fetchImpl`); the
// spy only lets one test see which egress attempt a probe asked for.
vi.mock('@/lib/egress/dispatch', async (importOriginal) => {
  const original = await importOriginal<typeof import('@/lib/egress/dispatch')>();
  return { ...original, upstreamFetch: vi.fn(original.upstreamFetch) };
});

interface RecordedCall {
  url: string;
  method: string;
  headers: Record<string, string>;
  body: string | undefined;
}

function recordingFetch(
  answer: (call: RecordedCall) => Response | Promise<Response>,
): { fetchImpl: typeof fetch; calls: RecordedCall[] } {
  const calls: RecordedCall[] = [];
  const fetchImpl = (async (url: string, init: RequestInit) => {
    const call: RecordedCall = {
      url: String(url),
      method: String(init.method),
      headers: { ...(init.headers as Record<string, string>) },
      body: init.body === undefined || init.body === null ? undefined : String(init.body),
    };
    calls.push(call);
    return answer(call);
  }) as typeof fetch;
  return { fetchImpl, calls };
}

function respondWith(status: number, init: ResponseInit = {}, body = '{}') {
  return recordingFetch(() => new Response(body, { status, ...init }));
}

function changedColumns(
  before: Record<string, unknown>,
  after: Record<string, unknown>,
): string[] {
  return Object.keys(after).filter((column) => after[column] !== before[column]).sort();
}

const CHECK_COLUMNS = ['last_check_latency_ms', 'last_check_outcome', 'last_checked_at'];

describe('credential probe: request shape', () => {
  beforeEach(() => {
    resetMediaPool();
    process.env.MEDIA_PROBE_THROTTLE_MS = '0';
  });

  it('sends_the_pexels_recipe_with_a_bare_authorization_header', async () => {
    const provider = createSearchProvider();
    const credential = addCredential(provider.id, 'px');
    const { fetchImpl, calls } = respondWith(200);

    await probeCredential(credential.id, { now: NOW, fetchImpl });

    expect(calls).toHaveLength(1);
    expect(calls[0]).toMatchObject({
      method: 'GET',
      url: 'https://api.pexels.com/videos/search?query=nature&per_page=1',
      headers: { Authorization: keyFor('px') },
    });
  });

  it('sends_the_unsplash_recipe_with_a_client_id', async () => {
    const provider = createProvider(
      { capabilityId: 'image_search', preset: 'unsplash', name: 'Unsplash' },
      ADMIN_CONTEXT,
    );
    const credential = addCredential(provider.id, 'us');
    const { fetchImpl, calls } = respondWith(200);

    await probeCredential(credential.id, { now: NOW, fetchImpl });

    expect(calls[0]).toMatchObject({
      url: 'https://api.unsplash.com/search/photos?query=nature&per_page=1',
      headers: { Authorization: `Client-ID ${keyFor('us')}` },
    });
  });

  it('posts_the_deliberately_invalid_seedream_body_with_a_bearer_key', async () => {
    const provider = createImageProvider();
    const credential = addCredential(provider.id, 'sd');
    const { fetchImpl, calls } = respondWith(400);

    await probeCredential(credential.id, { now: NOW, fetchImpl });

    expect(calls[0]).toMatchObject({
      method: 'POST',
      url: 'https://ark.cn-beijing.volces.com/api/v3/images/generations',
      headers: { Authorization: `Bearer ${keyFor('sd')}`, 'Content-Type': 'application/json' },
    });
    expect(JSON.parse(calls[0]?.body ?? '{}')).toMatchObject({ prompt: '' });
  });

  it('lists_seedance_tasks_with_a_page_size_of_one', async () => {
    const provider = createProvider(
      { capabilityId: 'ai_video', preset: 'ark-seedance', name: 'Video' },
      ADMIN_CONTEXT,
    );
    const credential = addCredential(provider.id, 'sv');
    const { fetchImpl, calls } = respondWith(200);

    await probeCredential(credential.id, { now: NOW, fetchImpl });

    expect(calls[0]?.url).toBe('https://ark.cn-beijing.volces.com/api/v3/contents/generations/tasks?page_size=1');
  });

  it('uses_the_freesound_token_scheme_and_the_upstreams_own_base_url', async () => {
    const provider = createProvider(
      { capabilityId: 'audio_search', preset: 'freesound', name: 'Freesound' },
      ADMIN_CONTEXT,
    );
    const credential = addCredential(provider.id, 'fs');
    const { fetchImpl, calls } = respondWith(200);

    await probeCredential(credential.id, { now: NOW, fetchImpl });

    expect(calls[0]).toMatchObject({
      url: 'https://freesound.org/apiv2/search/text/?query=rain&page_size=1',
      headers: { Authorization: `Token ${keyFor('fs')}` },
    });
  });

  it('never_follows_a_redirect_with_the_key_in_a_header', async () => {
    const provider = createSearchProvider();
    const credential = addCredential(provider.id, 'px');
    const seen: Array<string | undefined> = [];
    const fetchImpl = (async (_url: string, init: RequestInit) => {
      seen.push(init.redirect);
      return new Response(null, { status: 302, headers: { location: 'https://evil.example/' } });
    }) as typeof fetch;

    const result = await probeCredential(credential.id, { now: NOW, fetchImpl });

    expect(seen).toEqual(['manual']);
    expect(result.outcome).toBe('upstream_error');
  });
});

describe('credential probe: the seven outcomes', () => {
  let providerId: string;
  let credentialId: string;

  beforeEach(() => {
    resetMediaPool();
    process.env.MEDIA_PROBE_THROTTLE_MS = '0';
    providerId = createSearchProvider().id;
    credentialId = addCredential(providerId, 'px').id;
  });

  async function probe(status: number, init: ResponseInit = {}): Promise<ProbeResult> {
    const { fetchImpl } = respondWith(status, init);
    return probeCredential(credentialId, { now: NOW, fetchImpl });
  }

  it('reports_ok_and_marks_the_credential_healthy', async () => {
    const result = await probe(200);

    expect(result).toMatchObject({ outcome: 'ok', httpStatus: 200 });
    expect(result.reason).toContain('accepted');
    expect(getCredential(credentialId)).toMatchObject({
      health: 'ok',
      last_check_outcome: 'ok',
      last_checked_at: NOW,
      last_success_at: NOW,
      cooldown_until: null,
    });
  });

  it('reports_invalid_credentials_for_401_and_cools_the_key_down', async () => {
    const result = await probe(401);

    expect(result).toMatchObject({ outcome: 'invalid_credentials', httpStatus: 401 });
    expect(getCredential(credentialId)).toMatchObject({
      health: 'invalid',
      last_check_outcome: 'invalid_credentials',
      consecutive_failures: 1,
      cooldown_until: NOW + (INVALID_COOLDOWN_STEPS_MS[0] as number),
      last_status: 401,
    });
  });

  it('reads_a_plain_403_as_invalid_credentials', async () => {
    expect((await probe(403)).outcome).toBe('invalid_credentials');
  });

  it('reads_the_unsplash_403_as_a_rate_limit_not_a_bad_key', async () => {
    const unsplash = createProvider(
      { capabilityId: 'image_search', preset: 'unsplash', name: 'Unsplash' },
      ADMIN_CONTEXT,
    );
    const key = addCredential(unsplash.id, 'us');
    const { fetchImpl } = respondWith(403);

    const result = await probeCredential(key.id, { now: NOW, fetchImpl });

    expect(result.outcome).toBe('rate_limited');
    expect(getCredential(key.id)?.health).toBe('rate_limited');
  });

  it('reads_a_rate_limit_with_retry_after_as_that_cooldown', async () => {
    const result = await probe(429, { headers: { 'Retry-After': '120' } });

    expect(result.outcome).toBe('rate_limited');
    expect(getCredential(credentialId)?.cooldown_until).toBe(NOW + 120_000);
  });

  it('reads_the_ark_403_as_not_entitled_and_touches_only_the_last_check_columns', async () => {
    const ark = createImageProvider();
    const key = addCredential(ark.id, 'ark');
    const before = readRawCredential(key.id);
    const { fetchImpl } = respondWith(403);

    const result = await probeCredential(key.id, { now: NOW, fetchImpl });

    expect(result.outcome).toBe('not_entitled');
    expect(changedColumns(before, readRawCredential(key.id))).toEqual(CHECK_COLUMNS);
    expect(getCredential(key.id)).toMatchObject({ health: 'unknown', last_check_outcome: 'not_entitled' });
  });

  it.each([400, 422])('accepts_status_%s_from_the_seedream_probe_as_ok', async (status) => {
    const ark = createImageProvider();
    const key = addCredential(ark.id, 'ark');
    const { fetchImpl } = respondWith(status);

    const result = await probeCredential(key.id, { now: NOW, fetchImpl });

    expect(result.outcome).toBe('ok');
  });

  it('does_not_accept_a_400_from_a_preset_that_declares_no_extra_ok_status', async () => {
    expect((await probe(400)).outcome).toBe('upstream_error');
  });

  it('reads_404_as_unreachable_and_blames_the_base_url_without_judging_the_key', async () => {
    const before = readRawCredential(credentialId);

    const result = await probe(404);

    expect(result.outcome).toBe('unreachable');
    expect(result.reason).toContain('base URL');
    expect(changedColumns(before, readRawCredential(credentialId))).toEqual(CHECK_COLUMNS);
  });

  it.each([500, 502, 503, 418])('reads_status_%s_as_an_upstream_error_without_judging_the_key', async (status) => {
    const before = readRawCredential(credentialId);

    const result = await probe(status);

    expect(result).toMatchObject({ outcome: 'upstream_error', httpStatus: status });
    expect(changedColumns(before, readRawCredential(credentialId))).toEqual(CHECK_COLUMNS);
  });

  it('reads_a_network_failure_as_unreachable_with_the_error_code', async () => {
    const fetchImpl = (async () => {
      throw Object.assign(new TypeError('fetch failed'), { cause: { code: 'ECONNREFUSED' } });
    }) as unknown as typeof fetch;
    const before = readRawCredential(credentialId);

    const result = await probeCredential(credentialId, { now: NOW, fetchImpl });

    expect(result).toMatchObject({ outcome: 'unreachable' });
    expect(result.reason).toContain('ECONNREFUSED');
    expect(result.httpStatus).toBeUndefined();
    expect(changedColumns(before, readRawCredential(credentialId))).toEqual(CHECK_COLUMNS);
  });

  it('reports_unverifiable_when_the_preset_is_no_longer_known', async () => {
    execute("UPDATE capability_providers SET preset = 'retired-preset' WHERE id = ?", [providerId]);
    const { fetchImpl, calls } = respondWith(200);

    const result = await probeCredential(credentialId, { now: NOW, fetchImpl });

    expect(result.outcome).toBe('unverifiable');
    expect(calls).toHaveLength(0);
    expect(getCredential(credentialId)?.last_check_outcome).toBe('unverifiable');
  });

  it('books_an_undecryptable_key_as_an_error_and_reports_it_unverifiable', async () => {
    execute("UPDATE capability_credentials SET key_enc = 'not-a-valid-payload' WHERE id = ?", [credentialId]);
    const { fetchImpl, calls } = respondWith(200);

    const result = await probeCredential(credentialId, { now: NOW, fetchImpl });

    expect(result).toMatchObject({ outcome: 'unverifiable', latencyMs: 0 });
    expect(calls).toHaveLength(0);
    expect(getCredential(credentialId)).toMatchObject({ health: 'error', last_check_outcome: 'unverifiable' });
  });

  it('recovers_a_dead_key_when_the_next_probe_succeeds', async () => {
    await probe(401);
    expect(getCredential(credentialId)?.health).toBe('invalid');

    const { fetchImpl } = respondWith(200);
    await probeCredential(credentialId, { now: NOW + 60_000, fetchImpl });

    expect(getCredential(credentialId)).toMatchObject({
      health: 'ok',
      consecutive_failures: 0,
      cooldown_until: null,
    });
  });

  it('does_not_count_a_probe_as_traffic', async () => {
    await probe(200);
    await probe(401);

    expect(getCredential(credentialId)).toMatchObject({
      success_count: 0,
      failure_count: 0,
      last_used_at: null,
    });
  });
});

describe('credential probe: secrecy', () => {
  let credentialId: string;

  beforeEach(() => {
    resetMediaPool();
    process.env.MEDIA_PROBE_THROTTLE_MS = '0';
    const provider = createSearchProvider();
    credentialId = addCredential(provider.id, 'px').id;
  });

  it('never_echoes_the_upstream_body_into_the_result_the_row_or_the_timeline', async () => {
    const { fetchImpl } = respondWith(
      401,
      { statusText: `Denied ${keyFor('px')}` },
      JSON.stringify({ error: `bad key ${keyFor('px')}`, internal: 'UPSTREAM-BODY-MARKER' }),
    );

    const result = await probeCredential(credentialId, { now: NOW, fetchImpl });

    const everything = JSON.stringify([
      result,
      readRawCredential(credentialId),
      queryAll('SELECT * FROM capability_events'),
    ]);
    expect(everything).not.toContain('UPSTREAM-BODY-MARKER');
    expect(everything).not.toContain(keyFor('px'));
    expect(result.reason).toMatch(/^the upstream rejected the credential \(HTTP 401/);
  });

  it('keeps_the_key_out_of_a_network_error_message', async () => {
    const fetchImpl = (async () => {
      throw new Error(`socket hang up while sending ${keyFor('px')}`);
    }) as unknown as typeof fetch;

    const result = await probeCredential(credentialId, { now: NOW, fetchImpl });

    expect(result.outcome).toBe('unreachable');
    expect(JSON.stringify(result)).not.toContain(keyFor('px'));
  });
});

describe('credential probe: throttle and sharing', () => {
  let credentialId: string;

  beforeEach(() => {
    resetMediaPool();
    const provider = createSearchProvider();
    credentialId = addCredential(provider.id, 'px').id;
  });

  it('refuses_a_second_probe_inside_the_throttle_window_with_a_retry_hint', async () => {
    const { fetchImpl, calls } = respondWith(200);
    await probeCredential(credentialId, { now: NOW, fetchImpl });

    const attempt = probeCredential(credentialId, { now: NOW + 1000, fetchImpl });

    await expect(attempt).rejects.toBeInstanceOf(ProbeThrottledError);
    await attempt.catch((error: ProbeThrottledError) => {
      expect(error.code).toBe('probe_throttled');
      expect(error.retryAfterSeconds).toBe(4);
    });
    expect(calls).toHaveLength(1);
  });

  it('allows_the_next_probe_once_the_window_has_passed', async () => {
    const { fetchImpl, calls } = respondWith(200);
    await probeCredential(credentialId, { now: NOW, fetchImpl });

    await probeCredential(credentialId, { now: NOW + 5000, fetchImpl });

    expect(calls).toHaveLength(2);
  });

  it('can_switch_the_throttle_off', async () => {
    process.env.MEDIA_PROBE_THROTTLE_MS = '0';
    const { fetchImpl, calls } = respondWith(200);

    await probeCredential(credentialId, { now: NOW, fetchImpl });
    await probeCredential(credentialId, { now: NOW, fetchImpl });

    expect(calls).toHaveLength(2);
  });

  it('throttles_per_credential_not_per_upstream', async () => {
    const other = addCredential(getCredential(credentialId)?.provider_id as string, 'px2');
    const { fetchImpl, calls } = respondWith(200);
    await probeCredential(credentialId, { now: NOW, fetchImpl });

    await probeCredential(other.id, { now: NOW + 1, fetchImpl });

    expect(calls).toHaveLength(2);
  });

  it('shares_one_in_flight_probe_between_concurrent_callers', async () => {
    process.env.MEDIA_PROBE_THROTTLE_MS = '0';
    let release: (response: Response) => void = () => undefined;
    const { fetchImpl, calls } = recordingFetch(
      () => new Promise<Response>((resolve) => { release = resolve; }),
    );

    const first = probeCredential(credentialId, { now: NOW, fetchImpl });
    const second = probeCredential(credentialId, { now: NOW, fetchImpl });
    expect(second).toBe(first);
    release(new Response('{}', { status: 200 }));

    const [a, b] = await Promise.all([first, second]);
    expect(a).toEqual(b);
    expect(calls).toHaveLength(1);
    // Once settled the credential can be probed again (a fresh probe, not the cached one).
    const { fetchImpl: again, calls: secondCalls } = respondWith(200);
    await probeCredential(credentialId, { now: NOW, fetchImpl: again });
    expect(secondCalls).toHaveLength(1);
  });

  it('reports_an_unknown_credential_as_a_rejected_promise', async () => {
    await expect(probeCredential('missing', { now: NOW })).rejects.toBeInstanceOf(
      CapabilityNotFoundError,
    );
  });
});

describe('credential probe bypasses the readiness gates', () => {
  beforeEach(() => {
    resetMediaPool();
    process.env.MEDIA_PROBE_THROTTLE_MS = '0';
  });

  it('works_on_a_disabled_credential_upstream_and_a_switched_off_capability', async () => {
    const provider = createSearchProvider({ enabled: false });
    const credential = addCredential(provider.id, 'px', { enabled: false });
    setCapabilityEnabled('video_search', false, 'user:admin-1', NOW);
    expect(getCapability('video_search')?.enabled).toBe(0);
    const { fetchImpl, calls } = respondWith(200);

    const result = await probeCredential(credential.id, { now: NOW, fetchImpl });

    expect(result.outcome).toBe('ok');
    expect(calls).toHaveLength(1);
    // A probe never flips an `enabled` switch, whatever it finds.
    expect(getProvider(provider.id)?.enabled).toBe(0);
    expect(getCredential(credential.id)?.enabled).toBe(0);
  });

  it('works_on_an_expired_credential', async () => {
    const provider = createSearchProvider();
    const credential = addCredential(provider.id, 'px');
    patchCredential(credential.id, { expires_at: NOW - 1 });
    const { fetchImpl } = respondWith(200);

    expect((await probeCredential(credential.id, { now: NOW, fetchImpl })).outcome).toBe('ok');
  });

  it('leaves_enabled_alone_even_when_the_key_is_found_dead', async () => {
    const provider = createSearchProvider();
    const credential = addCredential(provider.id, 'px');
    const { fetchImpl } = respondWith(401);

    await probeCredential(credential.id, { now: NOW, fetchImpl });

    expect(getCredential(credential.id)?.enabled).toBe(1);
  });
});

describe('credential probe timeout and cancellation', () => {
  let credentialId: string;

  beforeEach(() => {
    resetMediaPool();
    process.env.MEDIA_PROBE_THROTTLE_MS = '0';
    const provider = createSearchProvider({ timeoutMs: 1000 });
    credentialId = addCredential(provider.id, 'px').id;
  });

  it('gives_up_on_an_upstream_that_sends_headers_and_never_a_body', async () => {
    const { fetchImpl } = recordingFetch(
      () => new Response(new ReadableStream({ start() {} }), { status: 200 }),
    );
    const startedAt = Date.now();

    const result = await probeCredential(credentialId, { now: NOW, fetchImpl });

    expect(result.outcome).toBe('unreachable');
    expect(result.reason).toContain('did not answer within 1 s');
    expect(Date.now() - startedAt).toBeLessThan(5000);
    // A status line without a finished answer is not evidence of a healthy key.
    expect(getCredential(credentialId)?.health).toBe('unknown');
  }, 10_000);

  it('gives_up_on_an_upstream_that_never_answers_at_all', async () => {
    const fetchImpl = ((_url: string, init: RequestInit) =>
      new Promise<Response>((_resolve, reject) => {
        init.signal?.addEventListener('abort', () => reject(init.signal?.reason));
      })) as typeof fetch;

    const result = await probeCredential(credentialId, { now: NOW, fetchImpl });

    expect(result.outcome).toBe('unreachable');
    expect(result.reason).toContain('did not answer');
  }, 10_000);

  it('caps_a_long_upstream_timeout_so_a_probe_never_waits_minutes', async () => {
    const slow = createSearchProvider({ name: 'Slow', timeoutMs: 900_000 });
    const key = addCredential(slow.id, 'slow');
    let observed: AbortSignal | undefined;
    const fetchImpl = (async (_url: string, init: RequestInit) => {
      observed = init.signal ?? undefined;
      return new Response('{}', { status: 200 });
    }) as typeof fetch;
    const spy = vi.spyOn(AbortSignal, 'timeout');

    await probeCredential(key.id, { now: NOW, fetchImpl });

    expect(spy).toHaveBeenCalledWith(30_000);
    expect(observed?.aborted).toBe(false);
    spy.mockRestore();
  });

  it('rethrows_a_cancellation_and_books_nothing', async () => {
    const controller = new AbortController();
    const fetchImpl = ((_url: string, init: RequestInit) =>
      new Promise<Response>((_resolve, reject) => {
        init.signal?.addEventListener('abort', () => reject(init.signal?.reason));
      })) as typeof fetch;
    const before = readRawCredential(credentialId);

    const pending = probeCredential(credentialId, { now: NOW, fetchImpl, signal: controller.signal });
    controller.abort(new Error('admin closed the dialog'));

    await expect(pending).rejects.toThrow('admin closed the dialog');
    expect(readRawCredential(credentialId)).toEqual(before);
    expect(queryAll('SELECT id FROM capability_events WHERE kind = ?', ['credential_tested'])).toEqual([]);
    // The failed probe is not cached: the credential can be probed again.
    const { fetchImpl: again } = respondWith(200);
    expect((await probeCredential(credentialId, { now: NOW, fetchImpl: again })).outcome).toBe('ok');
  });
});

describe('credential probe goes through the upstream egress plan', () => {
  let providerId: string;
  let credentialId: string;

  beforeEach(() => {
    resetMediaPool();
    process.env.MEDIA_PROBE_THROTTLE_MS = '0';
    providerId = createSearchProvider().id;
    credentialId = addCredential(providerId, 'px').id;
    vi.mocked(upstreamFetch).mockClear();
  });

  function bind(nodeCount: number, allowDirectFallback = false): void {
    const airport = createAirport({
      name: 'Alpha',
      subscriptionUrl: 'https://sub.example.invalid/link?token=fake',
    });
    for (let index = 0; index < nodeCount; index += 1) {
      createNode({
        airportId: airport.id,
        raw: {
          name: `HK-${index}`,
          protocol: 'socks5',
          server: `hk${index}.example.invalid`,
          port: 1080,
          credential: 'user:pass',
        },
      });
    }
    putProviderEgress(
      { kind: 'capability', id: providerId },
      { mode: 'airport', airportIds: [airport.id], allowDirectFallback },
      NOW,
    );
  }

  it('never_goes_direct_when_the_bound_pool_is_empty_and_fallback_is_off', async () => {
    bind(0);
    const { fetchImpl, calls } = respondWith(200);
    const before = readRawCredential(credentialId);

    const result = await probeCredential(credentialId, { now: NOW, fetchImpl });

    expect(calls).toHaveLength(0);
    expect(result.outcome).toBe('unreachable');
    expect(result.reason).toContain('no usable egress route');
    // The tunnel failed, not the key: only the last-check columns move.
    expect(changedColumns(before, readRawCredential(credentialId))).toEqual(CHECK_COLUMNS);
  });

  it('goes_direct_for_an_empty_pool_only_when_the_binding_allows_it', async () => {
    bind(0, true);
    const { fetchImpl, calls } = respondWith(200);

    const result = await probeCredential(credentialId, { now: NOW, fetchImpl });

    expect(calls).toHaveLength(1);
    expect(result.outcome).toBe('ok');
    expect(result.egressNodeName).toBeUndefined();
  });

  it('asks_the_dispatcher_for_the_planned_node_and_reports_its_name', async () => {
    bind(1);
    vi.mocked(upstreamFetch).mockImplementationOnce(async (_url, _init, options) => {
      expect(options?.egress?.kind).toBe('node');
      return new Response('{}', { status: 200 });
    });

    const result = await probeCredential(credentialId, { now: NOW });

    expect(result).toMatchObject({ outcome: 'ok', egressNodeName: 'HK-0' });
    expect(vi.mocked(upstreamFetch)).toHaveBeenCalledTimes(1);
  });

  it('uses_the_direct_default_for_an_unbound_upstream', async () => {
    const { fetchImpl } = respondWith(200);

    await probeCredential(credentialId, { now: NOW, fetchImpl });

    expect(vi.mocked(upstreamFetch).mock.calls[0]?.[2]?.egress).toEqual({ kind: 'direct' });
  });
});

describe('credential probe: timeline', () => {
  let providerId: string;
  let credentialId: string;

  beforeEach(() => {
    resetMediaPool();
    process.env.MEDIA_PROBE_THROTTLE_MS = '0';
    providerId = createSearchProvider().id;
    credentialId = addCredential(providerId, 'px').id;
  });

  it('records_a_credential_tested_event_with_the_actor_status_and_outcome', async () => {
    const { fetchImpl } = respondWith(401);

    await probeCredential(credentialId, { now: NOW, fetchImpl, actor: 'user:admin-7' });

    const tested = readEvents(providerId).filter((event) => event.kind === 'credential_tested');
    expect(tested).toHaveLength(1);
    expect(tested[0]).toMatchObject({
      credential_id: credentialId,
      status: 401,
      actor: 'user:admin-7',
    });
    expect(String(tested[0]?.detail)).toMatch(/^invalid_credentials: /);
    const health = readEvents(providerId).find((event) => event.kind === 'health_changed');
    expect(health).toMatchObject({ from_health: 'unknown', to_health: 'invalid', actor: 'user:admin-7' });
  });

  it('attributes_an_anonymous_probe_to_the_probe_subsystem', async () => {
    const { fetchImpl } = respondWith(200);

    await probeCredential(credentialId, { now: NOW, fetchImpl });

    const tested = readEvents(providerId).find((event) => event.kind === 'credential_tested');
    expect(tested?.actor).toBe('system:probe');
  });
});

describe('upstream probe', () => {
  let providerId: string;

  beforeEach(() => {
    resetMediaPool();
    process.env.MEDIA_PROBE_THROTTLE_MS = '0';
    providerId = createSearchProvider().id;
  });

  it('tests_the_first_serviceable_credential_by_position', async () => {
    const disabled = addCredential(providerId, 'disabled');
    const expired = addCredential(providerId, 'expired');
    const usable = addCredential(providerId, 'usable');
    addCredential(providerId, 'later');
    patchCredential(disabled.id, { enabled: 0 });
    patchCredential(expired.id, { expires_at: NOW - 1 });
    const { fetchImpl, calls } = respondWith(200);

    const result = await probeProvider(providerId, { now: NOW, fetchImpl });

    expect(result.credentialId).toBe(usable.id);
    expect(calls).toHaveLength(1);
    expect(calls[0]?.headers.Authorization).toBe(keyFor('usable'));
  });

  it('falls_back_to_an_expired_then_a_disabled_credential_rather_than_refusing', async () => {
    const disabled = addCredential(providerId, 'disabled');
    const expired = addCredential(providerId, 'expired');
    patchCredential(disabled.id, { enabled: 0 });
    patchCredential(expired.id, { expires_at: NOW - 1 });
    const { fetchImpl } = respondWith(200);

    expect((await probeProvider(providerId, { now: NOW, fetchImpl })).credentialId).toBe(expired.id);
    patchCredential(expired.id, { enabled: 0 });
    expect((await probeProvider(providerId, { now: NOW + 10, fetchImpl })).credentialId).toBe(disabled.id);
  });

  it('refuses_an_upstream_with_no_credential_at_all', async () => {
    const { fetchImpl, calls } = respondWith(200);

    await expect(probeProvider(providerId, { now: NOW, fetchImpl })).rejects.toBeInstanceOf(
      NoCredentialError,
    );
    expect(calls).toHaveLength(0);
  });

  it('tests_the_named_credential_even_when_it_is_disabled', async () => {
    addCredential(providerId, 'first');
    const pinned = addCredential(providerId, 'pinned', { enabled: false });
    const { fetchImpl, calls } = respondWith(200);

    const result = await probeProvider(providerId, { now: NOW, fetchImpl, credentialId: pinned.id });

    expect(result.credentialId).toBe(pinned.id);
    expect(calls[0]?.headers.Authorization).toBe(keyFor('pinned'));
  });

  it('refuses_a_credential_of_another_upstream', async () => {
    const other = createSearchProvider({ name: 'Other' });
    const foreign = addCredential(other.id, 'foreign');

    await expect(
      probeProvider(providerId, { now: NOW, credentialId: foreign.id }),
    ).rejects.toBeInstanceOf(CapabilityNotFoundError);
  });

  it('stores_the_result_on_the_upstream_and_logs_a_provider_tested_event', async () => {
    addCredential(providerId, 'px');
    const { fetchImpl } = respondWith(403, {}, '{}');

    const result = await probeProvider(providerId, { now: NOW + 5, fetchImpl, actor: 'user:admin-3' });

    expect(getProvider(providerId)).toMatchObject({
      last_test_outcome: 'invalid_credentials',
      last_test_at: NOW + 5,
      last_test_latency_ms: result.latencyMs,
      last_test_reason: result.reason,
    });
    const event = readEvents(providerId).find((entry) => entry.kind === 'provider_tested');
    expect(event).toMatchObject({ status: 403, actor: 'user:admin-3', credential_id: '' });
  });

  it('records_a_network_failure_as_the_upstream_test_result', async () => {
    addCredential(providerId, 'px');
    const fetchImpl = (async () => {
      throw new TypeError('fetch failed');
    }) as unknown as typeof fetch;

    await probeProvider(providerId, { now: NOW, fetchImpl });

    expect(getProvider(providerId)?.last_test_outcome).toBe('unreachable');
  });

  it('writes_nothing_on_the_upstream_when_the_credential_is_throttled', async () => {
    delete process.env.MEDIA_PROBE_THROTTLE_MS;
    addCredential(providerId, 'px');
    const { fetchImpl } = respondWith(200);
    await probeProvider(providerId, { now: NOW, fetchImpl });
    const stamp = getProvider(providerId)?.last_test_at;

    await expect(probeProvider(providerId, { now: NOW + 100, fetchImpl })).rejects.toBeInstanceOf(
      ProbeThrottledError,
    );
    expect(getProvider(providerId)?.last_test_at).toBe(stamp);
  });

  it('reports_an_unknown_upstream_as_not_found', async () => {
    await expect(probeProvider('missing', { now: NOW })).rejects.toBeInstanceOf(CapabilityNotFoundError);
  });
});

describe('speech synthesis probe', () => {
  let providerId: string;
  let credentialId: string;

  beforeEach(() => {
    resetMediaPool();
    process.env.MEDIA_PROBE_THROTTLE_MS = '0';
    providerId = createSpeechProvider({ timeoutMs: 1000 }).id;
    credentialId = addCredential(providerId, 'tts').id;
  });

  function frames(...lines: object[]): string {
    return lines.map((line) => JSON.stringify(line)).join('\n');
  }

  const SUCCESS = frames(
    { code: 0, data: Buffer.from('mp3-bytes').toString('base64') },
    { code: 20_000_000 },
  );

  it('really_synthesises_one_character_and_throws_the_audio_away', async () => {
    const { fetchImpl, calls } = respondWith(200, {}, SUCCESS);

    const result = await probeCredential(credentialId, { now: NOW, fetchImpl });

    expect(result).toMatchObject({ outcome: 'ok', httpStatus: 200 });
    expect(calls).toHaveLength(1);
    expect(calls[0]).toMatchObject({
      method: 'POST',
      url: 'https://openspeech.bytedance.com/api/v3/tts/unidirectional',
      headers: { 'X-Api-Key': keyFor('tts'), 'X-Api-Resource-Id': 'seed-tts-2.0' },
    });
    expect(calls[0]?.headers['X-Api-Connect-Id']).toMatch(/^[0-9a-f-]{36}$/);
    expect(JSON.parse(calls[0]?.body ?? '{}').req_params.text).toBe('好');
    expect(JSON.stringify(result)).not.toContain(Buffer.from('mp3-bytes').toString('base64'));
    expect(queryAll('SELECT id FROM media_assets')).toEqual([]);
    expect(getCredential(credentialId)).toMatchObject({ health: 'ok', last_check_outcome: 'ok' });
  });

  it.each([
    [401, 'invalid_credentials'],
    [403, 'not_entitled'],
    [402, 'not_entitled'],
    [429, 'rate_limited'],
    [502, 'upstream_error'],
  ])('maps_http_status_%i_to_%s', async (status, outcome) => {
    const { fetchImpl } = respondWith(status);

    expect((await probeCredential(credentialId, { now: NOW, fetchImpl })).outcome).toBe(outcome);
  });

  it.each([
    ['an authentication failure frame', 'invalid api key', 'invalid_credentials'],
    ['a balance frame', 'insufficient balance on this account', 'not_entitled'],
    ['a voice frame', 'speaker not found for this resource', 'not_entitled'],
    ['a permission frame', 'resource access denied', 'not_entitled'],
    ['a concurrency frame', 'quota exceeded for types: concurrency', 'rate_limited'],
    ['an unrecognised frame', 'something odd happened', 'upstream_error'],
  ])('reads_%s_inside_a_200_answer', async (_label, message, outcome) => {
    const { fetchImpl } = respondWith(200, {}, frames({ code: 45_000_000, message }));

    const result = await probeCredential(credentialId, { now: NOW, fetchImpl });

    expect(result.outcome).toBe(outcome);
    expect(JSON.stringify(result)).not.toContain(message);
  });

  it('refuses_to_call_an_empty_stream_a_success', async () => {
    const { fetchImpl } = respondWith(200, {}, frames({ code: 20_000_000 }));

    expect((await probeCredential(credentialId, { now: NOW, fetchImpl })).outcome).toBe('upstream_error');
  });

  it('refuses_to_call_a_garbled_body_a_success', async () => {
    const { fetchImpl } = respondWith(200, {}, 'this is not ndjson');

    expect((await probeCredential(credentialId, { now: NOW, fetchImpl })).outcome).toBe('upstream_error');
  });

  it('gives_up_on_a_stream_that_sends_headers_and_goes_silent', async () => {
    const { fetchImpl } = recordingFetch(
      () => new Response(new ReadableStream({ start() {} }), { status: 200 }),
    );

    const result = await probeCredential(credentialId, { now: NOW, fetchImpl });

    expect(result.outcome).toBe('unreachable');
    expect(getCredential(credentialId)?.health).toBe('unknown');
  }, 10_000);

  it('books_the_billed_probe_like_any_other_probe', async () => {
    const { fetchImpl } = respondWith(401);

    await probeCredential(credentialId, { now: NOW, fetchImpl });

    expect(getCredential(credentialId)).toMatchObject({ health: 'invalid', success_count: 0 });
  });
});

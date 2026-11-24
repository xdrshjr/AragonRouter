import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { queryAll } from '@/lib/db';
import { EgressEngineError, EgressError } from '@/lib/egress/types';
import { getImageAdapter, getImageSearchAdapter } from '@/lib/media/adapters/registry';
import type {
  ImageGenerationOutput,
  ImageSearchItem,
  SearchPage,
} from '@/lib/media/adapters/types';
import { createCapabilityCredential } from '@/lib/media/credentials/crud';
import { CapabilityRequestError } from '@/lib/media/errors';
import {
  attemptSignal,
  networkPhaseOf,
  runAttempts,
  type RunAttemptsInput,
} from '@/lib/media/gateway/attempt';
import { planCandidates } from '@/lib/media/gateway/candidates';
import { generateImages } from '@/lib/media/gateway/generate-image';
import { ADMIN_CONTEXT, addCredential, keyFor, patchCredential } from '../pool-fixtures';
import { memberCaller } from '../caller-fixtures';
import {
  ARK_IMAGE_PATH,
  CDN,
  HOST,
  bindToEmptyAirport,
  closeWorld,
  createStub,
  healthOf,
  imageProviderAt,
  jsonReply,
  networkError,
  openWorld,
  pngReply,
  readLogRows,
  setCredentialSecretColumn,
  stalledReply,
  textReply,
  unsplashProviderAt,
  type GatewayWorld,
  type RecordedCall,
  type StubUpstream,
} from './gateway-fixtures';

const IMAGE_URL = `${CDN}/out/generated.png`;

function planImage() {
  return planCandidates({
    capabilityId: 'ai_image',
    raw: { prompt: 'a red apple on a white table' },
    now: Date.now(),
    adapterFor: getImageAdapter,
  });
}

function runImage(
  stub: StubUpstream,
  extra: Partial<RunAttemptsInput<ImageGenerationOutput>> = {},
) {
  const plan = planImage();
  return runAttempts<ImageGenerationOutput>({
    candidates: plan.providers,
    call: plan.call,
    idempotent: false,
    fetchImpl: stub.fetchImpl,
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

/** The tag a call's credential was created with (`keyFor(tag)` is `sk-test-<tag>-...`). */
function tagOf(call: RecordedCall): string {
  return /sk-test-(.+)-0123456789abcdef$/.exec(call.headers.authorization ?? '')?.[1] ?? 'none';
}

const okImage = () => jsonReply({ data: [{ url: IMAGE_URL }] });

describe('runAttempts', () => {
  let world: GatewayWorld;

  beforeEach(() => {
    world = openWorld();
  });

  afterEach(() => {
    closeWorld(world);
  });

  describe('credential rotation', () => {
    it('rotates_to_the_next_credential_and_counts_every_level', async () => {
      const provider = imageProviderAt(HOST.primary);
      const first = addCredential(provider.id, 'a');
      const second = addCredential(provider.id, 'b');
      const stub = createStub((call) =>
        tagOf(call) === 'a' ? jsonReply({ error: { message: 'bad key' } }, 401) : okImage(),
      );

      const won = await runImage(stub);

      expect(won.credentialId).toBe(second.id);
      expect(won.output).toEqual({ url: IMAGE_URL });
      expect(won.provider.id).toBe(provider.id);
      expect(won).toMatchObject({ providerAttempts: 1, credentialAttempts: 2, nodeAttempts: 2 });
      expect(won.egress).toBeNull();
      expect(stub.calls.map(tagOf)).toEqual(['a', 'b']);
      expect(healthOf(first.id)).toMatchObject({ health: 'invalid', failures: 1 });
      expect(healthOf(second.id).health).toBe('ok');
    });

    it.each([
      [401, 'invalid'],
      [402, 'exhausted'],
      [429, 'rate_limited'],
      // ARK answers 403 for "this account has no access to the model": the key is not at fault.
      [403, 'unknown'],
    ])('rotates_on_%i_and_books_the_key_as_%s', async (status, expectedHealth) => {
      const provider = imageProviderAt(HOST.primary);
      const first = addCredential(provider.id, 'a');
      addCredential(provider.id, 'b');
      const stub = createStub((call) =>
        tagOf(call) === 'a' ? textReply('nope', status) : okImage(),
      );

      const won = await runImage(stub);

      expect(stub.calls.map(tagOf)).toEqual(['a', 'b']);
      expect(won.credentialAttempts).toBe(2);
      expect(healthOf(first.id).health).toBe(expectedHealth);
    });

    it('treats_an_unsplash_403_as_a_rate_limit_and_rotates', async () => {
      const provider = unsplashProviderAt(HOST.primary);
      const first = addCredential(provider.id, 'a');
      addCredential(provider.id, 'b');
      const page = {
        total: 1,
        total_pages: 1,
        results: [
          {
            id: 'p1',
            urls: {
              small: 'https://images.unsplash.com/s',
              regular: 'https://images.unsplash.com/r',
              full: 'https://images.unsplash.com/f',
            },
            user: { name: 'Ann', username: 'ann' },
          },
        ],
      };
      const stub = createStub((call) =>
        tagOf(call) === 'a' ? textReply('Rate Limit Exceeded', 403) : jsonReply(page),
      );
      const plan = planCandidates({
        capabilityId: 'image_search',
        raw: { query: 'cats' },
        now: Date.now(),
        adapterFor: getImageSearchAdapter,
      });

      const won = await runAttempts<SearchPage<ImageSearchItem>>({
        candidates: plan.providers,
        call: plan.call as never,
        idempotent: true,
        fetchImpl: stub.fetchImpl,
      });

      expect(stub.calls.map(tagOf)).toEqual(['a', 'b']);
      expect(won.output?.items).toHaveLength(1);
      expect(healthOf(first.id).health).toBe('rate_limited');
    });

    it('skips_an_undecryptable_credential_and_books_it_as_broken', async () => {
      const provider = imageProviderAt(HOST.primary);
      const broken = addCredential(provider.id, 'a');
      const good = addCredential(provider.id, 'b');
      setCredentialSecretColumn(broken.id, 'not-a-sealed-value');
      const stub = createStub(okImage);

      const won = await runImage(stub);

      expect(won.credentialId).toBe(good.id);
      expect(stub.calls.map(tagOf)).toEqual(['b']);
      expect(healthOf(broken.id).health).toBe('error');
    });

    it('fails_with_the_retry_after_hint_when_every_credential_is_rate_limited', async () => {
      const provider = imageProviderAt(HOST.primary);
      addCredential(provider.id, 'a');
      addCredential(provider.id, 'b');
      const stub = createStub(() => textReply('slow down', 429, { 'retry-after': '7' }));

      const error = await failureOf(runImage(stub));

      expect(error).toBeInstanceOf(CapabilityRequestError);
      expect(error).toMatchObject({
        failure: 'rate_limited',
        upstreamStatus: 429,
        retryAfterMs: 7000,
        attempts: 2,
      });
      expect(stub.calls).toHaveLength(2);
    });
  });

  describe('uncertain paid submissions (RV-4)', () => {
    it.each([502, 504])(
      'makes_exactly_one_call_when_a_paid_post_answers_%i',
      async (status) => {
        const first = imageProviderAt(HOST.primary);
        const second = imageProviderAt(HOST.secondary);
        const firstKeys = [addCredential(first.id, 'a'), addCredential(first.id, 'b')];
        addCredential(second.id, 'c');
        const stub = createStub(() => textReply('gateway trouble', status));

        const error = await failureOf(runImage(stub));

        expect(error).toMatchObject({ failure: 'submission_unknown', upstreamStatus: status });
        expect(stub.calls).toHaveLength(1);
        for (const key of firstKeys) {
          expect(healthOf(key.id)).toMatchObject({ health: 'unknown', failures: 0 });
        }
      },
    );

    it('makes_exactly_one_call_when_the_connection_dies_after_the_request_left', async () => {
      const first = imageProviderAt(HOST.primary);
      const second = imageProviderAt(HOST.secondary);
      addCredential(first.id, 'a');
      addCredential(first.id, 'b');
      addCredential(second.id, 'c');
      const stub = createStub(() => {
        throw networkError('ECONNRESET');
      });

      const error = await failureOf(runImage(stub));

      expect(error).toMatchObject({ failure: 'submission_unknown' });
      expect(stub.calls).toHaveLength(1);
    });

    it.each([500, 503])('rotates_to_the_next_upstream_after_a_paid_%i', async (status) => {
      const first = imageProviderAt(HOST.primary);
      const second = imageProviderAt(HOST.secondary);
      const firstKey = addCredential(first.id, 'a');
      const secondKey = addCredential(second.id, 'c');
      const stub = createStub((call) =>
        call.origin === HOST.primary ? textReply('overloaded', status) : okImage(),
      );

      const won = await runImage(stub);

      expect(won.provider.id).toBe(second.id);
      expect(won.credentialId).toBe(secondKey.id);
      expect(won).toMatchObject({ providerAttempts: 2, credentialAttempts: 2 });
      expect(stub.calls.map((call) => call.origin)).toEqual([HOST.primary, HOST.secondary]);
      expect(healthOf(firstKey.id).health).toBe('error');
    });

    it('does_not_burn_a_second_key_of_an_upstream_that_answered_503', async () => {
      const provider = imageProviderAt(HOST.primary);
      addCredential(provider.id, 'a');
      addCredential(provider.id, 'b');
      const stub = createStub(() => textReply('overloaded', 503));

      const error = await failureOf(runImage(stub));

      expect(error).toMatchObject({ failure: 'upstream_error' });
      expect(stub.calls).toHaveLength(1);
    });

    it('moves_to_the_next_upstream_when_the_request_provably_never_left', async () => {
      const first = imageProviderAt(HOST.primary);
      const second = imageProviderAt(HOST.secondary);
      const firstKey = addCredential(first.id, 'a');
      addCredential(second.id, 'c');
      const stub = createStub((call) => {
        if (call.origin === HOST.primary) throw networkError('ECONNREFUSED');
        return okImage();
      });

      const won = await runImage(stub);

      expect(won.provider.id).toBe(second.id);
      expect(stub.calls).toHaveLength(2);
      expect(healthOf(firstKey.id)).toMatchObject({ health: 'unknown', failures: 0 });
    });

    it('retries_an_idempotent_read_on_the_next_upstream_after_a_502', async () => {
      const first = unsplashProviderAt(HOST.primary);
      const second = unsplashProviderAt(HOST.secondary, { name: 'Second' });
      addCredential(first.id, 'a');
      addCredential(second.id, 'c');
      const stub = createStub((call) =>
        call.origin === HOST.primary
          ? textReply('bad gateway', 502)
          : jsonReply({ total: 0, total_pages: 0, results: [] }),
      );
      const plan = planCandidates({
        capabilityId: 'image_search',
        raw: { query: 'cats' },
        now: Date.now(),
        adapterFor: getImageSearchAdapter,
      });

      const won = await runAttempts<SearchPage<ImageSearchItem>>({
        candidates: plan.providers,
        call: plan.call as never,
        idempotent: true,
        fetchImpl: stub.fetchImpl,
      });

      expect(won.provider.id).toBe(second.id);
      expect(stub.calls).toHaveLength(2);
    });

    it.each([
      ['ENOTFOUND', 'not_sent'],
      ['EAI_AGAIN', 'not_sent'],
      ['ECONNREFUSED', 'not_sent'],
      ['ENETUNREACH', 'not_sent'],
      ['EHOSTUNREACH', 'not_sent'],
      ['ERR_SSL_WRONG_VERSION_NUMBER', 'not_sent'],
      ['ERR_TLS_CERT_ALTNAME_INVALID', 'not_sent'],
      ['CERT_HAS_EXPIRED', 'not_sent'],
      ['UNABLE_TO_VERIFY_LEAF_SIGNATURE', 'not_sent'],
      ['DEPTH_ZERO_SELF_SIGNED_CERT', 'not_sent'],
      ['ECONNRESET', 'maybe_sent'],
      // A bare `ETIMEDOUT` carries no syscall: it may have been raised after the write.
      ['ETIMEDOUT', 'maybe_sent'],
      ['UND_ERR_BODY_TIMEOUT', 'maybe_sent'],
      ['UND_ERR_HEADERS_TIMEOUT', 'maybe_sent'],
      // undici's connect timeout can only be reached before the socket exists.
      ['UND_ERR_CONNECT_TIMEOUT', 'not_sent'],
    ])('reads_the_network_code_%s_as_%s', (code, expected) => {
      expect(networkPhaseOf(networkError(code))).toBe(expected);
      expect(networkPhaseOf(Object.assign(new Error('direct'), { code }))).toBe(expected);
    });

    it.each(['connect', 'lookup', 'getaddrinfo'])(
      'reads_a_%s_timeout_as_not_sent_whatever_its_code',
      (syscall) => {
        const failure = Object.assign(new Error(`connect ETIMEDOUT 180.184.47.154:443`), {
          code: 'ETIMEDOUT',
          syscall,
        });
        expect(networkPhaseOf(new Error('fetch failed', { cause: failure }))).toBe('not_sent');
      },
    );

    it('reads_a_happy_eyeballs_aggregate_as_not_sent_when_every_address_died_connecting', () => {
      // The exact shape this gateway produced in production: one slow IPv4 address abandoned
      // after the 250 ms window, one unreachable IPv6 address, and an outer `ETIMEDOUT` that
      // alone says nothing about whether the request left.
      const aggregate = Object.assign(
        new AggregateError([
          Object.assign(new Error('connect ETIMEDOUT 180.184.47.154:443'), {
            code: 'ETIMEDOUT',
            errno: -110,
            syscall: 'connect',
            address: '180.184.47.154',
            port: 443,
          }),
          Object.assign(new Error('connect ENETUNREACH 2406:d440:104:e717::2:443'), {
            code: 'ENETUNREACH',
            errno: -101,
            syscall: 'connect',
          }),
        ]),
        { code: 'ETIMEDOUT' },
      );

      expect(networkPhaseOf(new TypeError('fetch failed', { cause: aggregate }))).toBe('not_sent');
    });

    it('keeps_a_timeout_after_the_write_as_possibly_sent', () => {
      const afterWrite = Object.assign(new Error('read ETIMEDOUT'), {
        code: 'ETIMEDOUT',
        syscall: 'read',
      });
      expect(networkPhaseOf(new Error('fetch failed', { cause: afterWrite }))).toBe('maybe_sent');
    });

    it('treats_an_error_without_a_code_as_possibly_delivered', () => {
      expect(networkPhaseOf(new Error('boom'))).toBe('maybe_sent');
      expect(networkPhaseOf('not even an error')).toBe('maybe_sent');
    });
  });

  describe('the call timeout on the direct path (RV-3)', () => {
    it('ends_a_paid_call_by_the_upstream_timeout_when_the_body_never_comes', async () => {
      const provider = imageProviderAt(HOST.primary, { timeoutMs: 1000 });
      addCredential(provider.id, 'a');
      addCredential(provider.id, 'b');
      const stub = createStub((_call, init) => stalledReply(init.signal));
      const startedAt = performance.now();

      const error = await failureOf(runImage(stub));

      const elapsed = performance.now() - startedAt;
      expect(error).toMatchObject({ failure: 'submission_unknown' });
      expect(elapsed).toBeGreaterThanOrEqual(900);
      expect(elapsed).toBeLessThan(5000);
      expect(stub.calls).toHaveLength(1);
    });

    it('ends_a_body_that_ignores_the_abort_signal_by_the_timeout_too', async () => {
      // The egress dialer drops its abort listener once the headers are in, so the body of a
      // call through a node never errors by itself: the orchestrator has to stop reading.
      const provider = imageProviderAt(HOST.primary, { timeoutMs: 1000 });
      addCredential(provider.id, 'a');
      const stub = createStub(() => new Response(new ReadableStream<Uint8Array>({ start() {} })));
      const startedAt = performance.now();

      const error = await failureOf(runImage(stub));

      expect(error).toMatchObject({ failure: 'submission_unknown' });
      expect(performance.now() - startedAt).toBeLessThan(5000);
      expect(stub.calls).toHaveLength(1);
    });

    it('ends_a_read_by_the_upstream_timeout_and_reports_a_timeout', async () => {
      const provider = unsplashProviderAt(HOST.primary, { timeoutMs: 1000 });
      addCredential(provider.id, 'a');
      const stub = createStub((_call, init) => stalledReply(init.signal));
      const plan = planCandidates({
        capabilityId: 'image_search',
        raw: { query: 'cats' },
        now: Date.now(),
        adapterFor: getImageSearchAdapter,
      });

      const error = await failureOf(
        runAttempts<SearchPage<ImageSearchItem>>({
          candidates: plan.providers,
          call: plan.call as never,
          idempotent: true,
          fetchImpl: stub.fetchImpl,
        }),
      );

      expect(error).toMatchObject({ failure: 'timeout' });
    });

    it('releases_the_concurrency_slot_when_the_upstream_stalls_after_its_headers', async () => {
      process.env.MEDIA_MAX_INFLIGHT_PER_CALLER = '1';
      const provider = imageProviderAt(HOST.primary, { timeoutMs: 1000 });
      addCredential(provider.id, 'a');
      let isFirstPost = true;
      const stub = createStub((call, init) => {
        if (call.path !== ARK_IMAGE_PATH) return pngReply();
        if (!isFirstPost) return okImage();
        isFirstPost = false;
        return stalledReply(init.signal);
      });
      const caller = memberCaller();
      const request = {
        caller,
        path: '/api/v1/media/images/generations',
        fetchImpl: stub.fetchImpl,
      };

      const stalled = generateImages({ ...request, body: { prompt: 'a cat' } });
      const refused = generateImages({ ...request, body: { prompt: 'a dog' } });
      await expect(refused).rejects.toMatchObject({ code: 'too_many_inflight' });
      await expect(stalled).rejects.toMatchObject({ failure: 'submission_unknown' });

      const afterwards = await generateImages({ ...request, body: { prompt: 'a bird' } });
      expect(afterwards.assets).toHaveLength(1);
    });
  });

  describe('stop conditions', () => {
    it('never_tries_more_upstreams_than_the_configured_maximum', async () => {
      process.env.MEDIA_MAX_PROVIDER_ATTEMPTS = '2';
      const hosts = [HOST.primary, HOST.secondary, HOST.tertiary, HOST.canary];
      for (const [index, host] of hosts.entries()) {
        addCredential(imageProviderAt(host, { name: `Upstream ${index}` }).id, `k${index}`);
      }
      const stub = createStub(() => textReply('overloaded', 503));

      const error = await failureOf(runImage(stub));

      expect(error).toMatchObject({ failure: 'upstream_error' });
      expect(stub.calls.map((call) => call.origin)).toEqual([HOST.primary, HOST.secondary]);
    });

    it('never_tries_more_credentials_than_key_max_attempts_per_upstream', async () => {
      const provider = imageProviderAt(HOST.primary, { keyMaxAttempts: 2 });
      for (const tag of ['a', 'b', 'c', 'd']) addCredential(provider.id, tag);
      const stub = createStub(() => textReply('bad key', 401));

      const error = await failureOf(runImage(stub));

      expect(error).toMatchObject({ failure: 'invalid_credentials', attempts: 2 });
      expect(stub.calls.map(tagOf)).toEqual(['a', 'b']);
    });

    it('bounds_the_total_by_upstreams_times_credentials', async () => {
      process.env.MEDIA_MAX_PROVIDER_ATTEMPTS = '2';
      const hosts = [HOST.primary, HOST.secondary, HOST.tertiary];
      hosts.forEach((host, index) => {
        const provider = imageProviderAt(host, { name: `Upstream ${index}`, keyMaxAttempts: 2 });
        for (const tag of ['a', 'b', 'c']) addCredential(provider.id, `${index}${tag}`);
      });
      const stub = createStub(() => textReply('bad key', 401));

      await failureOf(runImage(stub));

      expect(stub.calls).toHaveLength(4);
      expect(new Set(stub.calls.map((call) => call.origin))).toEqual(
        new Set([HOST.primary, HOST.secondary]),
      );
    });

    it('fails_without_a_call_when_an_upstream_has_no_credential', async () => {
      imageProviderAt(HOST.primary);
      const stub = createStub(okImage);

      const error = await failureOf(runImage(stub));

      expect(error).toMatchObject({ failure: 'upstream_misconfigured' });
      expect(stub.calls).toHaveLength(0);
    });

    it('reports_a_redirect_as_a_misconfigured_endpoint_without_following_it', async () => {
      const provider = imageProviderAt(HOST.primary);
      const credential = addCredential(provider.id, 'a');
      addCredential(provider.id, 'b');
      const stub = createStub(
        () => new Response(null, { status: 301, headers: { location: `${HOST.canary}/x` } }),
      );

      const error = await failureOf(runImage(stub));

      expect(error).toMatchObject({ failure: 'upstream_misconfigured', upstreamStatus: 301 });
      expect(stub.calls).toHaveLength(1);
      expect(stub.calls[0]?.redirect).toBe('manual');
      expect(healthOf(credential.id)).toMatchObject({ health: 'unknown', failures: 0 });
    });

    it('rethrows_an_engine_failure_without_blaming_the_key_or_moving_on', async () => {
      const first = imageProviderAt(HOST.primary);
      const second = imageProviderAt(HOST.secondary);
      const credential = addCredential(first.id, 'a');
      addCredential(second.id, 'c');
      const stub = createStub(() => {
        throw new EgressEngineError('the egress core is not enabled');
      });

      const error = await failureOf(runImage(stub));

      expect(error).toBeInstanceOf(EgressEngineError);
      expect(stub.calls).toHaveLength(1);
      expect(healthOf(credential.id)).toMatchObject({ health: 'unknown', failures: 0 });
    });

    it('does_not_rotate_after_an_unusable_success_payload', async () => {
      const provider = imageProviderAt(HOST.primary);
      addCredential(provider.id, 'a');
      addCredential(provider.id, 'b');
      const stub = createStub(() => jsonReply({ data: [] }));

      const error = await failureOf(runImage(stub));

      expect(error).toMatchObject({ failure: 'invalid_provider_response' });
      expect(stub.calls).toHaveLength(1);
    });
  });

  describe('the egress plan (AC-13)', () => {
    it('refuses_to_call_directly_when_the_airport_pool_is_empty', async () => {
      const provider = imageProviderAt(HOST.primary);
      const credential = addCredential(provider.id, 'a');
      bindToEmptyAirport(provider.id, false);
      const stub = createStub(okImage);

      const error = await failureOf(runImage(stub));

      expect(error).toBeInstanceOf(EgressError);
      expect(stub.calls).toHaveLength(0);
      expect(healthOf(credential.id)).toMatchObject({ health: 'unknown', failures: 0 });
      expect(
        queryAll(
          "SELECT 1 FROM capability_events WHERE credential_id = ? AND kind = 'health_changed'",
          [credential.id],
        ),
      ).toHaveLength(0);
    });

    it('serves_from_the_next_upstream_when_the_first_has_no_egress_node', async () => {
      const bound = imageProviderAt(HOST.primary);
      const free = imageProviderAt(HOST.secondary);
      addCredential(bound.id, 'a');
      addCredential(free.id, 'c');
      bindToEmptyAirport(bound.id, false);
      const stub = createStub(okImage);

      const won = await runImage(stub);

      expect(won.provider.id).toBe(free.id);
      expect(won.providerAttempts).toBe(2);
      expect(stub.calls.map((call) => call.origin)).toEqual([HOST.secondary]);
    });

    it('falls_back_to_a_direct_call_only_when_the_binding_allows_it', async () => {
      const provider = imageProviderAt(HOST.primary);
      addCredential(provider.id, 'a');
      bindToEmptyAirport(provider.id, true);
      const stub = createStub(okImage);

      const won = await runImage(stub);

      expect(stub.calls).toHaveLength(1);
      expect(won.egress).toBeNull();
    });
  });

  describe('the caller leaving', () => {
    it.each(['before_the_answer', 'while_the_body_streams'])(
      'ends_as_aborted_and_books_nothing_%s',
      async (moment) => {
        const provider = imageProviderAt(HOST.primary);
        const first = addCredential(provider.id, 'a');
        const second = addCredential(provider.id, 'b');
        const controller = new AbortController();
        const stub = createStub((_call, init) => {
          controller.abort();
          if (moment === 'before_the_answer') throw new DOMException('aborted', 'AbortError');
          return stalledReply(init.signal);
        });

        const error = await failureOf(runImage(stub, { signal: controller.signal }));

        expect(error).toMatchObject({ failure: 'aborted' });
        expect(stub.calls).toHaveLength(1);
        for (const credential of [first, second]) {
          expect(healthOf(credential.id)).toMatchObject({ health: 'unknown', failures: 0 });
        }
      },
    );

    it('combines_the_caller_signal_with_the_upstream_timeout', async () => {
      const controller = new AbortController();
      const combined = attemptSignal(controller.signal, 60_000);
      expect(combined.aborted).toBe(false);
      controller.abort();
      expect(combined.aborted).toBe(true);
      expect(attemptSignal(undefined, 60_000).aborted).toBe(false);
    });
  });

  describe('pinned and preferred credentials', () => {
    it('uses_a_pinned_credential_even_when_it_is_disabled_or_expired', async () => {
      const provider = imageProviderAt(HOST.primary);
      const other = imageProviderAt(HOST.secondary);
      const pinned = addCredential(provider.id, 'a', { enabled: false });
      patchCredential(pinned.id, { expires_at: 1 });
      addCredential(provider.id, 'b');
      addCredential(other.id, 'c');
      const stub = createStub(okImage);

      const won = await runImage(stub, { pinnedCredentialId: pinned.id });

      expect(won.credentialId).toBe(pinned.id);
      expect(stub.calls.map(tagOf)).toEqual(['a']);
    });

    it('tries_nothing_else_when_the_pinned_credential_fails', async () => {
      const provider = imageProviderAt(HOST.primary);
      const other = imageProviderAt(HOST.secondary);
      const pinned = addCredential(provider.id, 'a');
      addCredential(provider.id, 'b');
      addCredential(other.id, 'c');
      const stub = createStub(() => textReply('bad key', 401));

      const error = await failureOf(runImage(stub, { pinnedCredentialId: pinned.id }));

      expect(error).toMatchObject({ failure: 'invalid_credentials' });
      expect(stub.calls.map(tagOf)).toEqual(['a']);
    });

    it('tries_the_preferred_credential_first_even_when_it_is_disabled', async () => {
      const provider = imageProviderAt(HOST.primary);
      const preferred = addCredential(provider.id, 'a', { enabled: false });
      addCredential(provider.id, 'b');
      addCredential(provider.id, 'c');
      const stub = createStub((call) =>
        tagOf(call) === 'a' ? textReply('bad key', 401) : okImage(),
      );

      const won = await runImage(stub, { preferredCredentialId: preferred.id });

      expect(stub.calls.map(tagOf)).toEqual(['a', 'b']);
      expect(won.credentialId).not.toBe(preferred.id);
    });

    it('ignores_a_preferred_credential_that_no_longer_exists', async () => {
      const provider = imageProviderAt(HOST.primary);
      addCredential(provider.id, 'a');
      const stub = createStub(okImage);

      await runImage(stub, { preferredCredentialId: 'deleted-credential' });

      expect(stub.calls.map(tagOf)).toEqual(['a']);
    });
  });

  describe('secrets', () => {
    const SECRET = '7c3a9f5e-0d4b-4a6e-9f12-3b8d6e5a1c70';

    function addPlainSecret(providerId: string): string {
      const report = createCapabilityCredential(providerId, { key: SECRET }, ADMIN_CONTEXT);
      return report.credentialIds[0] ?? '';
    }

    function everythingStored(): string {
      const events = queryAll<{ detail: string | null }>('SELECT detail FROM capability_events');
      const credentials = queryAll<{ last_error: string | null }>(
        'SELECT last_error FROM capability_credentials',
      );
      return JSON.stringify({ events, credentials, logs: readLogRows() });
    }

    it('keeps_the_key_out_of_error_database_and_log_when_an_upstream_echoes_it', async () => {
      const provider = imageProviderAt(HOST.primary);
      const credentialId = addPlainSecret(provider.id);
      const stub = createStub(() =>
        jsonReply({ error: { message: `invalid api key ${SECRET}, Bearer ${SECRET}` } }, 401),
      );

      const error = await failureOf(runImage(stub));

      expect(error).toBeInstanceOf(CapabilityRequestError);
      expect((error as Error).message).not.toContain(SECRET);
      expect(healthOf(credentialId).error ?? '').not.toContain(SECRET);
      expect(everythingStored()).not.toContain(SECRET);
    });

    it('keeps_the_key_out_of_the_error_when_the_network_error_names_it', async () => {
      const provider = imageProviderAt(HOST.primary);
      addPlainSecret(provider.id);
      const stub = createStub(() => {
        throw new Error(`socket closed while sending Authorization: Bearer ${SECRET}`);
      });

      const error = await failureOf(runImage(stub));

      expect((error as Error).message).not.toContain(SECRET);
      expect(everythingStored()).not.toContain(SECRET);
    });
  });
});

describe('generateImages through runAttempts', () => {
  let world: GatewayWorld;

  beforeEach(() => {
    world = openWorld();
  });

  afterEach(() => {
    closeWorld(world);
  });

  it('keeps_the_key_of_the_winning_call_in_the_request_header_only', async () => {
    const provider = imageProviderAt(HOST.primary);
    addCredential(provider.id, 'a');
    const stub = createStub((call) => (call.path === ARK_IMAGE_PATH ? okImage() : pngReply()));

    const result = await generateImages({
      caller: memberCaller(),
      body: { prompt: 'a cat' },
      path: '/api/v1/media/images/generations',
      fetchImpl: stub.fetchImpl,
    });

    const post = stub.calls.find((call) => call.path === ARK_IMAGE_PATH);
    expect(post?.headers.authorization).toBe(`Bearer ${keyFor('a')}`);
    expect(JSON.stringify(result)).not.toContain(keyFor('a'));
  });
});

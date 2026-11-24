import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { execute } from '@/lib/db';
import { EgressError } from '@/lib/egress/types';
import {
  setCapabilityDefaultLimit,
  setCapabilityEnabled,
  setCapabilityGrant,
} from '@/lib/media/catalog';
import { storeAssetFromBytes } from '@/lib/media/assets/store';
import { AssetMimeError, MediaValidationError } from '@/lib/media/errors';
import { generateImages, type ImageRequest } from '@/lib/media/gateway/generate-image';
import type { MediaCaller } from '@/lib/media/types';
import { addCredential } from '../pool-fixtures';
import { adminCaller, memberCaller, memberKeyCaller, systemKeyCaller } from '../caller-fixtures';
import { listFiles, pngOfLength, setMediaEnv } from '../assets/fixtures';
import {
  ARK_IMAGE_PATH,
  CDN,
  HOST,
  bindToEmptyAirport,
  closeWorld,
  countRows,
  createImageStub,
  createStub,
  imageProviderAt,
  jsonReply,
  openWorld,
  pngReply,
  quotaUsed,
  readLogRows,
  stalledReply,
  textReply,
  type GatewayWorld,
  type StubUpstream,
} from './gateway-fixtures';

const PATH = '/api/v1/media/images/generations';
const DAY_MS = 86_400_000;

const sensitiveContentReply = (): Response =>
  jsonReply({ error: { message: 'sensitive content' } }, 400);

async function failureOf(promise: Promise<unknown>): Promise<unknown> {
  try {
    await promise;
  } catch (error) {
    return error;
  }
  throw new Error('expected the call to fail');
}

/** Switch the upstream at `origin` off: nothing is left to serve the capability. */
function disableProvider(origin: string): void {
  execute('UPDATE capability_providers SET enabled = 0 WHERE base_url = ?', [origin]);
}

describe('generateImages', () => {
  let world: GatewayWorld;
  let caller: MediaCaller;

  function generate(
    stub: StubUpstream,
    body: Record<string, unknown>,
    overrides: Partial<ImageRequest> = {},
  ) {
    return generateImages({ caller, body, path: PATH, fetchImpl: stub.fetchImpl, ...overrides });
  }

  function posts(stub: StubUpstream) {
    return stub.calls.filter((call) => call.path === ARK_IMAGE_PATH);
  }

  beforeEach(() => {
    world = openWorld();
    caller = memberCaller();
    addCredential(imageProviderAt(HOST.primary).id, 'a');
  });

  afterEach(() => {
    closeWorld(world);
  });

  describe('a batch', () => {
    it('makes_one_single_image_call_per_requested_image', async () => {
      const stub = createImageStub();

      const result = await generate(stub, { prompt: 'a red apple', count: 3 });

      expect(result.assets).toHaveLength(3);
      expect(result.failed).toBe(0);
      expect(result.errors).toEqual([]);
      expect(result.model).toBe('doubao-seedream-5-0-260128');
      expect(posts(stub)).toHaveLength(3);
      for (const post of posts(stub)) expect(JSON.parse(post.body ?? '{}')).toMatchObject({ n: 1 });
      expect(quotaUsed(caller, 'ai_image')).toBe(3);
    });

    it('runs_at_most_two_calls_at_a_time', async () => {
      let inFlight = 0;
      let peak = 0;
      const stub = createStub(async (call) => {
        if (call.path !== ARK_IMAGE_PATH) return pngReply(inFlight);
        inFlight += 1;
        peak = Math.max(peak, inFlight);
        await new Promise((resolve) => setTimeout(resolve, 20));
        inFlight -= 1;
        const name = Math.random().toString(16).slice(2);
        return jsonReply({ data: [{ url: `${CDN}/out/${name}.png` }] });
      });

      await generate(stub, { prompt: 'a red apple', count: 4 });

      expect(posts(stub)).toHaveLength(4);
      expect(peak).toBe(2);
    });

    it('answers_with_a_partial_result_and_refunds_the_failed_image', async () => {
      const stub = createImageStub((index) =>
        index === 1 ? jsonReply({ error: { message: 'sensitive content' } }, 400) : null,
      );

      const result = await generate(stub, { prompt: 'a red apple', count: 3 });

      expect(result.assets).toHaveLength(2);
      expect(result.failed).toBe(1);
      expect(result.errors).toHaveLength(1);
      expect(result.errors[0]?.code).toBe('content_rejected');
      expect(quotaUsed(caller, 'ai_image')).toBe(2);
      const rows = readLogRows();
      expect(rows).toHaveLength(1);
      expect(rows[0]).toMatchObject({ status: 200, error: null, capability: 'ai_image' });
    });

    it('words_a_failed_entry_without_the_upstream_status_or_body', async () => {
      const stub = createImageStub((index) =>
        index === 1 ? textReply('stub: induced image failure', 500) : null,
      );

      const result = await generate(stub, { prompt: 'a red apple', count: 2 });

      expect(result.errors).toEqual([
        { code: 'upstream_unavailable', message: 'the provider failed; try again later' },
      ]);
    });

    it('does_not_tell_the_client_why_an_operator_side_failure_happened', async () => {
      const stub = createImageStub((index) => (index === 1 ? textReply('bad key', 401) : null));

      const result = await generate(stub, { prompt: 'a red apple', count: 2 });

      expect(result.failed).toBe(1);
      expect(result.errors[0]?.code).toBe('capability_unavailable');
      const text = JSON.stringify(result.errors);
      expect(text).not.toMatch(/credential|HTTP 401|bad key/i);
    });

    it('fails_with_the_first_error_refunds_everything_and_logs_once_when_all_fail', async () => {
      const stub = createImageStub(() => sensitiveContentReply());

      const error = await failureOf(generate(stub, { prompt: 'a red apple', count: 3 }));

      expect(error).toMatchObject({ failure: 'content_rejected' });
      expect(quotaUsed(caller, 'ai_image')).toBe(0);
      const rows = readLogRows();
      expect(rows).toHaveLength(1);
      expect(rows[0]).toMatchObject({ status: 422, error: 'content_rejected' });
      // F5' covers every capability, not only the video submitter: an answered failure keeps
      // the classifier's sentence, which leads with the status the upstream actually sent
      // (400 here, while the client is told the documented 422 for `content_rejected`).
      expect(rows[0]?.error_detail).toContain('HTTP 400: the upstream moderation refused');
      expect(countRows('media_assets')).toBe(0);
    });

    it('keeps_the_quota_spent_when_the_caller_hangs_up_after_the_request_went_out', async () => {
      // The upstream already has the request and may bill it: refunding the unit would make
      // "send, then disconnect" a free paid call.
      const hangUp = new AbortController();
      const stub = createStub((call, init) => {
        if (call.path !== ARK_IMAGE_PATH) return pngReply(0);
        setTimeout(() => hangUp.abort(), 15);
        return stalledReply(init.signal);
      });

      const error = await failureOf(
        generate(stub, { prompt: 'a red apple' }, { signal: hangUp.signal }),
      );

      expect(error).toMatchObject({ failure: 'aborted' });
      expect(quotaUsed(caller, 'ai_image')).toBe(1);
    });

    it('refuses_an_account_that_is_already_at_its_storage_cap_before_calling_the_upstream', async () => {
      setMediaEnv({ MEDIA_USER_STORAGE_MB: '1' });
      await storeAssetFromBytes(pngOfLength(1024 * 1024, 7), {
        owner: { userId: 'user-1', apiKeyId: null, isAdmin: false },
        origin: 'generated',
        declaredMime: 'image/png',
        now: Date.now(),
      });
      const stub = createImageStub();

      const error = await failureOf(generate(stub, { prompt: 'a red apple', count: 2 }));

      expect(error).toMatchObject({ code: 'storage_quota_exceeded' });
      expect(posts(stub)).toHaveLength(0);
      expect(quotaUsed(caller, 'ai_image')).toBe(0);
    });

    it('keeps_the_quota_spent_when_a_delivered_image_does_not_fit_the_storage_cap', async () => {
      setMediaEnv({ MEDIA_USER_STORAGE_MB: '1' });
      // 100 bytes of room: the pre-check (one byte) passes, the 256-byte image cannot be kept.
      await storeAssetFromBytes(pngOfLength(1024 * 1024 - 100, 7), {
        owner: { userId: 'user-1', apiKeyId: null, isAdmin: false },
        origin: 'generated',
        declaredMime: 'image/png',
        now: Date.now(),
      });
      const stub = createImageStub();

      const error = await failureOf(generate(stub, { prompt: 'a red apple' }));

      expect(error).toMatchObject({ code: 'storage_quota_exceeded' });
      // The upstream did the work and was paid for it: refunding would make a full account a
      // free way to repeat paid calls.
      expect(posts(stub)).toHaveLength(1);
      expect(quotaUsed(caller, 'ai_image')).toBe(1);
    });

    it('does_not_read_a_reference_file_for_a_caller_the_tier_refuses', async () => {
      setCapabilityGrant('ai_image', 'standard', false, 'test');
      const stub = createImageStub();

      const error = await failureOf(
        generate(stub, {
          prompt: 'a red apple',
          referenceImage: '/api/v1/media/assets/00000000-0000-4000-8000-000000000000',
        }),
      );

      // A refused caller is told so; the reference is never looked at (it does not exist here,
      // which would have been a 400 had it been resolved first).
      expect(error).toMatchObject({ code: 'tier_denied' });
      expect(posts(stub)).toHaveLength(0);
    });

    it('keeps_the_quota_spent_when_a_gateway_error_leaves_the_outcome_unknown', async () => {
      const stub = createImageStub(() => textReply('stub: bad gateway', 504));

      const error = await failureOf(generate(stub, { prompt: 'a red apple' }));

      expect(error).toMatchObject({ failure: 'submission_unknown' });
      expect(posts(stub)).toHaveLength(1);
      expect(quotaUsed(caller, 'ai_image')).toBe(1);
    });

    it('refunds_only_the_provably_undelivered_images_of_a_partial_batch', async () => {
      const stub = createImageStub((index) =>
        index === 0 ? sensitiveContentReply() : index === 1 ? textReply('stub: gateway', 504) : null,
      );

      const result = await generate(stub, { prompt: 'a red apple', count: 3 });

      expect(result.assets).toHaveLength(1);
      expect(result.failed).toBe(2);
      // 3 reserved, the refused one goes back, the one with an unknown outcome stays spent.
      expect(quotaUsed(caller, 'ai_image')).toBe(2);
    });

    it('stores_each_image_for_the_caller_with_the_prompt_as_its_title', async () => {
      const stub = createImageStub();

      const result = await generate(stub, { prompt: 'a red apple on a table' });

      const asset = result.assets[0];
      expect(asset).toMatchObject({
        kind: 'image',
        mime: 'image/png',
        origin: 'generated',
        capability_id: 'ai_image',
        user_id: 'user-1',
        title: 'a red apple on a table',
      });
      expect(Number(asset?.expires_at) - Number(asset?.created_at)).toBe(30 * DAY_MS);
    });

    it.each([
      ['an API key of a member', memberKeyCaller(), 'user-1', 'key-member-1'],
      ['a system-level key', systemKeyCaller(), null, 'key-system-1'],
    ])('files_the_asset_under_%s', async (_label, who, userId, apiKeyId) => {
      const stub = createImageStub();

      const result = await generate(stub, { prompt: 'a red apple' }, { caller: who });

      expect(result.assets[0]).toMatchObject({ user_id: userId, owner_api_key_id: apiKeyId });
    });

    it('fails_the_batch_when_the_artifact_is_not_an_image', async () => {
      const stub = createStub((call) =>
        call.path === ARK_IMAGE_PATH
          ? jsonReply({ data: [{ url: `${CDN}/out/0.png` }] })
          : new Response('<!doctype html><html></html>', {
              headers: { 'content-type': 'text/html' },
            }),
      );

      const error = await failureOf(generate(stub, { prompt: 'a red apple' }));

      expect(error).toBeInstanceOf(AssetMimeError);
      expect(quotaUsed(caller, 'ai_image')).toBe(0);
      expect(countRows('media_assets')).toBe(0);
      expect(listFiles(world.assetsRoot)).toEqual([]);
    });
  });

  describe('the egress plan of the download (L-18)', () => {
    it('downloads_through_the_plan_of_the_upstream_that_generated_the_image', async () => {
      const provider = imageProviderAt(HOST.secondary, { name: 'Bound' });
      addCredential(provider.id, 'b');
      // The first upstream is taken out of the picture so the bound one serves the call.
      disableProvider(HOST.primary);
      const stub = createImageStub(() => {
        bindToEmptyAirport(provider.id, false);
        return null;
      });

      const error = await failureOf(generate(stub, { prompt: 'a red apple' }));

      expect(error).toBeInstanceOf(EgressError);
      expect(stub.callsTo(CDN)).toHaveLength(0);
      expect(readLogRows()[0]).toMatchObject({ status: 503, error: 'egress_unavailable' });
    });
  });

  describe('reference images', () => {
    it('hands_a_site_asset_to_the_upstream_as_a_data_uri_without_any_fetch', async () => {
      const source = await storeAssetFromBytes(pngOfLength(512, 9), {
        owner: { userId: 'user-1', apiKeyId: null, isAdmin: false },
        origin: 'generated',
        declaredMime: 'image/png',
      });
      const stub = createImageStub();

      await generate(stub, {
        prompt: 'a red apple',
        referenceImage: `/api/v1/media/assets/${source?.id}`,
      });

      const sent = JSON.parse(posts(stub)[0]?.body ?? '{}') as { image?: string };
      expect(sent.image).toMatch(/^data:image\/png;base64,/);
      // One create call and the download of its result: nothing was fetched for the reference.
      expect(stub.calls).toHaveLength(2);
      expect(stub.calls.some((call) => call.url.includes('/api/v1/media/assets'))).toBe(false);
    });

    it('passes_a_public_url_through_unchanged', async () => {
      const stub = createImageStub();

      await generate(stub, { prompt: 'a red apple', referenceImage: 'https://example.com/in.png' });

      const sent = JSON.parse(posts(stub)[0]?.body ?? '{}') as { image?: string };
      expect(sent.image).toBe('https://example.com/in.png');
    });

    it("rejects_somebody_else's_asset_before_anything_is_spent", async () => {
      const foreign = await storeAssetFromBytes(pngOfLength(512, 10), {
        owner: { userId: 'someone-else', apiKeyId: null, isAdmin: false },
        origin: 'generated',
        declaredMime: 'image/png',
      });
      const stub = createImageStub();

      const error = await failureOf(
        generate(stub, {
          prompt: 'a red apple',
          referenceImage: `/api/v1/media/assets/${foreign?.id}`,
        }),
      );

      expect(error).toBeInstanceOf(MediaValidationError);
      expect(error).toMatchObject({ code: 'invalid_request', field: 'referenceImage' });
      expect(stub.calls).toHaveLength(0);
      expect(quotaUsed(caller, 'ai_image')).toBe(0);
    });
  });

  describe('refusals never reach the upstream (AC-5)', () => {
    it.each([
      [
        'a_disabled_capability',
        () => setCapabilityEnabled('ai_image', false, 'test'),
        'capability_disabled',
      ],
      [
        'a_tier_without_the_grant',
        () => setCapabilityGrant('ai_image', 'standard', false, 'test'),
        'tier_denied',
      ],
      [
        'a_spent_daily_quota',
        () => setCapabilityDefaultLimit('ai_image', 1, 'test'),
        'quota_exceeded',
      ],
    ])('refuses_%s_with_zero_upstream_calls_and_no_quota_spent', async (_name, arrange, code) => {
      arrange();
      const stub = createImageStub();

      const error = await failureOf(generate(stub, { prompt: 'a red apple', count: 2 }));

      expect(error).toMatchObject({ code });
      expect(stub.calls).toHaveLength(0);
      expect(quotaUsed(caller, 'ai_image')).toBe(0);
    });

    it('refuses_an_unconfigured_capability_with_zero_upstream_calls', async () => {
      const stub = createImageStub();
      const empty = memberCaller({ userId: 'user-2', key: 'user:user-2' });
      setCapabilityEnabled('ai_image', true, 'test');
      // With the only upstream switched off nothing is left to serve the capability.
      disableProvider(HOST.primary);

      const error = await failureOf(generate(stub, { prompt: 'a red apple' }, { caller: empty }));

      expect(error).toMatchObject({ code: 'capability_not_configured' });
      expect(stub.calls).toHaveLength(0);
    });

    it('answers_too_many_inflight_for_a_third_parallel_call_of_the_same_caller', async () => {
      let release: () => void = () => undefined;
      const gate = new Promise<void>((resolve) => {
        release = resolve;
      });
      const stub = createStub(async (call) => {
        if (call.path !== ARK_IMAGE_PATH) return pngReply(1);
        await gate;
        return jsonReply({ data: [{ url: `${CDN}/out/${posts(stub).length}.png` }] });
      });

      const running = [generate(stub, { prompt: 'one' }), generate(stub, { prompt: 'two' })];
      const refused = await failureOf(generate(stub, { prompt: 'three' }));
      release();
      await Promise.all(running);

      expect(refused).toMatchObject({ code: 'too_many_inflight' });
      expect(posts(stub)).toHaveLength(2);
      // The refused call took nothing: two images were generated, two units were spent.
      expect(quotaUsed(caller, 'ai_image')).toBe(2);
    });

    it('exempts_an_administrator_from_the_daily_quota', async () => {
      setCapabilityDefaultLimit('ai_image', 1, 'test');
      const stub = createImageStub();

      const result = await generate(
        stub,
        { prompt: 'a red apple', count: 2 },
        { caller: adminCaller() },
      );

      expect(result.assets).toHaveLength(2);
      expect(countRows('capability_quotas')).toBe(0);
    });
  });

  describe('bad requests', () => {
    it.each([0, 5, 1.5, '2'])('rejects_count_%s_and_names_the_field', async (count) => {
      const stub = createImageStub();

      const error = await failureOf(generate(stub, { prompt: 'a red apple', count }));

      expect(error).toBeInstanceOf(MediaValidationError);
      expect(error).toMatchObject({ code: 'invalid_request', field: 'count' });
      expect(stub.calls).toHaveLength(0);
    });

    it('rejects_an_unknown_size_gives_the_quota_back_and_frees_the_slot', async () => {
      process.env.MEDIA_MAX_INFLIGHT_PER_CALLER = '1';
      const stub = createImageStub();

      const error = await failureOf(generate(stub, { prompt: 'a red apple', size: '9999x9999' }));
      const retry = await generate(stub, { prompt: 'a red apple' });

      expect(error).toMatchObject({ code: 'invalid_request', field: 'size' });
      expect(retry.assets).toHaveLength(1);
      expect(quotaUsed(caller, 'ai_image')).toBe(1);
    });

    it('rejects_a_missing_prompt', async () => {
      const stub = createImageStub();

      const error = await failureOf(generate(stub, {}));

      expect(error).toMatchObject({ code: 'invalid_request', field: 'prompt' });
      expect(stub.calls).toHaveLength(0);
    });
  });
});

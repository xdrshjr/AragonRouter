import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { queryAll, queryOne } from '@/lib/db';
import { authorizeCapabilityAccess } from '@/lib/media/access';
import { getAsset } from '@/lib/media/assets/repository';
import { setCapabilityEnabled } from '@/lib/media/catalog';
import {
  CapabilityNotFoundError,
  ConfirmRequiredError,
  NoCredentialError,
  ProbeThrottledError,
} from '@/lib/media/errors';
import { getJob } from '@/lib/media/jobs/repository';
import { runLiveTest, type LiveTestOptions } from '@/lib/media/livetest';
import type { CapabilityProviderRow } from '@/lib/media/types';
import type { LiveTestResultDto } from '@/lib/media/view-types';
import { addCredential, keyFor, patchCredential } from './pool-fixtures';
import { NOW, adminCaller } from './caller-fixtures';
import {
  ARK_IMAGE_PATH,
  ARK_TASKS_PATH,
  CDN,
  HOST,
  TTS_PATH,
  bindToEmptyAirport,
  closeWorld,
  countRows,
  createImageStub,
  createProviderAt,
  createStub,
  imageProviderAt,
  jsonReply,
  networkError,
  openWorld,
  pngReply,
  readLogRows,
  speechAudio,
  speechProviderAt,
  stalledReply,
  textReply,
  ttsBody,
  ttsFrameLine,
  unsplashProviderAt,
  videoProviderAt,
  type GatewayWorld,
  type RecordedCall,
  type StubUpstream,
} from './gateway/gateway-fixtures';

const ADMIN_ID = 'admin-1';
const DAY_MS = 86_400_000;

async function failureOf(promise: Promise<unknown>): Promise<unknown> {
  try {
    await promise;
  } catch (error) {
    return error;
  }
  throw new Error('expected the call to fail');
}

function tagOf(call: RecordedCall): string {
  const header = call.headers.authorization ?? call.headers['x-api-key'] ?? '';
  return /sk-test-(.+)-0123456789abcdef$/.exec(header)?.[1] ?? 'none';
}

const photos = Array.from({ length: 5 }, (_value, index) => ({
  id: `p${index}`,
  urls: {
    small: `https://images.unsplash.com/p${index}?w=400`,
    regular: `https://images.unsplash.com/p${index}?w=1080`,
    full: `https://images.unsplash.com/p${index}`,
  },
  user: { name: 'Ann', username: 'ann' },
}));

const searchStub = (): StubUpstream =>
  createStub(() => jsonReply({ total: 5, total_pages: 1, results: photos }));

interface ProviderState {
  enabled: number;
  last_live_ok: number | null;
  last_live_at: number | null;
}

function liveState(providerId: string): ProviderState {
  const row = queryOne<ProviderState>(
    'SELECT enabled, last_live_ok, last_live_at FROM capability_providers WHERE id = ?',
    [providerId],
  );
  if (!row) throw new Error('fixture: provider is gone');
  return row;
}

describe('runLiveTest', () => {
  let world: GatewayWorld;

  function test(
    provider: CapabilityProviderRow,
    stub: StubUpstream,
    overrides: Partial<LiveTestOptions> = {},
  ): Promise<LiveTestResultDto> {
    return runLiveTest({
      providerId: provider.id,
      adminUserId: ADMIN_ID,
      now: () => NOW,
      fetchImpl: stub.fetchImpl,
      ...overrides,
    });
  }

  beforeEach(() => {
    world = openWorld();
    process.env.MEDIA_PROBE_THROTTLE_MS = '0';
  });

  afterEach(() => {
    closeWorld(world);
  });

  describe('before anything is enabled (RV-14, AC-27)', () => {
    it('runs_a_free_test_while_the_capability_and_the_upstream_are_switched_off', async () => {
      setCapabilityEnabled('image_search', false, 'test');
      const provider = unsplashProviderAt(HOST.primary, { enabled: false });
      const credential = addCredential(provider.id, 'a');
      const stub = searchStub();

      const result = await test(provider, stub);

      expect(result).toMatchObject({
        ok: true,
        outcome: 'ok',
        failure: null,
        error: null,
        credentialLabel: credential.label,
        egress: null,
      });
      expect(result.preview?.items).toHaveLength(3);
      expect(stub.calls).toHaveLength(1);
      expect(tagOf(stub.calls[0] as RecordedCall)).toBe('a');
      expect(liveState(provider.id)).toMatchObject({
        enabled: 0,
        last_live_ok: 1,
        last_live_at: NOW,
      });
    });

    it('tests_a_credential_that_is_switched_off_when_it_is_named', async () => {
      setCapabilityEnabled('image_search', false, 'test');
      const provider = unsplashProviderAt(HOST.primary, { enabled: false });
      const credential = addCredential(provider.id, 'a', { enabled: false });
      patchCredential(credential.id, { expires_at: 1 });
      const stub = searchStub();

      const result = await test(provider, stub, { credentialId: credential.id });

      expect(result.ok).toBe(true);
      expect(tagOf(stub.calls[0] as RecordedCall)).toBe('a');
    });

    it('runs_a_billed_image_test_through_a_disabled_key_without_quota_or_slot', async () => {
      process.env.MEDIA_MAX_INFLIGHT_PER_CALLER = '1';
      setCapabilityEnabled('ai_image', false, 'test');
      const provider = imageProviderAt(HOST.primary, { enabled: false });
      const credential = addCredential(provider.id, 'a', { enabled: false });
      const stub = createImageStub();

      const result = await test(provider, stub, {
        confirmBilled: true,
        credentialId: credential.id,
      });

      expect(result.ok).toBe(true);
      expect(countRows('capability_quotas')).toBe(0);
      expect(stub.calls[0]?.headers.authorization).toBe(`Bearer ${keyFor('a')}`);
    });

    it('does_not_hold_a_concurrency_slot_while_the_sample_is_running', async () => {
      process.env.MEDIA_MAX_INFLIGHT_PER_CALLER = '1';
      const provider = imageProviderAt(HOST.primary);
      addCredential(provider.id, 'a');
      let release: () => void = () => undefined;
      const gate = new Promise<void>((resolve) => {
        release = resolve;
      });
      const stub = createStub(async (call) => {
        if (call.path !== ARK_IMAGE_PATH) return pngReply(1);
        await gate;
        return jsonReply({ data: [{ url: `${CDN}/out/0.png` }] });
      });

      const running = test(provider, stub, { confirmBilled: true });
      await vi.waitFor(() => expect(stub.calls).toHaveLength(1));
      const verdict = authorizeCapabilityAccess(adminCaller(ADMIN_ID), 'ai_image', { units: 1 });
      if (verdict.ok) verdict.release();
      release();
      await running;

      expect(verdict.ok).toBe(true);
    });
  });

  describe('what a successful sample leaves behind', () => {
    it('stores_an_image_for_the_administrator_that_expires_in_a_day', async () => {
      const provider = imageProviderAt(HOST.primary);
      addCredential(provider.id, 'a');
      const stub = createImageStub();

      const result = await test(provider, stub, { confirmBilled: true });

      const asset = getAsset(result.preview?.assetId ?? '');
      expect(asset).toMatchObject({
        kind: 'image',
        origin: 'admin_test',
        user_id: ADMIN_ID,
        owner_api_key_id: null,
        capability_id: 'ai_image',
        provider_id: provider.id,
        created_at: NOW,
        expires_at: NOW + DAY_MS,
      });
      const sent = JSON.parse(stub.calls[0]?.body ?? '{}') as Record<string, unknown>;
      expect(sent).toMatchObject({
        prompt: 'a red apple on a white table',
        size: '1024x1024',
        n: 1,
      });
    });

    it('submits_a_four_second_480p_video_and_leaves_an_admin_test_job', async () => {
      const provider = videoProviderAt(HOST.primary);
      const credential = addCredential(provider.id, 'a');
      const stub = createStub(() => jsonReply({ id: 'task-live' }));

      const result = await test(provider, stub, { confirmBilled: true });

      const job = getJob(result.preview?.jobId ?? '');
      expect(job).toMatchObject({
        origin: 'admin_test',
        status: 'queued',
        user_id: ADMIN_ID,
        api_key_id: null,
        credential_id: credential.id,
        provider_id: provider.id,
        upstream_task_id: 'task-live',
        created_at: NOW,
      });
      const sent = JSON.parse(stub.calls[0]?.body ?? '{}') as Record<string, unknown>;
      expect(stub.calls[0]).toMatchObject({ method: 'POST', path: ARK_TASKS_PATH });
      expect(sent).toMatchObject({ duration: 4, resolution: '480p', ratio: '16:9' });
      expect(job?.params_json).not.toContain('base64');
    });

    it('synthesises_the_fixed_sentence_and_stores_an_admin_test_clip', async () => {
      const provider = speechProviderAt(HOST.primary);
      addCredential(provider.id, 'a');
      const audio = speechAudio();
      const stub = createStub(() =>
        textReply(ttsBody(ttsFrameLine(0, audio), ttsFrameLine(20_000_000)), 200),
      );

      const result = await test(provider, stub, { confirmBilled: true });

      const asset = getAsset(result.preview?.assetId ?? '');
      expect(asset).toMatchObject({
        kind: 'audio',
        origin: 'admin_test',
        user_id: ADMIN_ID,
        expires_at: NOW + DAY_MS,
      });
      const sent = JSON.parse(stub.calls[0]?.body ?? '{}') as { req_params: { text: string } };
      expect(stub.calls[0]?.path).toBe(TTS_PATH);
      expect(sent.req_params.text).toBe('你好，这是一次测试。');
    });

    it('returns_three_results_of_a_free_video_and_sound_search_without_confirmation', async () => {
      const pexels = createProviderAt('video_search', 'pexels', HOST.primary);
      const freesound = createProviderAt('audio_search', 'freesound', HOST.secondary);
      addCredential(pexels.id, 'v');
      addCredential(freesound.id, 's');
      const videos = Array.from({ length: 4 }, (_value, index) => ({
        id: index + 1,
        width: 1280,
        height: 720,
        duration: 5,
        url: `https://www.pexels.com/video/${index + 1}`,
        user: { name: 'Vic' },
        video_files: [
          {
            link: `https://videos.pexels.com/${index}.mp4`,
            file_type: 'video/mp4',
            width: 1280,
            height: 720,
          },
        ],
      }));
      const sounds = Array.from({ length: 4 }, (_value, index) => ({
        id: index + 1,
        name: `rain ${index}`,
        duration: 2,
        username: 'sam',
        previews: { 'preview-hq-mp3': `https://cdn.freesound.org/${index}.mp3` },
      }));
      const stub = createStub((call) =>
        call.origin === HOST.primary
          ? jsonReply({ total_results: 4, next_page: null, videos })
          : jsonReply({ count: 4, next: null, results: sounds }),
      );

      const videoResult = await test(pexels, stub);
      const soundResult = await test(freesound, stub);

      expect(videoResult.preview?.items).toHaveLength(3);
      expect(soundResult.preview?.items).toHaveLength(3);
    });

    it('writes_one_log_row_for_the_administrator_with_no_api_key', async () => {
      const provider = unsplashProviderAt(HOST.primary);
      const credential = addCredential(provider.id, 'a');

      await test(provider, searchStub());

      const rows = readLogRows();
      expect(rows).toHaveLength(1);
      expect(rows[0]).toMatchObject({
        protocol: 'media',
        path: `/api/admin/capability-providers/${provider.id}/test`,
        capability: 'image_search',
        capability_provider_id: provider.id,
        credential_id: credential.id,
        user_id: ADMIN_ID,
        api_key_id: null,
        status: 200,
        error: null,
        // A live test is not metered: NULL, not a 0 that would claim a refunded call.
        capability_units: null,
        created_at: NOW,
      });
      expect(countRows('capability_quotas')).toBe(0);
    });

    it('adds_a_timeline_event_for_who_tested_what', async () => {
      const provider = unsplashProviderAt(HOST.primary);
      addCredential(provider.id, 'a');

      await test(provider, searchStub());

      const event = queryAll<{ detail: string; actor: string }>(
        "SELECT detail, actor FROM capability_events WHERE kind = 'provider_tested'",
      )[0];
      expect(event).toMatchObject({ detail: 'live test passed', actor: `user:${ADMIN_ID}` });
    });
  });

  describe('confirmation', () => {
    it.each([
      ['ai_image', () => imageProviderAt(HOST.primary)],
      ['ai_video', () => videoProviderAt(HOST.primary)],
      ['tts', () => speechProviderAt(HOST.primary)],
    ])('requires_confirmation_for_a_billed_%s_sample', async (_name, makeProvider) => {
      const provider = makeProvider();
      addCredential(provider.id, 'a');
      const stub = createStub(() => jsonReply({}));

      for (const confirmBilled of [undefined, false]) {
        const error = await failureOf(test(provider, stub, { confirmBilled }));
        expect(error).toBeInstanceOf(ConfirmRequiredError);
        expect(error).toMatchObject({ code: 'confirm_required', status: 400 });
      }

      expect(stub.calls).toHaveLength(0);
      expect(readLogRows()).toHaveLength(0);
      expect(liveState(provider.id).last_live_at).toBeNull();
    });

    it('does_not_use_up_the_throttle_when_the_confirmation_is_missing', async () => {
      process.env.MEDIA_PROBE_THROTTLE_MS = '5000';
      const provider = imageProviderAt(HOST.primary);
      addCredential(provider.id, 'a');
      const stub = createImageStub();

      await failureOf(test(provider, stub));
      const result = await test(provider, stub, { confirmBilled: true });

      expect(result.ok).toBe(true);
    });
  });

  describe('pinning', () => {
    it('uses_the_first_serviceable_key_unless_one_is_named', async () => {
      const provider = unsplashProviderAt(HOST.primary);
      addCredential(provider.id, 'a');
      const second = addCredential(provider.id, 'b');
      const stub = searchStub();

      await test(provider, stub);
      const named = await test(provider, stub, { credentialId: second.id });

      expect(stub.calls.map(tagOf)).toEqual(['a', 'b']);
      expect(named.credentialLabel).toBe(second.label);
    });

    it('tests_only_the_named_upstream', async () => {
      const first = unsplashProviderAt(HOST.primary);
      const second = unsplashProviderAt(HOST.secondary, { name: 'Second' });
      addCredential(first.id, 'a');
      addCredential(second.id, 'b');
      const stub = searchStub();

      await test(second, stub);

      expect(stub.calls.map((call) => call.origin)).toEqual([HOST.secondary]);
    });

    it("answers_not_found_for_an_unknown_upstream_or_another_upstream's_credential", async () => {
      const first = unsplashProviderAt(HOST.primary);
      const second = unsplashProviderAt(HOST.secondary, { name: 'Second' });
      addCredential(first.id, 'a');
      const foreign = addCredential(second.id, 'b');
      const stub = searchStub();

      const unknownProvider = await failureOf(
        runLiveTest({ providerId: 'ghost', adminUserId: ADMIN_ID, fetchImpl: stub.fetchImpl }),
      );
      const foreignCredential = await failureOf(test(first, stub, { credentialId: foreign.id }));
      const unknownCredential = await failureOf(test(first, stub, { credentialId: 'ghost' }));

      for (const error of [unknownProvider, foreignCredential, unknownCredential]) {
        expect(error).toBeInstanceOf(CapabilityNotFoundError);
      }
      expect(stub.calls).toHaveLength(0);
    });

    it('answers_no_credential_for_an_upstream_that_has_none', async () => {
      const provider = unsplashProviderAt(HOST.primary);

      const error = await failureOf(test(provider, searchStub()));

      expect(error).toBeInstanceOf(NoCredentialError);
      expect(error).toMatchObject({ code: 'no_credential', status: 400 });
    });
  });

  describe('the throttle', () => {
    it('refuses_a_second_test_of_a_key_within_the_window_then_allows_it', async () => {
      process.env.MEDIA_PROBE_THROTTLE_MS = '5000';
      const provider = unsplashProviderAt(HOST.primary);
      addCredential(provider.id, 'a');
      const other = addCredential(provider.id, 'b');
      const stub = searchStub();

      await test(provider, stub);
      const refused = await failureOf(test(provider, stub, { now: () => NOW + 1000 }));
      const sibling = await test(provider, stub, { credentialId: other.id, now: () => NOW + 1000 });
      const later = await test(provider, stub, { now: () => NOW + 5000 });

      expect(refused).toBeInstanceOf(ProbeThrottledError);
      expect(refused).toMatchObject({ code: 'probe_throttled', retryAfterSeconds: 4 });
      expect(sibling.ok).toBe(true);
      expect(later.ok).toBe(true);
      // The refused call made no request and wrote no row.
      expect(stub.calls).toHaveLength(3);
      expect(readLogRows()).toHaveLength(3);
    });

    it('counts_a_failed_test_against_the_throttle_too', async () => {
      process.env.MEDIA_PROBE_THROTTLE_MS = '5000';
      const provider = unsplashProviderAt(HOST.primary);
      addCredential(provider.id, 'a');
      const stub = createStub(() => textReply('revoked', 401));

      const first = await test(provider, stub);
      const second = await failureOf(test(provider, stub, { now: () => NOW + 1 }));

      expect(first.ok).toBe(false);
      expect(second).toBeInstanceOf(ProbeThrottledError);
    });
  });

  describe('a failing sample is a result, never a throw', () => {
    it.each([
      ['a_401', () => textReply('revoked', 401), 'invalid_credentials', 'invalid_credentials'],
      ['a_403_on_ark', () => textReply('no access', 403), 'not_entitled', 'not_entitled'],
      ['a_402', () => textReply('overdue', 402), 'quota_exhausted', 'not_entitled'],
      ['a_429', () => textReply('slow down', 429), 'rate_limited', 'rate_limited'],
      ['a_503', () => textReply('overloaded', 503), 'upstream_error', 'upstream_error'],
      [
        'a_504_on_a_paid_post',
        () => textReply('gateway', 504),
        'submission_unknown',
        'unreachable',
      ],
      [
        'a_dns_failure',
        () => {
          throw networkError('ENOTFOUND');
        },
        'unreachable',
        'unreachable',
      ],
      [
        'a_content_rejection',
        () => jsonReply({ error: { message: 'sensitive' } }, 400),
        'content_rejected',
        null,
      ],
    ])('reports_%s_as_ok_false', async (_name, answer, failure, outcome) => {
      const provider = imageProviderAt(HOST.primary);
      addCredential(provider.id, 'a');
      const stub = createStub(() => answer());

      const result = await test(provider, stub, { confirmBilled: true });

      expect(result).toMatchObject({
        ok: false,
        outcome,
        failure,
        preview: null,
        egress: null,
        error: { code: failure },
      });
      expect(typeof result.latencyMs).toBe('number');
      expect(liveState(provider.id)).toMatchObject({ last_live_ok: 0, last_live_at: NOW });
      expect(readLogRows()[0]).toMatchObject({ status: 502, error: failure, user_id: ADMIN_ID });
    });

    it('writes_the_transport_sentence_of_a_failed_probe_into_the_log_row', async () => {
      // The live test is where an operator asks "can this upstream be reached at all?", so the
      // answer belongs on the log row too, not only in a response that scrolls away.
      const provider = unsplashProviderAt(HOST.primary);
      addCredential(provider.id, 'a');
      const stub = createStub(() => {
        throw networkError('ENOTFOUND');
      });

      await test(provider, stub);

      const row = readLogRows()[0];
      expect(row).toMatchObject({ status: 502, error: 'unreachable' });
      expect(row?.error_detail).toContain('no HTTP answer: fetch failed: ENOTFOUND');
    });

    it('reports_a_download_that_fails_after_the_generation_succeeded', async () => {
      const provider = imageProviderAt(HOST.primary);
      addCredential(provider.id, 'a');
      const stub = createStub((call) =>
        call.path === ARK_IMAGE_PATH
          ? jsonReply({ data: [{ url: `${CDN}/out/0.png` }] })
          : textReply('gone', 404),
      );

      const result = await test(provider, stub, { confirmBilled: true });

      expect(result).toMatchObject({ ok: false, failure: 'upstream_unavailable' });
      expect(countRows('media_assets')).toBe(0);
    });

    it('reports_a_stalled_upstream_as_unreachable_when_the_timeout_runs_out', async () => {
      const provider = unsplashProviderAt(HOST.primary, { timeoutMs: 1000 });
      addCredential(provider.id, 'a');
      const stub = createStub((_call, init) => stalledReply(init.signal));

      const result = await test(provider, stub);

      expect(result).toMatchObject({ ok: false, failure: 'timeout', outcome: 'unreachable' });
    });

    it('records_the_failure_on_the_timeline', async () => {
      const provider = unsplashProviderAt(HOST.primary);
      addCredential(provider.id, 'a');

      await test(provider, createStub(() => textReply('revoked', 401)));

      const event = queryAll<{ detail: string }>(
        "SELECT detail FROM capability_events WHERE kind = 'provider_tested'",
      )[0];
      expect(event?.detail).toBe('live test failed: invalid_credentials');
    });

    it('flips_the_live_badge_with_every_run', async () => {
      const provider = unsplashProviderAt(HOST.primary);
      addCredential(provider.id, 'a');
      let isHealthy = true;
      const stub = createStub(() =>
        isHealthy
          ? jsonReply({ total: 0, total_pages: 0, results: [] })
          : textReply('revoked', 401),
      );

      await test(provider, stub, { now: () => NOW });
      const afterPass = liveState(provider.id);
      isHealthy = false;
      await test(provider, stub, { now: () => NOW + 10 });
      const afterFail = liveState(provider.id);

      expect(afterPass).toMatchObject({ last_live_ok: 1, last_live_at: NOW });
      expect(afterFail).toMatchObject({ last_live_ok: 0, last_live_at: NOW + 10 });
    });
  });

  describe('the egress plan of the upstream (AC-13)', () => {
    it('never_leaves_directly_when_the_pool_is_empty_and_reports_unreachable', async () => {
      const provider = unsplashProviderAt(HOST.primary);
      addCredential(provider.id, 'a');
      bindToEmptyAirport(provider.id, false);
      const stub = searchStub();

      const result = await test(provider, stub);

      expect(stub.calls).toHaveLength(0);
      expect(result).toMatchObject({
        ok: false,
        outcome: 'unreachable',
        failure: 'egress_unavailable',
        error: { code: 'egress_unavailable' },
      });
    });
  });

  describe('a custom video model', () => {
    it('tests_the_lowest_resolution_the_model_offers_instead_of_failing_on_480p', async () => {
      const provider = videoProviderAt(HOST.primary, {
        params: {
          defaultModel: 'custom',
          customModel: 'doubao-seedance-1-0-lite-250428',
          customProfile: 'text_only',
        },
      });
      addCredential(provider.id, 'a');
      const stub = createStub(() => jsonReply({ id: 'task-live' }));

      const result = await test(provider, stub, { confirmBilled: true });

      expect(result.ok).toBe(true);
      const sent = JSON.parse(stub.calls[0]?.body ?? '{}') as Record<string, unknown>;
      expect(sent).toMatchObject({ model: 'doubao-seedance-1-0-lite-250428', resolution: '720p' });
    });
  });
});

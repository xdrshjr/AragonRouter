import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { DnsLookup } from '@/lib/media/adapters/url-guard';
import { setCapabilityGrant } from '@/lib/media/catalog';
import { ingestAsset, type IngestRequest } from '@/lib/media/gateway/ingest';
import {
  AssetMimeError,
  AssetTooLargeError,
  MediaValidationError,
  RemoteUrlRejectedError,
  StorageQuotaExceededError,
} from '@/lib/media/errors';
import type { MediaAssetRow, MediaCaller } from '@/lib/media/types';
import { addCredential, keyFor } from '../pool-fixtures';
import { adminCaller, memberCaller } from '../caller-fixtures';
import {
  buildMp3,
  listFiles,
  listPartFiles,
  padTo,
  pngOfLength,
  PUBLIC_LOOKUP,
} from '../assets/fixtures';
import {
  HOST,
  bytesReply,
  closeWorld,
  countRows,
  createProviderAt,
  createStub,
  mp4Reply,
  networkError,
  openWorld,
  pngReply,
  quotaUsed,
  readLogRows,
  textReply,
  unsplashProviderAt,
  type GatewayWorld,
  type StubUpstream,
} from './gateway-fixtures';

const PATH = '/api/v1/media/ingest';
const UNSPLASH_API = 'https://api.unsplash.com';
const UNSPLASH_CDN = 'https://images.unsplash.com';
const MIB = 1024 * 1024;

async function failureOf(promise: Promise<unknown>): Promise<unknown> {
  try {
    await promise;
  } catch (error) {
    return error;
  }
  throw new Error('expected the call to fail');
}

/** A CDN stub: every host answers with a small PNG; `reply` overrides per call. */
function cdnStub(reply?: (url: string, origin: string) => Response | null): StubUpstream {
  return createStub((call) => reply?.(call.url, call.origin) ?? pngReply(call.url.length));
}

function storedAttribution(asset: MediaAssetRow): Record<string, unknown> {
  return JSON.parse(asset.attribution_json ?? 'null') as Record<string, unknown>;
}

describe('ingestAsset', () => {
  let world: GatewayWorld;
  let caller: MediaCaller;
  let unsplashId: string;

  function ingest(
    stub: StubUpstream,
    body: Record<string, unknown>,
    overrides: Partial<IngestRequest> = {},
  ): Promise<MediaAssetRow> {
    return ingestAsset({
      caller,
      body,
      path: PATH,
      fetchImpl: stub.fetchImpl,
      lookup: PUBLIC_LOOKUP,
      ...overrides,
    });
  }

  beforeEach(() => {
    world = openWorld();
    caller = memberCaller();
    unsplashId = unsplashProviderAt(UNSPLASH_API).id;
    addCredential(unsplashId, 'a');
  });

  afterEach(() => {
    closeWorld(world);
  });

  describe('which hosts may be saved from (RV-22)', () => {
    it.each([
      ['an_unsplash_image_host', `${UNSPLASH_CDN}/photo-1.png`, 'image_search', 'unsplash'],
      [
        'another_unsplash_host',
        'https://plus.unsplash.com/premium.png',
        'image_search',
        'unsplash',
      ],
      [
        'a_subdomain_of_a_listed_host',
        'https://cdn.images.unsplash.com/x.png',
        'image_search',
        'unsplash',
      ],
      ['an_upper_case_host', 'https://IMAGES.Unsplash.COM/x.png', 'image_search', 'unsplash'],
    ])('saves_from_%s', async (_name, sourceUrl, capabilityId, presetId) => {
      const stub = cdnStub();

      const asset = await ingest(stub, { sourceUrl });

      expect(asset).toMatchObject({
        kind: 'image',
        origin: 'ingest',
        capability_id: capabilityId,
        provider_id: unsplashId,
        user_id: 'user-1',
      });
      expect(storedAttribution(asset).source).toBe(presetId);
    });

    it('files_a_pexels_video_under_the_video_search_capability', async () => {
      const pexels = createProviderAt('video_search', 'pexels', HOST.secondary);
      addCredential(pexels.id, 'v');
      const stub = cdnStub(() => mp4Reply(3));

      const asset = await ingest(stub, { sourceUrl: 'https://videos.pexels.com/77.mp4' });

      expect(asset).toMatchObject({
        kind: 'video',
        capability_id: 'video_search',
        provider_id: pexels.id,
      });
      expect(quotaUsed(caller, 'video_search')).toBe(1);
      expect(quotaUsed(caller, 'image_search')).toBe(0);
    });

    it('files_a_freesound_preview_under_the_audio_search_capability', async () => {
      const freesound = createProviderAt('audio_search', 'freesound', HOST.secondary);
      addCredential(freesound.id, 's');
      const stub = cdnStub(() => bytesReply(padTo(buildMp3(), 256, 1), 'audio/mpeg'));

      const asset = await ingest(stub, { sourceUrl: 'https://cdn.freesound.org/previews/5.mp3' });

      expect(asset).toMatchObject({ kind: 'audio', capability_id: 'audio_search' });
    });

    it.each([
      ['a_host_that_only_ends_the_same_way', 'https://evilimages.unsplash.com/x.png'],
      ['a_listed_host_inside_a_longer_one', 'https://images.unsplash.com.attacker.net/x.png'],
      ['the_bare_site', 'https://unsplash.com/x.png'],
      ['a_listed_host_in_the_path', 'https://attacker.net/images.unsplash.com/x.png'],
      ['userinfo_that_hides_the_real_host', 'https://images.unsplash.com@attacker.net/x.png'],
      ['a_listed_host_with_a_suffix_label', 'https://IMAGES.UNSPLASH.COM.evil.org/x.png'],
      ['another_catalogues_look_alike', 'https://images.pexels.com.evil.example/x.png'],
      ['an_unrelated_public_host', 'https://example.com/x.png'],
      ['a_scheme_that_is_not_http', 'ftp://images.unsplash.com/x.png'],
      ['a_file_url', 'file:///etc/passwd'],
      ['a_data_url', 'data:image/png;base64,AAAA'],
    ])('refuses_%s_before_any_request_or_unit_is_spent', async (_name, sourceUrl) => {
      const stub = cdnStub();

      const error = await failureOf(ingest(stub, { sourceUrl }));

      expect(error).toMatchObject({ code: 'invalid_request', field: 'sourceUrl' });
      expect(stub.calls).toHaveLength(0);
      expect(quotaUsed(caller, 'image_search')).toBe(0);
    });

    it('refuses_a_host_whose_search_upstream_is_switched_off', async () => {
      const pexels = createProviderAt('video_search', 'pexels', HOST.secondary, { enabled: false });
      addCredential(pexels.id, 'v');
      const stub = cdnStub(() => mp4Reply(3));

      const error = await failureOf(
        ingest(stub, { sourceUrl: 'https://videos.pexels.com/77.mp4' }),
      );

      expect(error).toMatchObject({ code: 'invalid_request', field: 'sourceUrl' });
      expect(stub.calls).toHaveLength(0);
    });

    it.each([undefined, '', '   ', 42, { url: 'x' }])('refuses_source_%j', async (sourceUrl) => {
      const stub = cdnStub();

      const error = await failureOf(ingest(stub, { sourceUrl }));

      expect(error).toMatchObject({ code: 'invalid_request', field: 'sourceUrl' });
    });
  });

  describe('private sources are refused whatever the operator switch says (AC-23)', () => {
    it.each([
      'http://127.0.0.1/x.png',
      'http://169.254.169.254/latest/meta-data',
      'http://[::1]/x.png',
      'http://[::ffff:127.0.0.1]/x.png',
      'http://localhost/x.png',
      'http://0x7f.1/x.png',
      'http://10.0.0.5/x.png',
      'http://192.168.1.10:8080/x.png',
    ])('refuses_%s_with_zero_connections', async (sourceUrl) => {
      process.env.MEDIA_ALLOW_PRIVATE_UPSTREAM = 'on';
      const stub = cdnStub();
      const lookup = vi.fn() as unknown as DnsLookup;

      const error = await failureOf(ingest(stub, { sourceUrl }, { lookup }));

      expect(error).toBeInstanceOf(RemoteUrlRejectedError);
      expect(error).toMatchObject({ code: 'invalid_request' });
      expect(stub.calls).toHaveLength(0);
      expect(lookup).not.toHaveBeenCalled();
    });

    it('refuses_an_allowed_host_resolving_to_a_private_address_with_the_switch_on', async () => {
      process.env.MEDIA_ALLOW_PRIVATE_UPSTREAM = 'on';
      const stub = cdnStub();
      const lookup = (async () => [{ address: '10.0.0.5', family: 4 }]) as unknown as DnsLookup;

      const error = await failureOf(
        ingest(stub, { sourceUrl: `${UNSPLASH_CDN}/x.png` }, { lookup }),
      );

      expect(error).toBeInstanceOf(RemoteUrlRejectedError);
      expect(stub.calls).toHaveLength(0);
      expect(quotaUsed(caller, 'image_search')).toBe(0);
    });
  });

  describe('the attribution (RV-12)', () => {
    const sourceUrl = `${UNSPLASH_CDN}/photo-1.png`;

    it('stores_a_credit_line_whose_source_comes_from_the_preset_only', async () => {
      const stub = cdnStub();

      const asset = await ingest(stub, {
        sourceUrl,
        attribution: {
          source: 'a-claim-from-the-client',
          text: 'Photo by Ann on Unsplash',
          url: 'https://unsplash.com/@ann',
          extra: { nested: '<script>' },
        },
      });

      expect(storedAttribution(asset)).toEqual({
        source: 'unsplash',
        text: 'Photo by Ann on Unsplash',
        url: 'https://unsplash.com/@ann',
      });
      expect(asset.title).toBe('Photo by Ann on Unsplash');
    });

    it('stores_an_empty_credit_when_none_is_given', async () => {
      const asset = await ingest(cdnStub(), { sourceUrl });

      expect(storedAttribution(asset)).toEqual({ source: 'unsplash', text: '', url: '' });
    });

    it('strips_control_characters_and_cuts_the_text_to_200_characters', async () => {
      const text = `a\u0007b\u0000c${'x'.repeat(300)}`;

      const asset = await ingest(cdnStub(), { sourceUrl, attribution: { text } });

      const stored = storedAttribution(asset).text as string;
      expect(stored).toHaveLength(200);
      expect(stored.startsWith('abcxxx')).toBe(true);
    });

    it.each([
      ['a_javascript_url', { url: 'javascript:alert(1)' }],
      ['a_data_url', { url: 'data:text/html,<script>alert(1)</script>' }],
      ['an_ftp_url', { url: 'ftp://example.com/credit' }],
      ['a_url_over_512_characters', { url: `https://example.com/${'a'.repeat(520)}` }],
      ['a_url_that_is_not_text', { url: 123 }],
      ['a_text_that_is_not_text', { text: { html: '<b>' } }],
      ['an_attribution_that_is_a_string', 'Photo by Ann'],
      ['an_attribution_that_is_a_list', ['Photo by Ann']],
    ])('refuses_%s_before_anything_is_fetched', async (_name, attribution) => {
      const stub = cdnStub();

      const error = await failureOf(ingest(stub, { sourceUrl, attribution }));

      expect(error).toBeInstanceOf(MediaValidationError);
      expect(error).toMatchObject({ code: 'invalid_request', field: 'attribution' });
      expect(stub.calls).toHaveLength(0);
      expect(quotaUsed(caller, 'image_search')).toBe(0);
      expect(countRows('media_assets')).toBe(0);
    });
  });

  describe('the download-location ping (RV-1, P0)', () => {
    const sourceUrl = `${UNSPLASH_CDN}/photo-1.png`;
    const goodLocation = `${UNSPLASH_API}/photos/abc123/download?ixid=xyz`;

    it.each([
      ['another_origin', 'https://canary.invalid/photos/abc/download'],
      ['a_look_alike_host', 'https://api.unsplash.com.attacker.net/photos/abc/download'],
      ['a_downgraded_scheme', 'http://api.unsplash.com/photos/abc/download'],
      ['another_port', 'https://api.unsplash.com:8443/photos/abc/download'],
      ['embedded_credentials', 'https://user:pw@api.unsplash.com/photos/abc/download'],
      ['another_path', 'https://api.unsplash.com/users/abc/download'],
      ['a_longer_path', 'https://api.unsplash.com/photos/abc/download/extra'],
      ['a_query_over_512_characters', `${UNSPLASH_API}/photos/abc/download?x=${'a'.repeat(600)}`],
      ['something_that_is_not_a_url', 'not a url'],
      ['whitespace_inside', 'https://api.unsplash.com/photos/a b/download'],
    ])('refuses_%s_with_no_request_and_no_credential_sent', async (_name, downloadLocation) => {
      const stub = cdnStub();

      const error = await failureOf(ingest(stub, { sourceUrl, downloadLocation }));

      expect(error).toBeInstanceOf(MediaValidationError);
      expect(error).toMatchObject({ code: 'invalid_request', field: 'downloadLocation' });
      expect(stub.calls).toHaveLength(0);
      expect(stub.calls.filter((call) => call.headers.authorization !== undefined)).toHaveLength(0);
      expect(countRows('media_assets')).toBe(0);
      expect(quotaUsed(caller, 'image_search')).toBe(0);
    });

    it('refuses_a_location_that_is_not_text', async () => {
      const stub = cdnStub();

      const error = await failureOf(ingest(stub, { sourceUrl, downloadLocation: 42 }));

      expect(error).toMatchObject({ code: 'invalid_request', field: 'downloadLocation' });
      expect(stub.calls).toHaveLength(0);
    });

    it('sends_the_key_exactly_once_and_only_to_the_upstreams_own_origin', async () => {
      const stub = cdnStub();

      const asset = await ingest(stub, { sourceUrl, downloadLocation: goodLocation });

      expect(asset.origin).toBe('ingest');
      const ping = stub.callsTo(UNSPLASH_API);
      expect(ping).toHaveLength(1);
      expect(ping[0]).toMatchObject({
        method: 'GET',
        path: '/photos/abc123/download',
        search: '?ixid=xyz',
        redirect: 'manual',
      });
      expect(ping[0]?.headers.authorization).toBe(`Client-ID ${keyFor('a')}`);
      // The file itself comes from the CDN and never carries the upstream's key.
      expect(stub.callsTo(UNSPLASH_CDN)).toHaveLength(1);
      expect(stub.callsTo(UNSPLASH_CDN)[0]?.headers.authorization).toBeUndefined();
      expect(stub.calls).toHaveLength(2);
    });

    it('never_follows_a_redirect_with_the_key_attached', async () => {
      const stub = cdnStub((url, origin) =>
        origin === UNSPLASH_API
          ? new Response(null, {
              status: 302,
              headers: { location: 'https://canary.invalid/steal' },
            })
          : null,
      );

      const asset = await ingest(stub, { sourceUrl, downloadLocation: goodLocation });

      expect(asset.id).toBeTruthy();
      expect(stub.callsTo(UNSPLASH_API)).toHaveLength(1);
      expect(stub.callsTo(HOST.canary)).toHaveLength(0);
      expect(stub.calls.some((call) => call.url.includes('canary.invalid'))).toBe(false);
    });

    it('never_fails_the_ingest_when_the_ping_cannot_connect_and_only_warns', async () => {
      const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
      const stub = cdnStub((_url, origin) => {
        if (origin === UNSPLASH_API) throw networkError('ECONNRESET');
        return null;
      });

      const asset = await ingest(stub, { sourceUrl, downloadLocation: goodLocation });

      expect(asset.id).toBeTruthy();
      expect(countRows('media_assets')).toBe(1);
      expect(readLogRows().at(-1)).toMatchObject({ status: 201, error: null });
      expect(warn).toHaveBeenCalledWith(
        expect.stringContaining('download-location ping failed'),
        expect.anything(),
      );
    });

    it('never_fails_the_ingest_when_the_ping_is_answered_with_a_server_error', async () => {
      const stub = cdnStub((_url, origin) =>
        origin === UNSPLASH_API ? textReply('boom', 500) : null,
      );

      const asset = await ingest(stub, { sourceUrl, downloadLocation: goodLocation });

      expect(asset.id).toBeTruthy();
      expect(stub.callsTo(UNSPLASH_API)).toHaveLength(1);
    });

    it('gives_up_on_a_ping_that_never_answers_after_a_few_seconds', async () => {
      vi.spyOn(console, 'warn').mockImplementation(() => undefined);
      vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
      try {
        const stub = createStub((call, init) =>
          call.origin === UNSPLASH_API
            ? new Promise<Response>((_resolve, reject) => {
                init.signal?.addEventListener('abort', () => reject(init.signal?.reason), {
                  once: true,
                });
              })
            : pngReply(1),
        );

        const pending = ingest(stub, { sourceUrl, downloadLocation: goodLocation });
        while (stub.callsTo(UNSPLASH_API).length === 0) {
          await new Promise((resolve) => setImmediate(resolve));
        }
        await vi.advanceTimersByTimeAsync(5_000);
        const outcome = await Promise.race([
          pending.then(() => 'answered'),
          new Promise((resolve) => setImmediate(() => resolve('still waiting'))),
        ]);

        expect(outcome).toBe('answered');
      } finally {
        vi.useRealTimers();
      }
    });

    it('ignores_the_field_for_a_preset_that_declares_no_ping_path_and_sends_nothing', async () => {
      const pexels = createProviderAt('video_search', 'pexels', HOST.secondary);
      addCredential(pexels.id, 'v');
      const stub = cdnStub(() => mp4Reply(5));

      const asset = await ingest(stub, {
        sourceUrl: 'https://videos.pexels.com/77.mp4',
        downloadLocation: 'https://canary.invalid/photos/abc/download',
      });

      expect(asset.kind).toBe('video');
      expect(stub.calls).toHaveLength(1);
      expect(stub.callsTo(HOST.canary)).toHaveLength(0);
    });
  });

  describe('storage and the log', () => {
    it('refuses_a_file_over_the_account_storage_cap_and_leaves_nothing', async () => {
      process.env.MEDIA_USER_STORAGE_MB = '1';
      const stub = cdnStub(() => bytesReply(pngOfLength(MIB + MIB / 2, 1), 'image/png'));

      const error = await failureOf(ingest(stub, { sourceUrl: `${UNSPLASH_CDN}/big.png` }));

      expect(error).toBeInstanceOf(StorageQuotaExceededError);
      expect(error).toMatchObject({ code: 'storage_quota_exceeded' });
      expect(countRows('media_assets')).toBe(0);
      expect(listFiles(world.assetsRoot)).toEqual([]);
      expect(listPartFiles(world.assetsRoot)).toEqual([]);
      expect(quotaUsed(caller, 'image_search')).toBe(0);
      expect(readLogRows()[0]).toMatchObject({ status: 413, error: 'storage_quota_exceeded' });
    });

    it('counts_every_file_towards_the_cap_not_just_the_last', async () => {
      process.env.MEDIA_USER_STORAGE_MB = '1';
      const sizes = [Math.floor(0.6 * MIB), Math.floor(0.6 * MIB)];
      let index = 0;
      const stub = cdnStub(() => {
        index += 1;
        return bytesReply(pngOfLength(sizes[index - 1] ?? 1, index), 'image/png');
      });

      await ingest(stub, { sourceUrl: `${UNSPLASH_CDN}/one.png` });
      const error = await failureOf(ingest(stub, { sourceUrl: `${UNSPLASH_CDN}/two.png` }));

      expect(error).toBeInstanceOf(StorageQuotaExceededError);
      expect(countRows('media_assets')).toBe(1);
    });

    it('exempts_an_administrator_from_the_cap', async () => {
      process.env.MEDIA_USER_STORAGE_MB = '1';
      const stub = cdnStub(() => bytesReply(pngOfLength(MIB + MIB / 2, 2), 'image/png'));

      const asset = await ingest(
        stub,
        { sourceUrl: `${UNSPLASH_CDN}/big.png` },
        { caller: adminCaller() },
      );

      expect(asset.bytes).toBeGreaterThan(MIB);
    });

    it('treats_zero_as_no_cap', async () => {
      process.env.MEDIA_USER_STORAGE_MB = '0';
      const stub = cdnStub(() => bytesReply(pngOfLength(2 * MIB, 3), 'image/png'));

      const asset = await ingest(stub, { sourceUrl: `${UNSPLASH_CDN}/big.png` });

      expect(asset.bytes).toBe(2 * MIB);
      delete process.env.MEDIA_USER_STORAGE_MB;
    });

    it('refuses_an_artifact_over_the_per_file_limit_without_leaving_a_part_file', async () => {
      process.env.MEDIA_ASSET_MAX_BYTES_MB = '1';
      const stub = cdnStub(() => bytesReply(pngOfLength(2 * MIB, 4), 'image/png'));

      const error = await failureOf(ingest(stub, { sourceUrl: `${UNSPLASH_CDN}/big.png` }));

      expect(error).toBeInstanceOf(AssetTooLargeError);
      expect(listFiles(world.assetsRoot)).toEqual([]);
      expect(quotaUsed(caller, 'image_search')).toBe(0);
    });

    it('refuses_a_cdn_that_answers_with_html', async () => {
      const stub = cdnStub(
        () =>
          new Response('<!doctype html><html></html>', {
            headers: { 'content-type': 'text/html' },
          }),
      );

      const error = await failureOf(ingest(stub, { sourceUrl: `${UNSPLASH_CDN}/x.png` }));

      expect(error).toBeInstanceOf(AssetMimeError);
      expect(quotaUsed(caller, 'image_search')).toBe(0);
    });

    it('writes_one_201_row_naming_the_asset_and_the_upstream', async () => {
      const asset = await ingest(cdnStub(), { sourceUrl: `${UNSPLASH_CDN}/photo-1.png` });

      const rows = readLogRows();
      expect(rows).toHaveLength(1);
      expect(rows[0]).toMatchObject({
        protocol: 'media',
        path: PATH,
        status: 201,
        error: null,
        capability: 'image_search',
        capability_provider_id: unsplashId,
        asset_id: asset.id,
        user_id: 'user-1',
      });
      expect(quotaUsed(caller, 'image_search')).toBe(1);
    });

    it('refuses_a_tier_without_the_capability_before_any_download', async () => {
      setCapabilityGrant('image_search', 'standard', false, 'test');
      const stub = cdnStub();

      const error = await failureOf(ingest(stub, { sourceUrl: `${UNSPLASH_CDN}/photo-1.png` }));

      expect(error).toMatchObject({ code: 'tier_denied' });
      expect(stub.calls).toHaveLength(0);
    });

    it('stores_nothing_when_the_cdn_is_unreachable_and_gives_the_unit_back', async () => {
      const stub = cdnStub(() => {
        throw networkError('ENOTFOUND');
      });

      await failureOf(ingest(stub, { sourceUrl: `${UNSPLASH_CDN}/photo-1.png` }));

      expect(quotaUsed(caller, 'image_search')).toBe(0);
      expect(countRows('media_assets')).toBe(0);
    });
  });
});

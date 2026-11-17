import { createHash } from 'node:crypto';
import fs from 'node:fs';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import {
  ASSET_DOWNLOAD_CLIENT_MESSAGE,
  AssetDownloadError,
  AssetMimeError,
  AssetTooLargeError,
  RemoteUrlRejectedError,
  StorageQuotaExceededError,
} from '@/lib/media/errors';
import { absolutePathFor } from '@/lib/media/assets/paths';
import { countRowsForSha, getAsset, softDeleteAsset } from '@/lib/media/assets/repository';
import {
  storeAssetFromBytes,
  storeAssetFromRemote,
  type StoreAssetInput,
  type StoreRemoteInput,
} from '@/lib/media/assets/store';
import { prepareTestEnv } from '../../test-helpers';
import {
  buildHtml,
  buildMp3,
  buildMp4,
  buildPng,
  buildSvg,
  buildWav,
  chunkedBody,
  DAY_MS,
  DIRECT_PLAN,
  listFiles,
  listPartFiles,
  makeAssetsRoot,
  NOW,
  padTo,
  pngOfLength,
  PUBLIC_LOOKUP,
  resetMediaEnv,
  setMediaEnv,
  splitBytes,
  stubFetch,
} from './fixtures';

const MIB = 1024 * 1024;
const OWNER = { userId: 'user-1', apiKeyId: null, isAdmin: false };
const ADMIN_OWNER = { userId: 'admin-1', apiKeyId: null, isAdmin: true };

function bytesInput(overrides: Partial<StoreAssetInput> = {}): StoreAssetInput {
  return { owner: OWNER, origin: 'generated', now: NOW, ...overrides };
}

function remoteInput(overrides: Partial<StoreRemoteInput> = {}): StoreRemoteInput {
  return {
    ...bytesInput(),
    url: 'https://cdn.example.com/artifact.png',
    plan: DIRECT_PLAN,
    allowPrivate: false,
    source: 'upstream',
    timeoutMs: 5000,
    lookup: PUBLIC_LOOKUP,
    ...overrides,
  };
}

function sha256Of(bytes: Uint8Array): string {
  return createHash('sha256').update(bytes).digest('hex');
}

describe('asset store', () => {
  let assets: ReturnType<typeof makeAssetsRoot>;

  beforeEach(() => {
    prepareTestEnv();
    assets = makeAssetsRoot();
    setMediaEnv({ MEDIA_ASSETS_DIR: assets.root });
  });

  afterEach(() => {
    resetMediaEnv();
    assets.dispose();
  });

  describe('storing bytes', () => {
    it('writes_the_file_at_its_content_address_and_records_what_the_headers_say', async () => {
      const bytes = padTo(buildPng({ width: 640, height: 480 }), 4096);
      const row = await storeAssetFromBytes(
        bytes,
        bytesInput({
          capabilityId: 'ai_image',
          providerId: 'provider-1',
          jobId: 'job-1',
          title: 'a red fox',
          owner: { userId: 'user-1', apiKeyId: 'key-1', isAdmin: false },
        }),
      );
      const sha256 = sha256Of(bytes);
      expect(row).toMatchObject({
        kind: 'image',
        mime: 'image/png',
        bytes: bytes.length,
        sha256,
        storage_path: `${sha256.slice(0, 2)}/${sha256.slice(2, 4)}/${sha256}.png`,
        width: 640,
        height: 480,
        duration_ms: null,
        title: 'a red fox',
        origin: 'generated',
        capability_id: 'ai_image',
        provider_id: 'provider-1',
        job_id: 'job-1',
        user_id: 'user-1',
        owner_api_key_id: 'key-1',
        deleted_at: null,
        created_at: NOW,
      });
      expect(row?.id).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/);
      expect(getAsset(row?.id ?? '')).toEqual(row);
      expect(fs.readFileSync(absolutePathFor(row?.storage_path ?? ''))).toEqual(Buffer.from(bytes));
      expect(listPartFiles(assets.root)).toEqual([]);
    });

    it('reads_the_duration_of_audio_and_video_from_their_headers', async () => {
      const wav = await storeAssetFromBytes(buildWav({ seconds: 2 }), bytesInput());
      const mp4 = await storeAssetFromBytes(
        padTo(buildMp4({ width: 320, height: 240, durationMs: 4000 }), 2048),
        bytesInput(),
      );
      expect(wav).toMatchObject({ kind: 'audio', mime: 'audio/wav', duration_ms: 2000 });
      expect(mp4).toMatchObject({ kind: 'video', width: 320, height: 240, duration_ms: 4000 });
    });

    it('stores_a_json_copy_of_the_attribution', async () => {
      const attribution = { source: 'pexels', text: 'Photo by A', url: 'https://example.com/a' };
      const row = await storeAssetFromBytes(
        pngOfLength(300),
        bytesInput({ origin: 'ingest', attribution }),
      );
      expect(JSON.parse(row?.attribution_json ?? 'null')).toEqual(attribution);
    });

    it('clips_the_title_to_200_characters_and_drops_a_blank_one', async () => {
      const long = await storeAssetFromBytes(
        pngOfLength(300, 1),
        bytesInput({ title: '\u{1F600}'.repeat(250) }),
      );
      const blank = await storeAssetFromBytes(pngOfLength(300, 2), bytesInput({ title: '   ' }));
      expect(Array.from(long?.title ?? '')).toHaveLength(200);
      expect(blank?.title).toBeNull();
    });

    it('rejects_svg_and_html_and_leaves_nothing_behind', async () => {
      await expect(storeAssetFromBytes(buildSvg(), bytesInput())).rejects.toBeInstanceOf(
        AssetMimeError,
      );
      await expect(
        storeAssetFromBytes(buildHtml(), bytesInput({ declaredMime: 'image/png' })),
      ).rejects.toBeInstanceOf(AssetMimeError);
      expect(listFiles(assets.root)).toEqual([]);
      expect(countRowsForSha(sha256Of(buildSvg()))).toBe(0);
    });

    it('rejects_a_declared_type_that_contradicts_the_bytes', async () => {
      await expect(
        storeAssetFromBytes(pngOfLength(300), bytesInput({ declaredMime: 'image/jpeg' })),
      ).rejects.toThrow(/contradicts/);
      expect(listFiles(assets.root)).toEqual([]);
    });

    it('rejects_a_kind_other_than_the_expected_one', async () => {
      await expect(
        storeAssetFromBytes(pngOfLength(300), bytesInput({ expectedKind: 'video' })),
      ).rejects.toBeInstanceOf(AssetMimeError);
      expect(listFiles(assets.root)).toEqual([]);
    });

    it('rejects_bytes_over_the_file_cap_without_writing_anything', async () => {
      setMediaEnv({ MEDIA_ASSET_MAX_BYTES_MB: '1' });
      await expect(
        storeAssetFromBytes(pngOfLength(MIB + 1), bytesInput()),
      ).rejects.toBeInstanceOf(AssetTooLargeError);
      expect(listFiles(assets.root)).toEqual([]);
    });

    it('keeps_one_file_and_gives_each_store_its_own_row_for_identical_content', async () => {
      const bytes = pngOfLength(1000, 7);
      const first = await storeAssetFromBytes(bytes, bytesInput());
      const filePath = absolutePathFor(first?.storage_path ?? '');
      const sentinel = Buffer.alloc(bytes.length, 0x5a);
      fs.writeFileSync(filePath, sentinel);
      const second = await storeAssetFromBytes(
        bytes,
        bytesInput({ owner: { userId: 'user-2', apiKeyId: null, isAdmin: false } }),
      );
      expect(second?.id).not.toBe(first?.id);
      expect(second?.storage_path).toBe(first?.storage_path);
      expect(listFiles(assets.root)).toHaveLength(1);
      // The pre-existing file was not rewritten: the sentinel is still what is on disk.
      expect(fs.readFileSync(filePath)).toEqual(sentinel);
      expect(countRowsForSha(first?.sha256 ?? '')).toBe(2);
    });

    it('heals_a_missing_file_when_the_same_content_is_stored_again', async () => {
      const bytes = pngOfLength(1000, 8);
      const first = await storeAssetFromBytes(bytes, bytesInput());
      const filePath = absolutePathFor(first?.storage_path ?? '');
      fs.rmSync(filePath);
      await storeAssetFromBytes(bytes, bytesInput());
      expect(fs.readFileSync(filePath)).toEqual(Buffer.from(bytes));
    });
  });

  describe('retention', () => {
    it('expires_an_image_after_thirty_days_by_default', async () => {
      const row = await storeAssetFromBytes(pngOfLength(300), bytesInput());
      expect(row?.expires_at).toBe(NOW + 30 * DAY_MS);
    });

    it('expires_a_video_after_the_image_retention', async () => {
      setMediaEnv({ MEDIA_ASSET_RETENTION_DAYS: '3' });
      const row = await storeAssetFromBytes(padTo(buildMp4(), 1024), bytesInput());
      expect(row).toMatchObject({ kind: 'video', expires_at: NOW + 3 * DAY_MS });
    });

    it('expires_audio_after_seven_days_by_default', async () => {
      const row = await storeAssetFromBytes(padTo(buildMp3(), 1024), bytesInput());
      expect(row).toMatchObject({ kind: 'audio', expires_at: NOW + 7 * DAY_MS });
    });

    it('expires_an_admin_test_artifact_after_a_day_whatever_the_retention', async () => {
      setMediaEnv({ MEDIA_ASSET_RETENTION_DAYS: '0' });
      const row = await storeAssetFromBytes(
        pngOfLength(300),
        bytesInput({ origin: 'admin_test', owner: ADMIN_OWNER }),
      );
      expect(row?.expires_at).toBe(NOW + DAY_MS);
    });

    it('never_expires_when_the_retention_is_zero', async () => {
      setMediaEnv({ MEDIA_ASSET_RETENTION_DAYS: '0', MEDIA_AUDIO_RETENTION_DAYS: '0' });
      const image = await storeAssetFromBytes(pngOfLength(300), bytesInput());
      const audio = await storeAssetFromBytes(padTo(buildMp3(), 1024), bytesInput());
      expect(image?.expires_at).toBeNull();
      expect(audio?.expires_at).toBeNull();
    });
  });

  describe('storage cap (AC-30)', () => {
    beforeEach(() => {
      setMediaEnv({ MEDIA_USER_STORAGE_MB: '1' });
    });

    it('refuses_the_store_that_would_pass_the_cap_and_keeps_no_row_or_file', async () => {
      const first = await storeAssetFromBytes(pngOfLength(600 * 1024, 1), bytesInput());
      const second = storeAssetFromBytes(pngOfLength(600 * 1024, 2), bytesInput());
      await expect(second).rejects.toBeInstanceOf(StorageQuotaExceededError);
      await expect(second).rejects.toMatchObject({
        code: 'storage_quota_exceeded',
        usedBytes: 600 * 1024,
        limitBytes: MIB,
      });
      expect(listFiles(assets.root)).toEqual([first?.storage_path]);
      expect(listPartFiles(assets.root)).toEqual([]);
    });

    it('counts_identical_content_once_per_row_even_though_it_is_one_file', async () => {
      const bytes = pngOfLength(600 * 1024, 3);
      const first = await storeAssetFromBytes(bytes, bytesInput());
      await expect(storeAssetFromBytes(bytes, bytesInput())).rejects.toBeInstanceOf(
        StorageQuotaExceededError,
      );
      // The refused store must not take the file the first row still needs.
      expect(fs.existsSync(absolutePathFor(first?.storage_path ?? ''))).toBe(true);
      expect(countRowsForSha(first?.sha256 ?? '')).toBe(1);
    });

    it('charges_each_account_separately', async () => {
      await storeAssetFromBytes(pngOfLength(600 * 1024, 4), bytesInput());
      const other = await storeAssetFromBytes(
        pngOfLength(600 * 1024, 5),
        bytesInput({ owner: { userId: 'user-2', apiKeyId: null, isAdmin: false } }),
      );
      expect(other).not.toBeNull();
    });

    it('charges_a_system_key_by_key_id', async () => {
      const system = { userId: null, apiKeyId: 'key-system', isAdmin: false };
      await storeAssetFromBytes(pngOfLength(600 * 1024, 6), bytesInput({ owner: system }));
      await expect(
        storeAssetFromBytes(pngOfLength(600 * 1024, 7), bytesInput({ owner: system })),
      ).rejects.toBeInstanceOf(StorageQuotaExceededError);
    });

    it('does_not_cap_an_administrator', async () => {
      const admin = bytesInput({ owner: ADMIN_OWNER });
      await storeAssetFromBytes(pngOfLength(600 * 1024, 8), admin);
      const second = await storeAssetFromBytes(pngOfLength(600 * 1024, 9), admin);
      expect(second).not.toBeNull();
    });

    it('does_not_cap_anyone_when_the_limit_is_zero', async () => {
      setMediaEnv({ MEDIA_USER_STORAGE_MB: '0' });
      for (const salt of [10, 11, 12]) {
        await storeAssetFromBytes(pngOfLength(600 * 1024, salt), bytesInput());
      }
      expect(listFiles(assets.root)).toHaveLength(3);
    });

    it('frees_room_when_an_asset_is_soft_deleted', async () => {
      const first = await storeAssetFromBytes(pngOfLength(600 * 1024, 13), bytesInput());
      softDeleteAsset(first?.id ?? '', NOW);
      const second = await storeAssetFromBytes(pngOfLength(600 * 1024, 14), bytesInput());
      expect(second).not.toBeNull();
    });

    it('rechecks_the_cap_inside_the_write_transaction_when_two_stores_race', async () => {
      const results = await Promise.allSettled([
        storeAssetFromBytes(pngOfLength(600 * 1024, 15), bytesInput()),
        storeAssetFromBytes(pngOfLength(600 * 1024, 16), bytesInput()),
      ]);
      const stored = results.filter((result) => result.status === 'fulfilled');
      const refused = results.filter((result) => result.status === 'rejected');
      expect(stored).toHaveLength(1);
      expect(refused).toHaveLength(1);
      expect((refused[0] as PromiseRejectedResult).reason).toBeInstanceOf(
        StorageQuotaExceededError,
      );
      expect(listFiles(assets.root)).toHaveLength(1);
    });

    it('refuses_a_download_up_front_when_content_length_exceeds_the_room', async () => {
      await storeAssetFromBytes(pngOfLength(600 * 1024, 17), bytesInput());
      let pulls = 0;
      const body = splitBytes(pngOfLength(700 * 1024, 18), 64 * 1024);
      const fetchImpl = stubFetch(() =>
        chunkedBody(body, {
          headers: { 'content-length': String(700 * 1024), 'content-type': 'image/png' },
          onPull: () => {
            pulls += 1;
          },
        }),
      );
      await expect(storeAssetFromRemote(remoteInput({ fetchImpl }))).rejects.toBeInstanceOf(
        StorageQuotaExceededError,
      );
      expect(pulls).toBe(0);
      expect(listPartFiles(assets.root)).toEqual([]);
      expect(listFiles(assets.root)).toHaveLength(1);
    });

    it('stops_reading_a_chunked_download_once_the_remaining_room_is_used_up', async () => {
      await storeAssetFromBytes(pngOfLength(600 * 1024, 19), bytesInput());
      let pulls = 0;
      const body = splitBytes(pngOfLength(MIB, 20), 100 * 1024);
      const fetchImpl = stubFetch(() =>
        chunkedBody(body, {
          headers: { 'content-type': 'image/png' },
          onPull: () => {
            pulls += 1;
          },
        }),
      );
      await expect(storeAssetFromRemote(remoteInput({ fetchImpl }))).rejects.toBeInstanceOf(
        StorageQuotaExceededError,
      );
      expect(pulls).toBeLessThan(body.length);
      expect(listPartFiles(assets.root)).toEqual([]);
      expect(listFiles(assets.root)).toHaveLength(1);
    });
  });

  describe('finalize hook (RV-5)', () => {
    it('hands_the_inserted_row_to_the_hook_inside_the_transaction', async () => {
      let seen: unknown = null;
      const row = await storeAssetFromBytes(
        pngOfLength(300, 1),
        bytesInput({
          finalize: (asset) => {
            seen = { id: asset.id, visibleInTransaction: getAsset(asset.id) !== null };
            return true;
          },
        }),
      );
      expect(seen).toEqual({ id: row?.id, visibleInTransaction: true });
      expect(getAsset(row?.id ?? '')).not.toBeNull();
    });

    it('rolls_back_the_row_removes_the_orphan_file_and_resolves_null_when_refused', async () => {
      const bytes = pngOfLength(300, 2);
      let refusedId = '';
      const result = await storeAssetFromBytes(
        bytes,
        bytesInput({
          finalize: (asset) => {
            refusedId = asset.id;
            return false;
          },
        }),
      );
      expect(result).toBeNull();
      expect(getAsset(refusedId)).toBeNull();
      expect(countRowsForSha(sha256Of(bytes))).toBe(0);
      expect(listFiles(assets.root)).toEqual([]);
    });

    it('keeps_a_file_that_a_live_row_still_uses_when_the_write_is_refused', async () => {
      const bytes = pngOfLength(300, 3);
      const kept = await storeAssetFromBytes(bytes, bytesInput());
      const result = await storeAssetFromBytes(bytes, bytesInput({ finalize: () => false }));
      expect(result).toBeNull();
      expect(fs.existsSync(absolutePathFor(kept?.storage_path ?? ''))).toBe(true);
      expect(countRowsForSha(sha256Of(bytes))).toBe(1);
    });

    it('keeps_a_file_that_a_soft_deleted_row_still_needs_for_its_grace_period', async () => {
      const bytes = pngOfLength(300, 4);
      const earlier = await storeAssetFromBytes(bytes, bytesInput());
      softDeleteAsset(earlier?.id ?? '', NOW);
      await storeAssetFromBytes(bytes, bytesInput({ finalize: () => false }));
      expect(fs.existsSync(absolutePathFor(earlier?.storage_path ?? ''))).toBe(true);
    });

    it('rolls_everything_back_and_rethrows_when_the_hook_throws', async () => {
      const bytes = pngOfLength(300, 5);
      await expect(
        storeAssetFromBytes(
          bytes,
          bytesInput({
            finalize: () => {
              throw new Error('job table unavailable');
            },
          }),
        ),
      ).rejects.toThrow('job table unavailable');
      expect(countRowsForSha(sha256Of(bytes))).toBe(0);
      expect(listFiles(assets.root)).toEqual([]);
    });

    it('refuses_a_remote_download_the_same_way', async () => {
      const bytes = pngOfLength(2048, 6);
      const fetchImpl = stubFetch(() =>
        chunkedBody(splitBytes(bytes, 512), { headers: { 'content-type': 'image/png' } }),
      );
      const result = await storeAssetFromRemote(
        remoteInput({ fetchImpl, finalize: () => false }),
      );
      expect(result).toBeNull();
      expect(countRowsForSha(sha256Of(bytes))).toBe(0);
      expect(listFiles(assets.root)).toEqual([]);
    });
  });

  describe('downloading', () => {
    it('streams_a_download_into_the_library_and_trusts_the_sniffed_type', async () => {
      const bytes = pngOfLength(70_000, 1);
      const fetchImpl = stubFetch(() =>
        chunkedBody(splitBytes(bytes, 16_384), {
          headers: { 'content-type': 'application/octet-stream' },
        }),
      );
      const row = await storeAssetFromRemote(
        remoteInput({ fetchImpl, expectedKind: 'image', title: 'from the cdn' }),
      );
      expect(row).toMatchObject({ mime: 'image/png', bytes: 70_000, sha256: sha256Of(bytes) });
      expect(fs.readFileSync(absolutePathFor(row?.storage_path ?? ''))).toEqual(
        Buffer.from(bytes),
      );
      expect(listPartFiles(assets.root)).toEqual([]);
    });

    it('aborts_midway_over_the_cap_and_leaves_no_row_and_no_part_file', async () => {
      setMediaEnv({ MEDIA_ASSET_MAX_BYTES_MB: '1' });
      let pulls = 0;
      const chunks = splitBytes(pngOfLength(3 * MIB, 2), 512 * 1024);
      const fetchImpl = stubFetch(() =>
        chunkedBody(chunks, {
          headers: { 'content-type': 'image/png' },
          onPull: () => {
            pulls += 1;
          },
        }),
      );
      await expect(storeAssetFromRemote(remoteInput({ fetchImpl }))).rejects.toBeInstanceOf(
        AssetTooLargeError,
      );
      expect(pulls).toBeLessThan(chunks.length);
      expect(listFiles(assets.root)).toEqual([]);
    });

    it('does_not_trust_a_content_length_that_understates_the_body', async () => {
      setMediaEnv({ MEDIA_ASSET_MAX_BYTES_MB: '1' });
      const chunks = splitBytes(pngOfLength(3 * MIB, 3), 512 * 1024);
      const fetchImpl = stubFetch(() =>
        chunkedBody(chunks, { headers: { 'content-length': '100', 'content-type': 'image/png' } }),
      );
      await expect(storeAssetFromRemote(remoteInput({ fetchImpl }))).rejects.toBeInstanceOf(
        AssetTooLargeError,
      );
      expect(listFiles(assets.root)).toEqual([]);
    });

    it('rejects_an_oversized_content_length_before_reading_a_single_byte', async () => {
      setMediaEnv({ MEDIA_ASSET_MAX_BYTES_MB: '1' });
      let pulls = 0;
      const fetchImpl = stubFetch(() =>
        chunkedBody(splitBytes(pngOfLength(MIB, 4), 1024), {
          headers: { 'content-length': String(3 * MIB), 'content-type': 'image/png' },
          onPull: () => {
            pulls += 1;
          },
        }),
      );
      await expect(storeAssetFromRemote(remoteInput({ fetchImpl }))).rejects.toBeInstanceOf(
        AssetTooLargeError,
      );
      expect(pulls).toBe(0);
    });

    it.each([404, 500])('fails_with_a_download_error_on_http_%i', async (status) => {
      const fetchImpl = stubFetch(() => new Response('nope', { status }));
      const failure = storeAssetFromRemote(remoteInput({ fetchImpl }));
      await expect(failure).rejects.toBeInstanceOf(AssetDownloadError);
      const error = (await failure.catch((reason: unknown) => reason)) as AssetDownloadError;
      // The operator's reason keeps the host and the status; what a client reads names neither.
      expect(error.detail).toContain(`HTTP ${status}`);
      expect(error.detail).toContain('cdn.example.com');
      expect(error.message).toBe(ASSET_DOWNLOAD_CLIENT_MESSAGE);
      expect(error.message).not.toMatch(/cdn\.example\.com|HTTP/);
      expect(listFiles(assets.root)).toEqual([]);
    });

    it('never_puts_the_url_query_into_an_error_message', async () => {
      const fetchImpl = stubFetch(() => new Response('nope', { status: 403 }));
      const failure = storeAssetFromRemote(
        remoteInput({ fetchImpl, url: 'https://cdn.example.com/a.png?token=s3cret' }),
      );
      await expect(failure).rejects.not.toThrow(/s3cret/);
    });

    it('stops_after_the_first_chunk_when_the_body_is_an_html_error_page', async () => {
      let pulls = 0;
      const page = padTo(buildHtml(), 4096);
      const chunks = splitBytes(page, 512);
      const fetchImpl = stubFetch(() =>
        chunkedBody(chunks, {
          headers: { 'content-type': 'text/html' },
          onPull: () => {
            pulls += 1;
          },
        }),
      );
      await expect(storeAssetFromRemote(remoteInput({ fetchImpl }))).rejects.toBeInstanceOf(
        AssetMimeError,
      );
      expect(pulls).toBeLessThan(chunks.length);
      expect(listFiles(assets.root)).toEqual([]);
    });

    it('rejects_a_response_whose_declared_type_contradicts_its_bytes', async () => {
      const fetchImpl = stubFetch(() =>
        chunkedBody(splitBytes(pngOfLength(1024, 5), 512), {
          headers: { 'content-type': 'image/jpeg' },
        }),
      );
      await expect(storeAssetFromRemote(remoteInput({ fetchImpl }))).rejects.toThrow(
        /contradicts/,
      );
      expect(listFiles(assets.root)).toEqual([]);
    });

    it('rejects_audio_when_an_image_was_expected', async () => {
      const fetchImpl = stubFetch(() =>
        chunkedBody(splitBytes(padTo(buildMp3(), 1024), 256), {
          headers: { 'content-type': 'audio/mpeg' },
        }),
      );
      await expect(
        storeAssetFromRemote(remoteInput({ fetchImpl, expectedKind: 'image' })),
      ).rejects.toBeInstanceOf(AssetMimeError);
      expect(listFiles(assets.root)).toEqual([]);
    });

    it('turns_a_body_that_breaks_midway_into_a_download_error_without_leftovers', async () => {
      const chunks = splitBytes(pngOfLength(4096, 6), 1024).slice(0, 2);
      const fetchImpl = stubFetch(() =>
        chunkedBody(chunks, {
          headers: { 'content-type': 'image/png' },
          failWith: new TypeError('terminated'),
        }),
      );
      const failure = storeAssetFromRemote(remoteInput({ fetchImpl }));
      await expect(failure).rejects.toBeInstanceOf(AssetDownloadError);
      const error = (await failure.catch((reason: unknown) => reason)) as AssetDownloadError;
      expect(error.detail).toMatch(/interrupted: terminated/);
      expect(error.message).toBe(ASSET_DOWNLOAD_CLIENT_MESSAGE);
      expect(listFiles(assets.root)).toEqual([]);
    });

    it('turns_a_refused_connection_into_a_download_error_not_a_500', async () => {
      const fetchImpl = stubFetch(() => {
        throw new TypeError('fetch failed');
      });

      const failure = storeAssetFromRemote(remoteInput({ fetchImpl }));

      const error = (await failure.catch((reason: unknown) => reason)) as AssetDownloadError;
      expect(error).toBeInstanceOf(AssetDownloadError);
      expect(error.detail).toMatch(/cdn\.example\.com.*fetch failed/);
      expect(error.message).toBe(ASSET_DOWNLOAD_CLIENT_MESSAGE);
      expect(listFiles(assets.root)).toEqual([]);
    });

    it('rethrows_the_callers_own_abort_reason_and_cleans_up', async () => {
      const controller = new AbortController();
      const reason = new Error('cancelled by the caller');
      const chunks = splitBytes(pngOfLength(8192, 7), 1024);
      const fetchImpl = stubFetch(() =>
        chunkedBody(chunks, {
          headers: { 'content-type': 'image/png' },
          onPull: (index) => {
            if (index === 2) controller.abort(reason);
          },
        }),
      );
      await expect(
        storeAssetFromRemote(remoteInput({ fetchImpl, signal: controller.signal })),
      ).rejects.toBe(reason);
      expect(listFiles(assets.root)).toEqual([]);
    });

    it('gives_up_on_a_body_that_stalls_past_the_deadline', async () => {
      const stalled = new ReadableStream<Uint8Array>(
        { pull: () => new Promise<void>(() => undefined) },
        { highWaterMark: 0 },
      );
      const fetchImpl = stubFetch(
        () => new Response(stalled, { headers: { 'content-type': 'image/png' } }),
      );
      const failure = storeAssetFromRemote(remoteInput({ fetchImpl, timeoutMs: 60 }));
      const error = (await failure.catch((reason: unknown) => reason)) as AssetDownloadError;
      expect(error).toBeInstanceOf(AssetDownloadError);
      expect(error.detail).toMatch(/deadline/);
      expect(listFiles(assets.root)).toEqual([]);
    });

    it('lets_the_ssrf_guard_refuse_a_private_target_before_any_request', async () => {
      let calls = 0;
      const fetchImpl = stubFetch(() => {
        calls += 1;
        return new Response('x');
      });
      await expect(
        storeAssetFromRemote(
          remoteInput({ fetchImpl, url: 'http://127.0.0.1/a.png', source: 'client' }),
        ),
      ).rejects.toBeInstanceOf(RemoteUrlRejectedError);
      expect(calls).toBe(0);
      expect(listFiles(assets.root)).toEqual([]);
    });
  });
});

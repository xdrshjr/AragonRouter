import fsp from 'node:fs/promises';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { execute } from '@/lib/db';
import { absolutePathFor } from '@/lib/media/assets/paths';
import { storeAssetFromBytes } from '@/lib/media/assets/store';
import { MediaValidationError } from '@/lib/media/errors';
import {
  REFERENCE_INLINE_MAX_BYTES,
  resolveReference,
  resolveReferenceList,
} from '@/lib/media/gateway/references';
import type { MediaAssetRow, MediaCaller } from '@/lib/media/types';
import { makeDataUri } from '../adapters/helpers';
import { adminCaller, memberCaller, memberKeyCaller, systemKeyCaller } from '../caller-fixtures';
import {
  buildJpeg,
  buildMp3,
  buildMp4,
  buildWebp,
  padTo,
  pngOfLength,
  pngOfSize,
} from '../assets/fixtures';
import { closeWorld, openWorld, type GatewayWorld } from './gateway-fixtures';

const FIELD = 'referenceImage';
const MIB = 1024 * 1024;

interface Owner {
  userId: string | null;
  apiKeyId: string | null;
  isAdmin: boolean;
}

const MEMBER_OWNER: Owner = { userId: 'user-1', apiKeyId: null, isAdmin: false };

async function store(
  bytes: Uint8Array,
  owner: Owner,
  declaredMime: string,
): Promise<MediaAssetRow> {
  const row = await storeAssetFromBytes(bytes, {
    owner,
    origin: 'generated',
    declaredMime,
    now: Date.now(),
  });
  if (!row) throw new Error('fixture: the asset was not stored');
  return row;
}

const refTo = (id: string): string => `/api/v1/media/assets/${id}`;

async function failureOf(promise: Promise<unknown>): Promise<unknown> {
  try {
    await promise;
  } catch (error) {
    return error;
  }
  throw new Error('expected the call to fail');
}

describe('reference images', () => {
  let world: GatewayWorld;
  let caller: MediaCaller;

  beforeEach(() => {
    world = openWorld();
    caller = memberCaller();
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    closeWorld(world);
  });

  describe('a site asset', () => {
    it.each([
      ['png', () => pngOfLength(512, 1), 'image/png'],
      ['jpeg', () => padTo(buildJpeg(), 512, 2), 'image/jpeg'],
      ['webp', () => padTo(buildWebp('VP8X'), 512, 3), 'image/webp'],
    ])('becomes_a_%s_data_uri_and_is_recorded_by_id_only', async (_name, bytes, mime) => {
      const content = bytes();
      const asset = await store(content, MEMBER_OWNER, mime);

      const resolved = await resolveReference(caller, FIELD, refTo(asset.id));

      expect(resolved.wire).toBe(`data:${mime};base64,${Buffer.from(content).toString('base64')}`);
      expect(resolved.stored).toEqual({ type: 'asset', id: asset.id });
      expect(JSON.stringify(resolved.stored)).not.toContain('base64');
    });

    it('is_resolved_without_any_network_access', async () => {
      const fetchSpy = vi.fn();
      vi.stubGlobal('fetch', fetchSpy);
      const asset = await store(pngOfLength(512, 4), MEMBER_OWNER, 'image/png');

      await resolveReference(caller, FIELD, refTo(asset.id));

      expect(fetchSpy).not.toHaveBeenCalled();
    });

    it('tolerates_surrounding_whitespace', async () => {
      const asset = await store(pngOfLength(512, 5), MEMBER_OWNER, 'image/png');

      const resolved = await resolveReference(caller, FIELD, `  ${refTo(asset.id)}\n`);

      expect(resolved.stored).toEqual({ type: 'asset', id: asset.id });
    });

    it('is_usable_by_the_system_key_that_produced_it_but_by_no_other_caller', async () => {
      const own = systemKeyCaller('key-system-1');
      const asset = await store(
        pngOfLength(512, 6),
        { userId: null, apiKeyId: 'key-system-1', isAdmin: false },
        'image/png',
      );

      await expect(resolveReference(own, FIELD, refTo(asset.id))).resolves.toMatchObject({
        stored: { type: 'asset' },
      });
      for (const other of [systemKeyCaller('key-system-2'), caller, memberKeyCaller()]) {
        expect(await failureOf(resolveReference(other, FIELD, refTo(asset.id)))).toMatchObject({
          code: 'invalid_request',
          field: FIELD,
        });
      }
    });

    it('is_usable_by_an_administrator_for_any_account', async () => {
      const asset = await store(pngOfLength(512, 7), MEMBER_OWNER, 'image/png');

      await expect(resolveReference(adminCaller(), FIELD, refTo(asset.id))).resolves.toBeTruthy();
    });

    it("is_refused_with_a_400_when_somebody_elses_or_missing_or_deleted", async () => {
      const foreign = await store(
        pngOfLength(512, 8),
        { ...MEMBER_OWNER, userId: 'user-2' },
        'image/png',
      );
      const deleted = await store(pngOfLength(512, 9), MEMBER_OWNER, 'image/png');
      execute('UPDATE media_assets SET deleted_at = ? WHERE id = ?', [Date.now(), deleted.id]);
      const expired = await store(pngOfLength(512, 10), MEMBER_OWNER, 'image/png');
      execute('UPDATE media_assets SET expires_at = ? WHERE id = ?', [1, expired.id]);
      const missing = '00000000-0000-4000-8000-000000000000';

      const errors = await Promise.all(
        [foreign.id, deleted.id, expired.id, missing].map((id) =>
          failureOf(resolveReference(caller, FIELD, refTo(id))),
        ),
      );

      for (const error of errors) {
        expect(error).toBeInstanceOf(MediaValidationError);
        expect(error).toMatchObject({ code: 'invalid_request', field: FIELD, status: 400 });
      }
      // Nothing tells "exists but not yours" from "does not exist".
      expect(new Set(errors.map((error) => (error as Error).message)).size).toBe(1);
    });

    it.each([
      ['audio', () => padTo(buildMp3(), 256, 1), 'audio/mpeg'],
      ['video', () => padTo(buildMp4(), 256, 1), 'video/mp4'],
    ])('refuses_%s_assets', async (_name, bytes, mime) => {
      const asset = await store(bytes(), MEMBER_OWNER, mime);

      const error = await failureOf(resolveReference(caller, FIELD, refTo(asset.id)));

      expect(error).toMatchObject({ code: 'invalid_request', field: FIELD });
      expect((error as Error).message).toMatch(/PNG, JPEG or WebP/);
    });

    it('refuses_an_image_type_the_upstreams_do_not_take', async () => {
      const gif = padTo(Uint8Array.from([...Buffer.from('GIF89a'), 5, 0, 7, 0, 0]), 256, 1);
      const asset = await store(gif, MEMBER_OWNER, 'image/gif');

      expect(await failureOf(resolveReference(caller, FIELD, refTo(asset.id)))).toMatchObject({
        code: 'invalid_request',
        field: FIELD,
      });
    });

    it('refuses_an_asset_over_the_inline_limit_and_names_the_field', async () => {
      const oversize = pngOfLength(REFERENCE_INLINE_MAX_BYTES + MIB, 11);
      const asset = await store(oversize, MEMBER_OWNER, 'image/png');

      const error = await failureOf(resolveReference(caller, FIELD, refTo(asset.id)));

      expect(error).toMatchObject({ code: 'invalid_request', field: FIELD, status: 400 });
    });

    it('accepts_an_asset_exactly_at_the_inline_limit', async () => {
      const exact = pngOfLength(REFERENCE_INLINE_MAX_BYTES, 12);
      const asset = await store(exact, MEMBER_OWNER, 'image/png');

      await expect(resolveReference(caller, FIELD, refTo(asset.id))).resolves.toBeTruthy();
    });

    it('answers_400_and_not_404_when_the_file_is_missing_from_this_hosts_disk', async () => {
      const asset = await store(pngOfLength(512, 13), MEMBER_OWNER, 'image/png');
      await fsp.rm(absolutePathFor(asset.storage_path));

      const error = await failureOf(resolveReference(caller, FIELD, refTo(asset.id)));

      expect(error).toMatchObject({ code: 'invalid_request', field: FIELD, status: 400 });
    });
  });

  describe('anything else that is a relative path', () => {
    const id = '4f0c2d8e-1b3a-4c5d-8e7f-9a0b1c2d3e4f';

    it.each([
      ['a_file_path', '/etc/passwd'],
      ['a_protocol_relative_url', '//evil.example/x.png'],
      ['a_job_path', `/api/v1/media/jobs/${id}`],
      ['an_asset_path_with_a_suffix', `/api/v1/media/assets/${id}/extra`],
      ['an_asset_path_with_a_query', `/api/v1/media/assets/${id}?x=1`],
      ['an_asset_path_with_a_slash', `/api/v1/media/assets/${id}/`],
      ['an_asset_path_with_a_short_id', '/api/v1/media/assets/abc'],
      ['an_upper_case_id', `/api/v1/media/assets/${id.toUpperCase()}`],
      ['a_traversal', '/api/v1/media/assets/../../admin/users'],
      ['an_encoded_traversal', '/api/v1/media/assets/%2e%2e%2f%2e%2e%2fsecret'],
    ])('is_refused_as_%s', async (_name, value) => {
      const error = await failureOf(resolveReference(caller, FIELD, value));

      expect(error).toMatchObject({ code: 'invalid_request', field: FIELD });
    });

    it.each([undefined, null, '', '   ', 42, { url: 'x' }, ['x']])('refuses_%j', async (value) => {
      const error = await failureOf(resolveReference(caller, FIELD, value));

      expect(error).toMatchObject({ code: 'invalid_request', field: FIELD });
    });
  });

  describe('references that are not site assets', () => {
    it('passes_a_url_through_for_the_adapter_to_judge_and_records_it_as_a_url', async () => {
      const resolved = await resolveReference(caller, FIELD, 'https://example.com/in.png');

      expect(resolved).toEqual({
        wire: 'https://example.com/in.png',
        stored: { type: 'url', url: 'https://example.com/in.png' },
      });
    });

    it('cuts_a_recorded_url_to_512_characters_but_forwards_it_whole', async () => {
      const url = `https://example.com/${'a'.repeat(700)}.png`;

      const resolved = await resolveReference(caller, FIELD, url);

      expect(resolved.wire).toBe(url);
      expect(resolved.stored).toEqual({ type: 'url', url: url.slice(0, 512) });
    });

    it('records_a_data_uri_by_its_size_and_type_never_by_content', async () => {
      const uri = makeDataUri('image/png', 32);
      const decodedBytes = Buffer.from(uri.split(',')[1] ?? '', 'base64').length;

      const resolved = await resolveReference(caller, FIELD, uri);

      expect(resolved.wire).toBe(uri);
      expect(resolved.stored).toEqual({ type: 'inline', bytes: decodedBytes, mime: 'image/png' });
      expect(JSON.stringify(resolved.stored)).not.toContain('base64');
    });

    it('counts the base64 padding of a data uri by its tail, one or two characters', async () => {
      const one = await resolveReference(caller, FIELD, 'data:image/png;base64,QUJDREU=');
      const two = await resolveReference(caller, FIELD, 'data:image/png;base64,QUJDRA==');
      const none = await resolveReference(caller, FIELD, 'data:image/png;base64,QUJD');

      expect(one.stored).toMatchObject({ bytes: 5 });
      expect(two.stored).toMatchObject({ bytes: 4 });
      expect(none.stored).toMatchObject({ bytes: 3 });
    });

    it('reads_a_long_run_of_padding_characters_in_linear_time_not_quadratic', async () => {
      // `/=+$/` backtracks quadratically on this payload: 40k characters took ~0.7 s and a
      // request body of a megabyte froze the process for minutes.
      const hostile = `data:image/png;base64,${'='.repeat(60_000)}a`;
      const startedAt = performance.now();

      await resolveReference(caller, FIELD, hostile);

      expect(performance.now() - startedAt).toBeLessThan(250);
    });
  });

  describe('a video frame (RW-9, AC-37)', () => {
    const FRAME = { checksFrameSize: true } as const;

    async function storePng(width: number, height: number, salt: number): Promise<MediaAssetRow> {
      return store(pngOfSize(width, height, 512, salt), MEMBER_OWNER, 'image/png');
    }

    it.each([
      ['300 x 300, the smallest side', 300, 300],
      ['6000 x 6000, the largest side and the 36 million pixel ceiling', 6000, 6000],
      ['400 x 1000, the narrowest ratio (0.4)', 400, 1000],
      ['1000 x 400, the widest ratio (2.5)', 1000, 400],
    ])('accepts_%s', async (_name, width, height) => {
      const asset = await storePng(width, height, width + height);

      await expect(resolveReference(caller, FIELD, refTo(asset.id), FRAME)).resolves.toMatchObject({
        stored: { type: 'asset', id: asset.id },
      });
    });

    it.each([
      ['a side of 299 px', 299, 400, /300 to 6000 px/],
      ['a side of 6001 px', 6001, 4000, /300 to 6000 px/],
      ['a height of 299 px', 400, 299, /300 to 6000 px/],
      ['a ratio of 0.39', 390, 1000, /0\.4 to 2\.5/],
      ['a ratio of 2.51', 1004, 400, /0\.4 to 2\.5/],
    ])('refuses_%s_and_says_which_field_and_why', async (_name, width, height, reason) => {
      const asset = await storePng(width, height, width * 7 + height);

      const error = await failureOf(resolveReference(caller, FIELD, refTo(asset.id), FRAME));

      expect(error).toBeInstanceOf(MediaValidationError);
      expect(error).toMatchObject({ code: 'invalid_request', field: FIELD, status: 400 });
      expect((error as Error).message).toMatch(reason);
      expect((error as Error).message).toContain(`${width} x ${height}`);
    });

    it('judges_the_size_before_reading_the_file', async () => {
      const asset = await storePng(299, 299, 91);
      const opened = vi.spyOn(fsp, 'open');

      await failureOf(resolveReference(caller, FIELD, refTo(asset.id), FRAME));

      expect(opened).not.toHaveBeenCalled();
    });

    it('lets_a_picture_through_whose_size_the_library_could_not_read', async () => {
      const asset = await storePng(299, 299, 92);
      execute('UPDATE media_assets SET width = NULL, height = NULL WHERE id = ?', [asset.id]);

      await expect(resolveReference(caller, FIELD, refTo(asset.id), FRAME)).resolves.toBeTruthy();
    });

    it('does_not_apply_to_an_image_reference_or_to_a_url', async () => {
      const small = await storePng(4, 3, 93);

      await expect(resolveReference(caller, FIELD, refTo(small.id))).resolves.toBeTruthy();
      await expect(
        resolveReference(caller, FIELD, 'https://example.com/tiny.png', FRAME),
      ).resolves.toMatchObject({ stored: { type: 'url' } });
    });

    it('names_the_failing_entry_of_a_reference_list', async () => {
      const fine = await storePng(640, 480, 94);
      const tiny = await storePng(100, 100, 95);

      const error = await failureOf(
        resolveReferenceList(
          caller,
          'referenceImageUrls',
          [refTo(fine.id), refTo(tiny.id)],
          FRAME,
        ),
      );

      expect(error).toMatchObject({ code: 'invalid_request', field: 'referenceImageUrls[1]' });
    });
  });

  describe('a list of references', () => {
    it('refuses_more_entries_than_a_video_takes_before_reading_any_of_them', async () => {
      const asset = await store(pngOfLength(512, 15), MEMBER_OWNER, 'image/png');
      const opened = vi.spyOn(fsp, 'open');
      const tooMany = Array.from({ length: 9 }, () => refTo(asset.id));

      const error = await failureOf(resolveReferenceList(caller, 'referenceImageUrls', tooMany));

      expect(error).toMatchObject({ code: 'invalid_request', field: 'referenceImageUrls' });
      expect(opened).not.toHaveBeenCalled();
    });

    it('is_empty_when_the_field_is_absent', async () => {
      expect(await resolveReferenceList(caller, 'referenceImageUrls', undefined)).toEqual([]);
      expect(await resolveReferenceList(caller, 'referenceImageUrls', null)).toEqual([]);
    });

    it('resolves_every_entry_in_order_and_mixes_assets_with_urls', async () => {
      const asset = await store(pngOfLength(512, 14), MEMBER_OWNER, 'image/png');

      const resolved = await resolveReferenceList(caller, 'referenceImageUrls', [
        'https://example.com/a.png',
        refTo(asset.id),
      ]);

      expect(resolved.map((entry) => entry.stored.type)).toEqual(['url', 'asset']);
      expect(resolved[1]?.wire).toMatch(/^data:image\/png;base64,/);
    });

    it('names_the_failing_entry_by_its_index', async () => {
      const error = await failureOf(
        resolveReferenceList(caller, 'referenceImageUrls', [
          'https://example.com/a.png',
          '/etc/passwd',
        ]),
      );

      expect(error).toMatchObject({ code: 'invalid_request', field: 'referenceImageUrls[1]' });
    });

    it('refuses_a_value_that_is_not_a_list', async () => {
      const error = await failureOf(
        resolveReferenceList(caller, 'referenceImageUrls', 'https://example.com/a.png'),
      );

      expect(error).toMatchObject({ code: 'invalid_request', field: 'referenceImageUrls' });
    });
  });
});

import fs from 'node:fs';
import fsp from 'node:fs/promises';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { MediaAssetNotFoundError, MediaValidationError } from '@/lib/media/errors';
import { absolutePathFor } from '@/lib/media/assets/paths';
import { parseByteRange, readAssetBytes, serveAsset } from '@/lib/media/assets/serve';
import { storeAssetFromBytes } from '@/lib/media/assets/store';
import type { MediaAssetRow } from '@/lib/media/types';
import { prepareTestEnv } from '../../test-helpers';
import {
  buildJpeg,
  buildMp3,
  buildMp4,
  makeAssetsRoot,
  NOW,
  padTo,
  pngOfLength,
  resetMediaEnv,
  setMediaEnv,
} from './fixtures';

const SIZE = 1000;
const OWNER = { userId: 'user-1', apiKeyId: null, isAdmin: false };

async function storeRow(bytes: Uint8Array): Promise<MediaAssetRow> {
  const row = await storeAssetFromBytes(bytes, { owner: OWNER, origin: 'generated', now: NOW });
  if (!row) throw new Error('fixture store was refused');
  return row;
}

function get(headers: Record<string, string> = {}, method = 'GET'): Request {
  return new Request('http://localhost/api/v1/media/assets/x', { method, headers });
}

async function bodyOf(response: Response): Promise<Buffer> {
  return Buffer.from(await response.arrayBuffer());
}

describe('parseByteRange', () => {
  it.each([
    ['bytes=0-99', { kind: 'partial', start: 0, end: 99 }],
    ['bytes=900-', { kind: 'partial', start: 900, end: 999 }],
    ['bytes=-100', { kind: 'partial', start: 900, end: 999 }],
    ['bytes=990-5000', { kind: 'partial', start: 990, end: 999 }],
    ['bytes=-5000', { kind: 'partial', start: 0, end: 999 }],
    ['bytes=999-999', { kind: 'partial', start: 999, end: 999 }],
    ['BYTES=5-6', { kind: 'partial', start: 5, end: 6 }],
    ['  bytes=5-6  ', { kind: 'partial', start: 5, end: 6 }],
  ])('resolves_%s', (header, expected) => {
    expect(parseByteRange(header, SIZE)).toEqual(expected);
  });

  it.each(['bytes=1000-', 'bytes=5000-6000', 'bytes=-0', `bytes=${'9'.repeat(40)}-`])(
    'marks_%s_unsatisfiable',
    (header) => {
      expect(parseByteRange(header, SIZE)).toEqual({ kind: 'unsatisfiable' });
    },
  );

  it.each([
    'bytes=0-10,20-30',
    'bytes=abc',
    'items=0-5',
    'bytes=5-2',
    'bytes=',
    'bytes=-',
    'bytes 0-5',
    '0-5',
    '',
  ])('ignores_the_header_%j_and_answers_in_full', (header) => {
    expect(parseByteRange(header, SIZE)).toEqual({ kind: 'full' });
  });

  it('answers_in_full_when_there_is_no_header', () => {
    expect(parseByteRange(null, SIZE)).toEqual({ kind: 'full' });
  });

  it('treats_any_range_of_an_empty_file_as_unsatisfiable', () => {
    expect(parseByteRange('bytes=0-', 0)).toEqual({ kind: 'unsatisfiable' });
    expect(parseByteRange('bytes=-5', 0)).toEqual({ kind: 'unsatisfiable' });
  });
});

describe('serveAsset', () => {
  let assets: ReturnType<typeof makeAssetsRoot>;
  let bytes: Uint8Array;
  let row: MediaAssetRow;

  beforeEach(async () => {
    prepareTestEnv();
    assets = makeAssetsRoot();
    setMediaEnv({ MEDIA_ASSETS_DIR: assets.root });
    bytes = padTo(buildMp4(), SIZE, 3);
    row = await storeRow(bytes);
  });

  afterEach(() => {
    resetMediaEnv();
    assets.dispose();
  });

  describe('full responses', () => {
    it('streams_the_whole_file_with_the_documented_headers', async () => {
      const response = await serveAsset(get(), row);
      expect(response.status).toBe(200);
      expect(Object.fromEntries(response.headers)).toMatchObject({
        'content-type': 'video/mp4',
        'content-length': String(SIZE),
        'accept-ranges': 'bytes',
        etag: `"${row.sha256}"`,
        'cache-control': 'private, max-age=3600',
        'content-disposition': `inline; filename="${row.id}.mp4"`,
        'x-content-type-options': 'nosniff',
      });
      expect(response.headers.get('content-range')).toBeNull();
      expect(await bodyOf(response)).toEqual(Buffer.from(bytes));
    });

    it('names_the_download_after_the_stored_extension_and_type', async () => {
      const jpeg = await storeRow(padTo(buildJpeg(), 300, 4));
      const audio = await storeRow(padTo(buildMp3(), 300, 5));
      const jpegResponse = await serveAsset(get(), jpeg);
      const audioResponse = await serveAsset(get(), audio);
      expect(jpegResponse.headers.get('content-type')).toBe('image/jpeg');
      expect(jpegResponse.headers.get('content-disposition')).toBe(
        `inline; filename="${jpeg.id}.jpg"`,
      );
      expect(audioResponse.headers.get('content-disposition')).toBe(
        `inline; filename="${audio.id}.mp3"`,
      );
      await jpegResponse.body?.cancel();
      await audioResponse.body?.cancel();
    });

    it('streams_a_multi_chunk_file_intact', async () => {
      const big = pngOfLength(3 * 1024 * 1024, 6);
      const bigRow = await storeRow(big);
      const response = await serveAsset(get(), bigRow);
      expect((await bodyOf(response)).equals(Buffer.from(big))).toBe(true);
    });

    it('answers_head_with_the_headers_and_no_body', async () => {
      const response = await serveAsset(get({}, 'HEAD'), row);
      expect(response.status).toBe(200);
      expect(response.headers.get('content-length')).toBe(String(SIZE));
      expect(await response.text()).toBe('');
    });
  });

  describe('ranges (RV-21)', () => {
    it.each([
      ['bytes=0-99', 0, 99],
      ['bytes=900-', 900, 999],
      ['bytes=-100', 900, 999],
      ['bytes=990-5000', 990, 999],
    ])('answers_%s_with_206_and_the_matching_slice', async (header, start, end) => {
      const response = await serveAsset(get({ range: header }), row);
      expect(response.status).toBe(206);
      expect(response.headers.get('content-range')).toBe(`bytes ${start}-${end}/${SIZE}`);
      expect(response.headers.get('content-length')).toBe(String(end - start + 1));
      expect(response.headers.get('accept-ranges')).toBe('bytes');
      expect(await bodyOf(response)).toEqual(Buffer.from(bytes.subarray(start, end + 1)));
    });

    it('serves_a_range_from_the_middle_of_a_multi_chunk_file', async () => {
      const big = pngOfLength(3 * 1024 * 1024, 7);
      const bigRow = await storeRow(big);
      const response = await serveAsset(get({ range: 'bytes=1000000-2000000' }), bigRow);
      expect(response.status).toBe(206);
      const slice = big.subarray(1_000_000, 2_000_001);
      expect((await bodyOf(response)).equals(Buffer.from(slice))).toBe(true);
    });

    it.each(['bytes=1000-', 'bytes=5000-6000', 'bytes=-0'])(
      'answers_%s_with_416_and_the_size_in_content_range',
      async (header) => {
        const response = await serveAsset(get({ range: header }), row);
        expect(response.status).toBe(416);
        expect(response.headers.get('content-range')).toBe(`bytes */${SIZE}`);
        expect(await response.text()).toBe('');
      },
    );

    it.each(['bytes=0-10,20-30', 'bytes=abc', 'items=0-5', 'bytes=5-2', 'bytes='])(
      'ignores_the_header_%j_and_answers_200_in_full',
      async (header) => {
        const response = await serveAsset(get({ range: header }), row);
        expect(response.status).toBe(200);
        expect(response.headers.get('content-range')).toBeNull();
        expect(response.headers.get('content-length')).toBe(String(SIZE));
        expect(await bodyOf(response)).toEqual(Buffer.from(bytes));
      },
    );

    it('honours_if_range_only_while_it_names_the_stored_version', async () => {
      const matching = await serveAsset(
        get({ range: 'bytes=0-9', 'if-range': `"${row.sha256}"` }),
        row,
      );
      expect(matching.status).toBe(206);
      await matching.body?.cancel();
      const stale = await serveAsset(get({ range: 'bytes=0-9', 'if-range': '"other"' }), row);
      expect(stale.status).toBe(200);
      expect(stale.headers.get('content-length')).toBe(String(SIZE));
      await stale.body?.cancel();
    });
  });

  describe('conditional requests', () => {
    it.each([
      ['the strong tag', (sha: string) => `"${sha}"`],
      ['a weak tag', (sha: string) => `W/"${sha}"`],
      ['a list holding it', (sha: string) => `"nope", "${sha}"`],
      ['a wildcard', () => '*'],
    ])('answers_304_without_a_body_for_%s', async (_label, build) => {
      const response = await serveAsset(get({ 'if-none-match': build(row.sha256) }), row);
      expect(response.status).toBe(304);
      expect(response.headers.get('etag')).toBe(`"${row.sha256}"`);
      expect(response.headers.get('cache-control')).toBe('private, max-age=3600');
      expect(response.headers.get('x-content-type-options')).toBe('nosniff');
      expect(await response.text()).toBe('');
    });

    it('answers_200_when_the_tag_does_not_match', async () => {
      const response = await serveAsset(get({ 'if-none-match': '"someone-else"' }), row);
      expect(response.status).toBe(200);
      await response.body?.cancel();
    });
  });

  describe('file handles', () => {
    let opened: fsp.FileHandle[];

    beforeEach(() => {
      opened = [];
      const realOpen = fsp.open.bind(fsp);
      vi.spyOn(fsp, 'open').mockImplementation((async (...args: Parameters<typeof fsp.open>) => {
        const handle = await realOpen(...args);
        opened.push(handle);
        return handle;
      }) as typeof fsp.open);
    });

    it('closes_the_handle_of_a_response_that_has_no_body', async () => {
      await serveAsset(get({ range: 'bytes=5000-' }), row);
      await serveAsset(get({ 'if-none-match': '*' }), row);
      await serveAsset(get({}, 'HEAD'), row);
      expect(opened).toHaveLength(3);
      expect(opened.map((handle) => handle.fd)).toEqual([-1, -1, -1]);
    });

    it('destroys_the_read_stream_when_the_client_goes_away', async () => {
      const big = pngOfLength(4 * 1024 * 1024, 8);
      const bigRow = await storeRow(big);
      opened.length = 0;
      const response = await serveAsset(get(), bigRow);
      const reader = response.body?.getReader();
      await reader?.read();
      expect(opened[0]?.fd).not.toBe(-1);
      await reader?.cancel();
      await vi.waitFor(() => expect(opened[0]?.fd).toBe(-1));
    });

    it('closes_the_handle_once_the_body_has_been_read_to_the_end', async () => {
      const response = await serveAsset(get(), row);
      await bodyOf(response);
      await vi.waitFor(() => expect(opened[0]?.fd).toBe(-1));
    });
  });

  describe('a row whose file is missing (RV-15)', () => {
    it('answers_404_not_found_and_warns_instead_of_failing', async () => {
      const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
      fs.rmSync(absolutePathFor(row.storage_path));
      const response = await serveAsset(get(), row);
      expect(response.status).toBe(404);
      expect(response.headers.get('content-type')).toContain('application/json');
      expect(await response.json()).toEqual({
        error: { message: 'not found', code: 'not_found' },
      });
      expect(warn).toHaveBeenCalledWith(expect.stringContaining(row.id));
    });

    it('answers_404_for_a_range_request_too', async () => {
      vi.spyOn(console, 'warn').mockImplementation(() => undefined);
      fs.rmSync(absolutePathFor(row.storage_path));
      const response = await serveAsset(get({ range: 'bytes=0-9' }), row);
      expect(response.status).toBe(404);
    });

    it('does_not_leak_the_storage_path_to_the_client', async () => {
      vi.spyOn(console, 'warn').mockImplementation(() => undefined);
      fs.rmSync(absolutePathFor(row.storage_path));
      const text = await (await serveAsset(get(), row)).text();
      expect(text).not.toContain(row.sha256);
    });
  });
});

describe('readAssetBytes', () => {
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

  it('returns_the_stored_bytes', async () => {
    const bytes = pngOfLength(2000, 1);
    const row = await storeRow(bytes);
    expect(Buffer.from(await readAssetBytes(row, 4096))).toEqual(Buffer.from(bytes));
  });

  it('accepts_a_file_exactly_at_the_limit', async () => {
    const row = await storeRow(pngOfLength(2000, 2));
    expect(await readAssetBytes(row, 2000)).toHaveLength(2000);
  });

  it('refuses_a_file_larger_than_the_limit', async () => {
    const row = await storeRow(pngOfLength(2000, 3));
    await expect(readAssetBytes(row, 1999)).rejects.toBeInstanceOf(MediaValidationError);
  });

  it('reports_a_missing_file_as_not_found', async () => {
    vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    const row = await storeRow(pngOfLength(2000, 4));
    fs.rmSync(absolutePathFor(row.storage_path));
    await expect(readAssetBytes(row, 4096)).rejects.toBeInstanceOf(MediaAssetNotFoundError);
  });
});

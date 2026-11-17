import { describe, expect, it } from 'vitest';
import { AssetMimeError } from '@/lib/media/errors';
import { readMediaMetadata, resolveMime, sniffMedia } from '@/lib/media/assets/sniff';
import {
  buildBareMp3Frame,
  buildGif,
  buildHtml,
  buildJpeg,
  buildMp3,
  buildMp4,
  buildOgg,
  buildPng,
  buildSvg,
  buildWav,
  buildWebm,
  buildWebp,
  padTo,
} from './fixtures';

describe('sniffMedia', () => {
  it.each([
    ['image/png', 'image', buildPng()],
    ['image/jpeg', 'image', buildJpeg()],
    ['image/gif', 'image', buildGif()],
    ['image/webp', 'image', buildWebp('VP8X')],
    ['video/mp4', 'video', buildMp4()],
    ['video/webm', 'video', buildWebm()],
    ['audio/mpeg', 'audio', buildMp3()],
    ['audio/mpeg', 'audio', buildBareMp3Frame()],
    ['audio/wav', 'audio', buildWav({ seconds: 0.01 })],
    ['audio/ogg', 'audio', buildOgg()],
  ])('recognises_%s_by_its_magic_bytes_%#', (mime, kind, bytes) => {
    expect(sniffMedia(bytes)).toEqual({ mime, kind });
  });

  it.each([
    ['svg', buildSvg()],
    ['html', buildHtml()],
    ['empty', new Uint8Array(0)],
    ['matroska', buildWebm('matroska')],
    ['avif still', buildMp4({ brand: 'avif' })],
    ['quicktime', buildMp4({ brand: 'qt  ' })],
    ['random text', new TextEncoder().encode('hello world, this is not media')],
  ])('refuses_%s_as_outside_the_whitelist', (_label, bytes) => {
    expect(sniffMedia(bytes)).toBeNull();
  });

  it('does_not_mistake_an_adts_aac_frame_for_mp3', () => {
    expect(sniffMedia(Uint8Array.from([0xff, 0xf1, 0x50, 0x80]))).toBeNull();
  });
});

describe('resolveMime', () => {
  const png = padTo(buildPng(), 512);

  it('prefers_the_sniffed_type_when_nothing_is_declared', () => {
    expect(resolveMime(null, png)).toEqual({ mime: 'image/png', kind: 'image' });
  });

  it.each([
    'image/png',
    'IMAGE/PNG; charset=binary',
    'application/octet-stream',
    'binary/octet-stream',
    '',
  ])('accepts_the_declared_type_%j_alongside_a_png', (declared) => {
    expect(resolveMime(declared, png).mime).toBe('image/png');
  });

  it.each([
    ['image/jpg', buildJpeg(), 'image/jpeg'],
    ['audio/mp3', buildMp3(), 'audio/mpeg'],
    ['audio/x-wav', buildWav({ seconds: 0.01 }), 'audio/wav'],
    ['audio/mp4', buildMp4(), 'video/mp4'],
  ])('treats_the_alias_%s_as_the_same_type', (declared, bytes, expected) => {
    expect(resolveMime(declared, bytes).mime).toBe(expected);
  });

  it('rejects_a_declared_type_that_contradicts_the_bytes', () => {
    expect(() => resolveMime('image/jpeg', png)).toThrow(AssetMimeError);
    expect(() => resolveMime('video/mp4', png)).toThrow(/contradicts/);
  });

  it('rejects_html_masquerading_as_an_image', () => {
    expect(() => resolveMime('image/png', buildHtml())).toThrow(AssetMimeError);
  });

  it('rejects_svg_even_when_it_is_declared_honestly', () => {
    const error = (() => {
      try {
        return resolveMime('image/svg+xml', buildSvg());
      } catch (caught) {
        return caught;
      }
    })();
    expect(error).toBeInstanceOf(AssetMimeError);
    expect((error as AssetMimeError).code).toBe('unsupported_media');
  });

  it('rejects_a_declared_svg_over_real_png_bytes', () => {
    expect(() => resolveMime('image/svg+xml', png)).toThrow(/contradicts/);
  });
});

describe('readMediaMetadata', () => {
  it('reads_png_dimensions_from_ihdr', () => {
    expect(readMediaMetadata(buildPng({ width: 640, height: 480 }), 'image/png')).toEqual({
      width: 640,
      height: 480,
      durationMs: null,
    });
  });

  it('reads_jpeg_dimensions_from_the_frame_header_past_app0', () => {
    const metadata = readMediaMetadata(buildJpeg({ width: 1024, height: 768 }), 'image/jpeg');
    expect(metadata).toMatchObject({ width: 1024, height: 768 });
  });

  it('reads_gif_dimensions', () => {
    expect(readMediaMetadata(buildGif({ width: 30, height: 20 }), 'image/gif')).toMatchObject({
      width: 30,
      height: 20,
    });
  });

  it.each(['VP8X', 'VP8L', 'VP8 '] as const)('reads_webp_dimensions_from_%s', (variant) => {
    const bytes = buildWebp(variant, { width: 321, height: 123 });
    expect(readMediaMetadata(bytes, 'image/webp')).toMatchObject({ width: 321, height: 123 });
  });

  it('reads_mp4_size_and_duration_from_moov', () => {
    const bytes = buildMp4({ width: 1280, height: 720, durationMs: 5000, timescale: 600 });
    expect(readMediaMetadata(bytes, 'video/mp4')).toEqual({
      width: 1280,
      height: 720,
      durationMs: 5000,
    });
  });

  it('reads_wav_duration_from_the_data_chunk', () => {
    const bytes = buildWav({ seconds: 2, sampleRate: 8000 });
    expect(readMediaMetadata(bytes.subarray(0, 64), 'audio/wav', bytes.length)).toMatchObject({
      durationMs: 2000,
    });
  });

  it('falls_back_to_the_file_size_for_a_streamed_wav_header', () => {
    const bytes = buildWav({ seconds: 1, sampleRate: 8000, streamedHeader: true });
    expect(readMediaMetadata(bytes.subarray(0, 64), 'audio/wav', bytes.length).durationMs).toBe(
      1000,
    );
  });

  it('returns_null_for_every_field_when_the_header_is_cut_off', () => {
    const cut = buildPng().subarray(0, 14);
    expect(readMediaMetadata(cut, 'image/png')).toEqual({
      width: null,
      height: null,
      durationMs: null,
    });
  });

  it('returns_null_for_an_mp4_whose_moov_is_missing_from_the_head', () => {
    const ftypOnly = buildMp4().subarray(0, 24);
    expect(readMediaMetadata(ftypOnly, 'video/mp4')).toEqual({
      width: null,
      height: null,
      durationMs: null,
    });
  });

  it('has_no_cheap_duration_for_mp3_so_it_stays_null', () => {
    expect(readMediaMetadata(buildMp3(), 'audio/mpeg').durationMs).toBeNull();
  });
});

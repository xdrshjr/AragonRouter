import { createHash } from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { EgressPlan } from '@/lib/egress';
import type { DnsLookup } from '@/lib/media/adapters/url-guard';
import { storagePathFor } from '@/lib/media/assets/paths';
import { insertAsset } from '@/lib/media/assets/repository';
import type { MediaAssetRow } from '@/lib/media/types';

/** Fixed clock for the asset tests: 2023-11-14 22:13:20 UTC. */
export const NOW = 1_700_000_000_000;
export const DAY_MS = 24 * 60 * 60 * 1000;

/**
 * Tiny media fixtures with real magic numbers and real header fields, plus the stubs the
 * asset tests share. Nothing here touches the network.
 */

const encoder = new TextEncoder();

export function ascii(text: string): number[] {
  return Array.from(encoder.encode(text));
}

export function concatBytes(...parts: (Uint8Array | number[])[]): Uint8Array {
  const total = parts.reduce((sum, part) => sum + part.length, 0);
  const result = new Uint8Array(total);
  let offset = 0;
  for (const part of parts) {
    result.set(part, offset);
    offset += part.length;
  }
  return result;
}

export function uint16(value: number, littleEndian = false): number[] {
  const view = new DataView(new ArrayBuffer(2));
  view.setUint16(0, value, littleEndian);
  return Array.from(new Uint8Array(view.buffer));
}

export function uint32(value: number, littleEndian = false): number[] {
  const view = new DataView(new ArrayBuffer(4));
  view.setUint32(0, value, littleEndian);
  return Array.from(new Uint8Array(view.buffer));
}

/**
 * Pad `prefix` with a repeating `salt` byte pattern up to `length`: the salt makes two
 * fixtures of the same type hash differently.
 */
export function padTo(prefix: Uint8Array, length: number, salt = 0): Uint8Array {
  const padded = new Uint8Array(Math.max(length, prefix.length));
  padded.set(prefix, 0);
  for (let index = prefix.length; index < padded.length; index += 1) {
    padded[index] = (salt + index) % 251;
  }
  return padded;
}

export interface ImageSize {
  width?: number;
  height?: number;
}

export function buildPng({ width = 4, height = 3 }: ImageSize = {}): Uint8Array {
  return Uint8Array.from([
    0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a,
    ...uint32(13), ...ascii('IHDR'), ...uint32(width), ...uint32(height),
    8, 2, 0, 0, 0, ...uint32(0),
  ]);
}

export function buildJpeg({ width = 8, height = 6 }: ImageSize = {}): Uint8Array {
  const app0 = [0xff, 0xe0, 0x00, 0x10, ...ascii('JFIF'), 0, 1, 1, 0, 0, 1, 0, 1, 0, 0];
  const frame = [
    0xff, 0xc0, 0x00, 0x11, 8, ...uint16(height), ...uint16(width),
    3, 1, 0x22, 0, 2, 0x11, 1, 3, 0x11, 1,
  ];
  return Uint8Array.from([0xff, 0xd8, ...app0, ...frame, 0xff, 0xda, 0x00, 0x02]);
}

export function buildGif({ width = 5, height = 7 }: ImageSize = {}): Uint8Array {
  return Uint8Array.from([...ascii('GIF89a'), ...uint16(width, true), ...uint16(height, true), 0]);
}

export type WebpVariant = 'VP8X' | 'VP8L' | 'VP8 ';

export function buildWebp(variant: WebpVariant, { width = 10, height = 12 }: ImageSize = {}) {
  const riff = [...ascii('RIFF'), ...uint32(0, true), ...ascii('WEBP')];
  if (variant === 'VP8X') {
    const canvas = [...uint32(0), width - 1, (width - 1) >> 8, (width - 1) >> 16];
    const tall = [height - 1, (height - 1) >> 8, (height - 1) >> 16];
    return Uint8Array.from([...riff, ...ascii('VP8X'), ...uint32(10, true), ...canvas, ...tall]);
  }
  if (variant === 'VP8L') {
    const packed = (width - 1) | ((height - 1) << 14);
    return Uint8Array.from([
      ...riff, ...ascii('VP8L'), ...uint32(5, true), 0x2f, ...uint32(packed >>> 0, true),
    ]);
  }
  return Uint8Array.from([
    ...riff, ...ascii('VP8 '), ...uint32(10, true), 0, 0, 0, 0x9d, 0x01, 0x2a,
    ...uint16(width, true), ...uint16(height, true),
  ]);
}

function box(type: string, ...payload: (Uint8Array | number[])[]): Uint8Array {
  const body = concatBytes(...payload);
  return concatBytes(uint32(body.length + 8), ascii(type), body);
}

export interface Mp4Options extends ImageSize {
  durationMs?: number;
  timescale?: number;
  /** `isom` by default; `avif` / `qt  ` are used to prove those are refused. */
  brand?: string;
}

export function buildMp4({
  width = 64,
  height = 48,
  durationMs = 2500,
  timescale = 1000,
  brand = 'isom',
}: Mp4Options = {}): Uint8Array {
  const ftyp = box('ftyp', ascii(brand), uint32(0), ascii('isom'));
  const duration = Math.round((durationMs * timescale) / 1000);
  const mvhd = box('mvhd', [0, 0, 0, 0], uint32(0), uint32(0), uint32(timescale), uint32(duration),
    new Uint8Array(80));
  const tkhdBody = concatBytes([0, 0, 0, 7], uint32(0), uint32(0), uint32(1), uint32(0),
    uint32(duration), new Uint8Array(8), new Uint8Array(8), new Uint8Array(36),
    uint32(width * 65536), uint32(height * 65536));
  const trak = box('trak', box('tkhd', tkhdBody));
  return concatBytes(ftyp, box('moov', mvhd, trak));
}

export interface WavOptions {
  seconds?: number;
  sampleRate?: number;
  /** Write 0xFFFFFFFF as the data size, like a streamed WAV does. */
  streamedHeader?: boolean;
}

export function buildWav({
  seconds = 1,
  sampleRate = 8000,
  streamedHeader = false,
}: WavOptions = {}): Uint8Array {
  const byteRate = sampleRate * 2;
  const dataSize = Math.round(seconds * byteRate);
  const header = [
    ...ascii('RIFF'), ...uint32(36 + dataSize, true), ...ascii('WAVE'),
    ...ascii('fmt '), ...uint32(16, true), ...uint16(1, true), ...uint16(1, true),
    ...uint32(sampleRate, true), ...uint32(byteRate, true), ...uint16(2, true), ...uint16(16, true),
    ...ascii('data'), ...uint32(streamedHeader ? 0xffffffff : dataSize, true),
  ];
  return concatBytes(header, new Uint8Array(dataSize));
}

export function buildMp3(): Uint8Array {
  return Uint8Array.from([...ascii('ID3'), 3, 0, 0, 0, 0, 0, 0, 0xff, 0xfb, 0x90, 0x00]);
}

export function buildBareMp3Frame(): Uint8Array {
  return Uint8Array.from([0xff, 0xfb, 0x90, 0x00, 0, 0, 0, 0]);
}

export function buildWebm(doctype = 'webm'): Uint8Array {
  return Uint8Array.from([
    0x1a, 0x45, 0xdf, 0xa3, 0x9f, 0x42, 0x86, 0x81, 1, 0x42, 0xf7, 0x81, 1,
    0x42, 0x82, 0x80 + doctype.length, ...ascii(doctype),
  ]);
}

export function buildOgg(): Uint8Array {
  return Uint8Array.from([...ascii('OggS'), 0, 2, 0, 0, 0, 0, 0, 0, 0, 0]);
}

export function buildSvg(): Uint8Array {
  return encoder.encode('<svg xmlns="http://www.w3.org/2000/svg"><script>alert(1)</script></svg>');
}

export function buildHtml(): Uint8Array {
  return encoder.encode('<!doctype html><html><body>error page</body></html>');
}

/** A valid-looking PNG of `length` bytes; `salt` makes the content (and hash) unique. */
export function pngOfLength(length: number, salt = 0): Uint8Array {
  return padTo(buildPng(), length, salt);
}

/**
 * A valid PNG whose header says `width` x `height` and whose file is `length` bytes: the size
 * the library records for it is what a video frame is judged on (RW-9).
 */
export function pngOfSize(width: number, height: number, length = 256, salt = 0): Uint8Array {
  return padTo(buildPng({ width, height }), length, salt);
}

const MEDIA_ENV_NAMES = [
  'MEDIA_ASSETS_DIR',
  'MEDIA_ASSET_MAX_BYTES_MB',
  'MEDIA_USER_STORAGE_MB',
  'MEDIA_ASSET_RETENTION_DAYS',
  'MEDIA_AUDIO_RETENTION_DAYS',
  'MEDIA_PURGE_GRACE_DAYS',
];

/** Set media environment variables for one test; `resetMediaEnv` undoes them all. */
export function setMediaEnv(values: Record<string, string>): void {
  for (const [name, value] of Object.entries(values)) process.env[name] = value;
}

export function resetMediaEnv(): void {
  for (const name of MEDIA_ENV_NAMES) delete process.env[name];
}

let rowSequence = 0;

/** A complete `media_assets` row with sensible defaults; `overrides` win. */
export function assetRow(overrides: Partial<MediaAssetRow> = {}): MediaAssetRow {
  rowSequence += 1;
  const sha256 =
    overrides.sha256 ?? createHash('sha256').update(`fixture-row-${rowSequence}`).digest('hex');
  return {
    id: `asset-${rowSequence}`,
    kind: 'image',
    mime: 'image/png',
    bytes: 100,
    sha256,
    storage_path: storagePathFor(sha256, 'png'),
    width: null,
    height: null,
    duration_ms: null,
    title: null,
    origin: 'generated',
    capability_id: 'ai_image',
    provider_id: null,
    job_id: null,
    user_id: 'user-1',
    owner_api_key_id: null,
    attribution_json: null,
    expires_at: null,
    deleted_at: null,
    created_at: NOW + rowSequence,
    ...overrides,
  };
}

/** Insert a row straight into the table (no file is written). */
export function seedAsset(overrides: Partial<MediaAssetRow> = {}): MediaAssetRow {
  const row = assetRow(overrides);
  insertAsset(row);
  return row;
}

/** A fresh temporary asset root, removed by the returned `dispose`. */
export function makeAssetsRoot(): { root: string; dispose: () => void } {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'media-assets-'));
  return { root, dispose: () => fs.rmSync(root, { recursive: true, force: true }) };
}

/** Every file below `root` (relative, forward slashes). */
export function listFiles(root: string): string[] {
  if (!fs.existsSync(root)) return [];
  const found: string[] = [];
  const walk = (directory: string): void => {
    for (const entry of fs.readdirSync(directory, { withFileTypes: true })) {
      const full = path.join(directory, entry.name);
      if (entry.isDirectory()) walk(full);
      else found.push(path.relative(root, full).split(path.sep).join('/'));
    }
  };
  walk(root);
  return found.sort();
}

export function listPartFiles(root: string): string[] {
  return listFiles(root).filter((file) => file.endsWith('.part'));
}

/** An egress plan that always leaves directly: what `mode: 'direct'` resolves to. */
export const DIRECT_PLAN: EgressPlan = {
  mode: 'direct',
  attemptAt: () => ({ kind: 'direct' }),
  allowDirectFallback: false,
  summary: { nodes: 0, excluded: {} },
};

/** Resolves every host to a public address, so the guard's DNS check passes offline. */
export const PUBLIC_LOOKUP = (async () => [
  { address: '93.184.216.34', family: 4 },
]) as unknown as DnsLookup;

export interface ChunkedBodyOptions {
  status?: number;
  headers?: Record<string, string>;
  /** Called every time the consumer pulls one more chunk. */
  onPull?: (index: number) => void;
  /** Fail the stream with this error after the last chunk instead of closing it. */
  failWith?: Error;
}

/** A response whose body arrives in `chunks`, pulled one at a time. */
export function chunkedBody(chunks: Uint8Array[], options: ChunkedBodyOptions = {}): Response {
  let index = 0;
  const body = new ReadableStream<Uint8Array>(
    {
      pull(controller) {
        options.onPull?.(index);
        const chunk = chunks[index];
        index += 1;
        if (chunk) controller.enqueue(chunk);
        else if (options.failWith) controller.error(options.failWith);
        else controller.close();
      },
    },
    { highWaterMark: 0 },
  );
  return new Response(body, { status: options.status ?? 200, headers: options.headers });
}

/** Split `bytes` into chunks of at most `size`. */
export function splitBytes(bytes: Uint8Array, size: number): Uint8Array[] {
  const chunks: Uint8Array[] = [];
  for (let offset = 0; offset < bytes.length; offset += size) {
    chunks.push(bytes.subarray(offset, offset + size));
  }
  return chunks;
}

/** A `fetch` stand-in that answers every call with `respond()`. */
export function stubFetch(respond: () => Response): typeof fetch {
  return (async () => respond()) as unknown as typeof fetch;
}

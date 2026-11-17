/**
 * Content sniffing and best-effort metadata for stored artifacts (spec §5.8).
 *
 * The type of a stored file is decided by its magic bytes and nothing else: an upstream's
 * `Content-Type` is only a claim that has to agree, and its file extension is ignored
 * altogether. Anything outside the whitelist (SVG, HTML, an error page served with a 200)
 * is refused before it reaches the disk.
 */

import { AssetMimeError } from '../errors';
import type { AssetKind } from '../types';
import { findMimeEntry } from './paths';

/** A recognised, whitelisted content type. */
export interface SniffedMedia {
  mime: string;
  kind: AssetKind;
}

/** What the file's own headers say about its size; `null` where unreadable. */
export interface MediaMetadata {
  width: number | null;
  height: number | null;
  durationMs: number | null;
}

/** Bytes of the file's start that sniffing needs: the WebM doctype is the deepest probe. */
export const SNIFF_MIN_BYTES = 256;

const MIME_PNG = 'image/png';
const MIME_JPEG = 'image/jpeg';
const MIME_WEBP = 'image/webp';
const MIME_GIF = 'image/gif';
const MIME_MP4 = 'video/mp4';
const MIME_WEBM = 'video/webm';
const MIME_MP3 = 'audio/mpeg';
const MIME_WAV = 'audio/wav';
const MIME_OGG = 'audio/ogg';

/** `ftyp` brands that are stills or QuickTime: not playable as `video/mp4`. */
const NON_MP4_BRANDS: ReadonlySet<string> = new Set([
  'avif',
  'avis',
  'heic',
  'heix',
  'heim',
  'heis',
  'hevc',
  'hevx',
  'mif1',
  'msf1',
  'qt  ',
]);

/** Declared types that say nothing: object stores serve every blob as one of these. */
const GENERIC_DECLARED_TYPES: ReadonlySet<string> = new Set([
  'application/octet-stream',
  'binary/octet-stream',
  'application/x-binary',
  'application/download',
  'application/force-download',
  'application/unknown',
]);

/** Common spellings of a whitelisted type, so a legitimate upstream is not refused. */
const DECLARED_TYPE_ALIASES: Readonly<Record<string, string>> = {
  'image/jpg': MIME_JPEG,
  'image/pjpeg': MIME_JPEG,
  'image/x-png': MIME_PNG,
  'audio/mp3': MIME_MP3,
  'audio/mpeg3': MIME_MP3,
  'audio/x-mp3': MIME_MP3,
  'audio/x-mpeg': MIME_MP3,
  'audio/x-wav': MIME_WAV,
  'audio/wave': MIME_WAV,
  'audio/vnd.wave': MIME_WAV,
  'application/ogg': MIME_OGG,
  'audio/x-ogg': MIME_OGG,
  'video/ogg': MIME_OGG,
  'audio/mp4': MIME_MP4,
  'audio/x-m4a': MIME_MP4,
  'audio/webm': MIME_WEBM,
};

function toBytes(text: string): number[] {
  return Array.from(text, (character) => character.charCodeAt(0));
}

const SIGNATURE_PNG = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];
const SIGNATURE_JPEG = [0xff, 0xd8, 0xff];
const SIGNATURE_EBML = [0x1a, 0x45, 0xdf, 0xa3];
const SIGNATURE_GIF_87 = toBytes('GIF87a');
const SIGNATURE_GIF_89 = toBytes('GIF89a');
const SIGNATURE_RIFF = toBytes('RIFF');
const SIGNATURE_WEBP = toBytes('WEBP');
const SIGNATURE_WAVE = toBytes('WAVE');
const SIGNATURE_FTYP = toBytes('ftyp');
const SIGNATURE_OGG = toBytes('OggS');
const SIGNATURE_ID3 = toBytes('ID3');
const WEBM_DOCTYPE = toBytes('webm');
const EBML_DOCTYPE_WINDOW = 64;

function matchesAt(bytes: Uint8Array, offset: number, signature: readonly number[]): boolean {
  if (bytes.length < offset + signature.length) return false;
  return signature.every((expected, index) => bytes[offset + index] === expected);
}

function containsWithin(bytes: Uint8Array, window: number, needle: readonly number[]): boolean {
  const limit = Math.min(bytes.length, window) - needle.length;
  for (let offset = 0; offset <= limit; offset += 1) {
    if (matchesAt(bytes, offset, needle)) return true;
  }
  return false;
}

function detectPng(head: Uint8Array): string | null {
  return matchesAt(head, 0, SIGNATURE_PNG) ? MIME_PNG : null;
}

function detectJpeg(head: Uint8Array): string | null {
  return matchesAt(head, 0, SIGNATURE_JPEG) ? MIME_JPEG : null;
}

function detectGif(head: Uint8Array): string | null {
  const isGif = matchesAt(head, 0, SIGNATURE_GIF_87) || matchesAt(head, 0, SIGNATURE_GIF_89);
  return isGif ? MIME_GIF : null;
}

/** WebP and WAV share the RIFF envelope; the form type at byte 8 tells them apart. */
function detectRiff(head: Uint8Array): string | null {
  if (!matchesAt(head, 0, SIGNATURE_RIFF)) return null;
  if (matchesAt(head, 8, SIGNATURE_WEBP)) return MIME_WEBP;
  if (matchesAt(head, 8, SIGNATURE_WAVE)) return MIME_WAV;
  return null;
}

function detectMp4(head: Uint8Array): string | null {
  if (!matchesAt(head, 4, SIGNATURE_FTYP) || head.length < 12) return null;
  const brand = String.fromCharCode(...head.subarray(8, 12));
  return NON_MP4_BRANDS.has(brand) ? null : MIME_MP4;
}

/** Matroska shares the EBML envelope with WebM; only the doctype separates them. */
function detectWebm(head: Uint8Array): string | null {
  if (!matchesAt(head, 0, SIGNATURE_EBML)) return null;
  return containsWithin(head, EBML_DOCTYPE_WINDOW, WEBM_DOCTYPE) ? MIME_WEBM : null;
}

function detectOgg(head: Uint8Array): string | null {
  return matchesAt(head, 0, SIGNATURE_OGG) ? MIME_OGG : null;
}

/** A valid MPEG audio frame header: sync bits plus no reserved version/layer/rate field. */
function isMpegFrameHeader(head: Uint8Array): boolean {
  if (head.length < 3) return false;
  const first = head[0] ?? 0;
  const second = head[1] ?? 0;
  const third = head[2] ?? 0;
  const hasSync = first === 0xff && (second & 0xe0) === 0xe0;
  const hasReservedVersion = ((second >> 3) & 3) === 1;
  const hasReservedLayer = ((second >> 1) & 3) === 0;
  const hasBadBitrate = third >> 4 === 0x0f;
  const hasBadSampleRate = ((third >> 2) & 3) === 3;
  return hasSync && !hasReservedVersion && !hasReservedLayer && !hasBadBitrate && !hasBadSampleRate;
}

function detectMp3(head: Uint8Array): string | null {
  if (matchesAt(head, 0, SIGNATURE_ID3)) return MIME_MP3;
  return isMpegFrameHeader(head) ? MIME_MP3 : null;
}

const DETECTORS: readonly ((head: Uint8Array) => string | null)[] = [
  detectPng,
  detectJpeg,
  detectGif,
  detectRiff,
  detectMp4,
  detectWebm,
  detectOgg,
  detectMp3,
];

/** The whitelisted type the leading bytes announce, or `null` for anything else. */
export function sniffMedia(head: Uint8Array): SniffedMedia | null {
  for (const detect of DETECTORS) {
    const mime = detect(head);
    const entry = mime ? findMimeEntry(mime) : null;
    if (entry) return { mime: entry.mime, kind: entry.kind };
  }
  return null;
}

/** A `Content-Type` reduced to a comparable type, or `null` when it carries no claim. */
function canonicalDeclaredType(declared: string | null): string | null {
  if (!declared) return null;
  const bare = (declared.split(';')[0] ?? '').trim().toLowerCase();
  if (bare.length === 0 || GENERIC_DECLARED_TYPES.has(bare)) return null;
  return DECLARED_TYPE_ALIASES[bare] ?? bare;
}

/**
 * Decide the stored type of a file from its first bytes and the type its source declared.
 *
 * The sniffed type always wins; a declared type that names a *different* concrete type is
 * a contradiction and refuses the file, while a missing or generic one is simply ignored.
 *
 * @param declared the upstream `Content-Type`, if any.
 * @param head the first bytes of the file (at least {@link SNIFF_MIN_BYTES} when it has them).
 * @throws AssetMimeError when the bytes are not a whitelisted type or contradict `declared`.
 */
export function resolveMime(declared: string | null, head: Uint8Array): SniffedMedia {
  const sniffed = sniffMedia(head);
  const claimed = canonicalDeclaredType(declared);
  if (!sniffed) {
    const suffix = claimed ? ` (declared as ${claimed.slice(0, 60)})` : '';
    throw new AssetMimeError(`the file is not an accepted image, video or audio format${suffix}`);
  }
  if (claimed !== null && claimed !== sniffed.mime) {
    throw new AssetMimeError(
      `declared content type ${claimed.slice(0, 60)} contradicts the file contents ` +
        `(${sniffed.mime})`,
    );
  }
  return sniffed;
}

/* ------------------------------------------------------------------ *
 * Metadata
 * ------------------------------------------------------------------ */

type PartialMetadata = Partial<MediaMetadata>;

interface MetadataSource {
  view: DataView;
  /** Size of the whole file, when known: bounds a WAV whose header lies about its length. */
  totalBytes?: number;
}

function readAscii(view: DataView, offset: number, length: number): string {
  let text = '';
  for (let index = 0; index < length; index += 1) {
    text += String.fromCharCode(view.getUint8(offset + index));
  }
  return text;
}

function readPngSize({ view }: MetadataSource): PartialMetadata {
  if (readAscii(view, 12, 4) !== 'IHDR') return {};
  return { width: view.getUint32(16), height: view.getUint32(20) };
}

function readGifSize({ view }: MetadataSource): PartialMetadata {
  return { width: view.getUint16(6, true), height: view.getUint16(8, true) };
}

/** Markers that carry no length field. */
function isStandaloneJpegMarker(marker: number): boolean {
  return marker === 0x01 || (marker >= 0xd0 && marker <= 0xd9);
}

/** Start-of-frame markers; 0xC4 (DHT), 0xC8 (JPG) and 0xCC (DAC) share the range but are not. */
function isJpegFrameMarker(marker: number): boolean {
  return marker >= 0xc0 && marker <= 0xcf && ![0xc4, 0xc8, 0xcc].includes(marker);
}

function readJpegSize({ view }: MetadataSource): PartialMetadata {
  const startOfScan = 0xda;
  let offset = 2;
  while (offset + 4 <= view.byteLength) {
    if (view.getUint8(offset) !== 0xff) return {};
    const marker = view.getUint8(offset + 1);
    if (marker === 0xff) {
      offset += 1;
    } else if (isStandaloneJpegMarker(marker)) {
      offset += 2;
    } else if (isJpegFrameMarker(marker)) {
      return { height: view.getUint16(offset + 5), width: view.getUint16(offset + 7) };
    } else if (marker === startOfScan) {
      return {};
    } else {
      offset += 2 + view.getUint16(offset + 2);
    }
  }
  return {};
}

function readUint24LittleEndian(view: DataView, offset: number): number {
  const low = view.getUint8(offset);
  const middle = view.getUint8(offset + 1);
  const high = view.getUint8(offset + 2);
  return low | (middle << 8) | (high << 16);
}

function readWebpSize({ view }: MetadataSource): PartialMetadata {
  const chunk = readAscii(view, 12, 4);
  if (chunk === 'VP8X') {
    return {
      width: 1 + readUint24LittleEndian(view, 24),
      height: 1 + readUint24LittleEndian(view, 27),
    };
  }
  if (chunk === 'VP8L') {
    const packed = view.getUint32(21, true);
    return { width: 1 + (packed & 0x3fff), height: 1 + ((packed >>> 14) & 0x3fff) };
  }
  if (chunk === 'VP8 ' && view.getUint8(23) === 0x9d) {
    return { width: view.getUint16(26, true) & 0x3fff, height: view.getUint16(28, true) & 0x3fff };
  }
  return {};
}

interface Mp4Box {
  type: string;
  payloadStart: number;
  /** End as declared by the box; may lie past the bytes we hold. */
  end: number;
}

function parseMp4BoxHeader(view: DataView, offset: number, limit: number): Mp4Box | null {
  if (offset + 8 > limit) return null;
  const declaredSize = view.getUint32(offset);
  const type = readAscii(view, offset + 4, 4);
  if (declaredSize === 1) {
    const largeSize = Number(view.getBigUint64(offset + 8));
    return largeSize < 16 ? null : { type, payloadStart: offset + 16, end: offset + largeSize };
  }
  const size = declaredSize === 0 ? limit - offset : declaredSize;
  return size < 8 ? null : { type, payloadStart: offset + 8, end: offset + size };
}

function listMp4Boxes(view: DataView, start: number, end: number): Mp4Box[] {
  const boxes: Mp4Box[] = [];
  let offset = start;
  for (;;) {
    const box = parseMp4BoxHeader(view, offset, end);
    if (!box) return boxes;
    boxes.push(box);
    offset = box.end;
  }
}

function readMovieHeaderDuration(view: DataView, box: Mp4Box): number | null {
  const isLongForm = view.getUint8(box.payloadStart) === 1;
  const timescale = view.getUint32(box.payloadStart + (isLongForm ? 20 : 12));
  const duration = isLongForm
    ? Number(view.getBigUint64(box.payloadStart + 24))
    : view.getUint32(box.payloadStart + 16);
  if (timescale === 0 || duration === 0xffffffff) return null;
  return Math.round((duration * 1000) / timescale);
}

/** Width and height of a `tkhd` box, in whole pixels (stored as 16.16 fixed point). */
function readTrackHeaderSize(view: DataView, box: Mp4Box): PartialMetadata {
  const isLongForm = view.getUint8(box.payloadStart) === 1;
  const sizeOffset = box.payloadStart + (isLongForm ? 88 : 76);
  const width = view.getUint32(sizeOffset) >>> 16;
  const height = view.getUint32(sizeOffset + 4) >>> 16;
  return { width, height };
}

function readVideoTrackSize(view: DataView, moov: Mp4Box, limit: number): PartialMetadata {
  for (const track of listMp4Boxes(view, moov.payloadStart, limit)) {
    if (track.type !== 'trak') continue;
    const children = listMp4Boxes(view, track.payloadStart, Math.min(track.end, limit));
    const header = children.find((child) => child.type === 'tkhd');
    const size = header ? readTrackHeaderSize(view, header) : {};
    if (size.width && size.height) return size;
  }
  return {};
}

/** Only works when `moov` sits near the front (`faststart`); otherwise it stays `null`. */
function readMp4Metadata({ view }: MetadataSource): PartialMetadata {
  const moov = listMp4Boxes(view, 0, view.byteLength).find((box) => box.type === 'moov');
  if (!moov) return {};
  const limit = Math.min(moov.end, view.byteLength);
  const movieHeader = listMp4Boxes(view, moov.payloadStart, limit).find(
    (box) => box.type === 'mvhd',
  );
  const durationMs = movieHeader ? readMovieHeaderDuration(view, movieHeader) : null;
  return { ...readVideoTrackSize(view, moov, limit), durationMs };
}

/** A streamed WAV writes 0 or 0xFFFFFFFF as the data size; then the file size is the truth. */
function resolveWavDataSize(
  declared: number,
  dataStart: number,
  totalBytes?: number,
): number | null {
  const isPlausible = declared > 0 && declared !== 0xffffffff;
  const fitsInFile = totalBytes === undefined || dataStart + declared <= totalBytes;
  if (isPlausible && fitsInFile) return declared;
  return totalBytes === undefined ? null : Math.max(0, totalBytes - dataStart);
}

function readWavDuration({ view, totalBytes }: MetadataSource): PartialMetadata {
  let offset = 12;
  let byteRate = 0;
  while (offset + 8 <= view.byteLength) {
    const id = readAscii(view, offset, 4);
    const size = view.getUint32(offset + 4, true);
    if (id === 'fmt ') {
      byteRate = view.getUint32(offset + 16, true);
    } else if (id === 'data') {
      const dataSize = resolveWavDataSize(size, offset + 8, totalBytes);
      if (byteRate === 0 || dataSize === null) return {};
      return { durationMs: Math.round((dataSize * 1000) / byteRate) };
    }
    offset += 8 + size + (size % 2);
  }
  return {};
}

const METADATA_READERS: Readonly<Record<string, (source: MetadataSource) => PartialMetadata>> = {
  [MIME_PNG]: readPngSize,
  [MIME_JPEG]: readJpegSize,
  [MIME_GIF]: readGifSize,
  [MIME_WEBP]: readWebpSize,
  [MIME_MP4]: readMp4Metadata,
  [MIME_WAV]: readWavDuration,
};

function emptyMetadata(): MediaMetadata {
  return { width: null, height: null, durationMs: null };
}

function positiveIntegerOrNull(value: number | null | undefined): number | null {
  if (typeof value !== 'number' || !Number.isSafeInteger(value) || value <= 0) return null;
  return value;
}

/**
 * Width, height and duration the file's own headers report.
 *
 * Best effort by design: a header that is cut off, in an unexpected shape or simply not
 * there yields `null` for that field, never an error. MP3, WebM and Ogg have no cheap
 * duration, so they report `null` too.
 *
 * @param head the first bytes of the file.
 * @param mime a whitelisted MIME type, normally from {@link resolveMime}.
 * @param totalBytes size of the whole file, when known.
 */
export function readMediaMetadata(
  head: Uint8Array,
  mime: string,
  totalBytes?: number,
): MediaMetadata {
  const read = METADATA_READERS[mime];
  if (!read) return emptyMetadata();
  const view = new DataView(head.buffer, head.byteOffset, head.byteLength);
  try {
    const found = read({ view, totalBytes });
    return {
      width: positiveIntegerOrNull(found.width),
      height: positiveIntegerOrNull(found.height),
      durationMs: positiveIntegerOrNull(found.durationMs),
    };
  } catch (error) {
    // A header cut off by the end of `head` surfaces as a RangeError from DataView: that is
    // the "unreadable" case and means NULL, not a failure of the store.
    if (error instanceof RangeError) return emptyMetadata();
    throw error;
  }
}

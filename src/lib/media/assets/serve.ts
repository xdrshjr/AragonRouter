/**
 * Reading assets back: the HTTP response for `GET /api/v1/media/assets/{id}` and the
 * in-process reader used to inline an asset as a reference image (spec §5.8, RV-21, RV-15).
 *
 * The caller has already authorised the read (`canReadAsset`); this module only turns a row
 * into bytes. A row whose file is gone, which is what a standby host looks like right after
 * a promotion, answers 404 and a warning and never throws.
 */

import fsp from 'node:fs/promises';
import path from 'node:path';
import { MediaAssetNotFoundError, MediaValidationError } from '../errors';
import type { MediaAssetRow } from '../types';
import { isMissingFileError } from './files';
import { absolutePathFor } from './paths';

const CACHE_CONTROL = 'private, max-age=3600';
const SINGLE_RANGE_PATTERN = /^bytes=(\d*)-(\d*)$/i;
const WEAK_PREFIX_PATTERN = /^W\//;

/** What a `Range` header asks for, resolved against the file size. */
export type RangeDecision =
  | { kind: 'full' }
  | { kind: 'partial'; start: number; end: number }
  | { kind: 'unsatisfiable' };

const FULL_RANGE: RangeDecision = { kind: 'full' };
const UNSATISFIABLE_RANGE: RangeDecision = { kind: 'unsatisfiable' };

function resolveBoundedRange(start: number, end: number | null, size: number): RangeDecision {
  if (end !== null && end < start) return FULL_RANGE;
  if (start >= size) return UNSATISFIABLE_RANGE;
  return { kind: 'partial', start, end: Math.min(end ?? size - 1, size - 1) };
}

function resolveSuffixRange(length: number, size: number): RangeDecision {
  if (length === 0 || size === 0) return UNSATISFIABLE_RANGE;
  return { kind: 'partial', start: Math.max(0, size - length), end: size - 1 };
}

/**
 * Resolve a `Range` header against a file of `size` bytes (RV-21).
 *
 * Only a single `bytes=a-b`, `a-` or `-n` range is honoured. A multi-range request, another
 * unit or a malformed header is ignored (a full answer is always allowed by RFC 9110); a
 * well-formed range that starts past the end is unsatisfiable.
 */
export function parseByteRange(header: string | null, size: number): RangeDecision {
  const match = header === null ? null : SINGLE_RANGE_PATTERN.exec(header.trim());
  if (!match) return FULL_RANGE;
  const first = match[1] ?? '';
  const last = match[2] ?? '';
  if (first === '' && last === '') return FULL_RANGE;
  if (first === '') return resolveSuffixRange(Number(last), size);
  return resolveBoundedRange(Number(first), last === '' ? null : Number(last), size);
}

function matchesEntityTag(header: string | null, entityTag: string): boolean {
  if (header === null) return false;
  return header
    .split(',')
    .map((candidate) => candidate.trim().replace(WEAK_PREFIX_PATTERN, ''))
    .some((candidate) => candidate === '*' || candidate === entityTag);
}

function notFoundResponse(): Response {
  return new Response(JSON.stringify({ error: { message: 'not found', code: 'not_found' } }), {
    status: 404,
    headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' },
  });
}

/** Open the row's file, or `null` (with a warning) when it is not on this host's disk. */
async function openAssetFile(row: MediaAssetRow): Promise<fsp.FileHandle | null> {
  try {
    return await fsp.open(absolutePathFor(row.storage_path), 'r');
  } catch (error) {
    if (!isMissingFileError(error)) throw error;
    console.warn(`[media] asset ${row.id} has a row but its file is missing: ${row.storage_path}`);
    return null;
  }
}

interface ResponsePlan {
  status: number;
  headers: Headers;
  /** Byte range to stream; `null` for a response without a body. */
  range: { start: number; end: number } | null;
}

function buildBaseHeaders(row: MediaAssetRow, entityTag: string): Headers {
  const extension = path.posix.extname(row.storage_path);
  return new Headers({
    'content-type': row.mime,
    'accept-ranges': 'bytes',
    etag: entityTag,
    'cache-control': CACHE_CONTROL,
    'content-disposition': `inline; filename="${row.id}${extension}"`,
    'x-content-type-options': 'nosniff',
  });
}

/** `If-Range` only lets a range through while it still names the stored version. */
function resolveRequestedRange(request: Request, entityTag: string, size: number): RangeDecision {
  const ifRange = request.headers.get('if-range');
  if (ifRange !== null && ifRange.trim() !== entityTag) return FULL_RANGE;
  return parseByteRange(request.headers.get('range'), size);
}

function planResponse(request: Request, row: MediaAssetRow, size: number): ResponsePlan {
  const entityTag = `"${row.sha256}"`;
  const headers = buildBaseHeaders(row, entityTag);
  if (matchesEntityTag(request.headers.get('if-none-match'), entityTag)) {
    return { status: 304, headers, range: null };
  }
  const decision = resolveRequestedRange(request, entityTag, size);
  if (decision.kind === 'unsatisfiable') {
    headers.set('content-range', `bytes */${size}`);
    return { status: 416, headers, range: null };
  }
  const start = decision.kind === 'partial' ? decision.start : 0;
  const end = decision.kind === 'partial' ? decision.end : size - 1;
  headers.set('content-length', String(Math.max(0, end - start + 1)));
  if (decision.kind === 'partial') headers.set('content-range', `bytes ${start}-${end}/${size}`);
  const hasBody = size > 0;
  return {
    status: decision.kind === 'partial' ? 206 : 200,
    headers,
    range: hasBody ? { start, end } : null,
  };
}

/**
 * A web stream over a byte range of an open file. Cancelling it (the client went away)
 * destroys the file stream, which closes the handle: a dropped viewer leaks nothing.
 */
function streamFileRange(
  handle: fsp.FileHandle,
  range: { start: number; end: number },
): ReadableStream<Uint8Array> {
  const source = handle.createReadStream({ start: range.start, end: range.end });
  return new ReadableStream<Uint8Array>({
    start(controller) {
      source.on('data', (chunk: string | Buffer) => {
        controller.enqueue(typeof chunk === 'string' ? Buffer.from(chunk) : chunk);
        if ((controller.desiredSize ?? 0) <= 0) source.pause();
      });
      source.on('end', () => controller.close());
      source.on('error', (error) => controller.error(error));
    },
    pull() {
      source.resume();
    },
    cancel() {
      source.destroy();
    },
  });
}

/**
 * Answer a read of `row`: 200, 206 for one byte range, 304 for a matching `ETag`, 416 for a
 * range past the end, or 404 when the file is not on disk. The body is streamed.
 *
 * @throws any filesystem error other than a missing file (permissions, a bad storage path).
 */
export async function serveAsset(request: Request, row: MediaAssetRow): Promise<Response> {
  const handle = await openAssetFile(row);
  if (!handle) return notFoundResponse();
  let isStreaming = false;
  try {
    const { size } = await handle.stat();
    const plan = planResponse(request, row, size);
    if (plan.range === null || request.method === 'HEAD') {
      return new Response(null, { status: plan.status, headers: plan.headers });
    }
    isStreaming = true;
    return new Response(streamFileRange(handle, plan.range), {
      status: plan.status,
      headers: plan.headers,
    });
  } finally {
    if (!isStreaming) await handle.close();
  }
}

/**
 * Read a whole asset into memory (to inline it as a reference image).
 *
 * @throws MediaAssetNotFoundError when the file is not on this host's disk.
 * @throws MediaValidationError when the asset is larger than `maxBytes`.
 */
export async function readAssetBytes(row: MediaAssetRow, maxBytes: number): Promise<Uint8Array> {
  const handle = await openAssetFile(row);
  if (!handle) throw new MediaAssetNotFoundError();
  try {
    const { size } = await handle.stat();
    if (size > maxBytes) {
      throw new MediaValidationError(
        `the asset is ${size} bytes, larger than the ${maxBytes} byte limit for a reference`,
      );
    }
    const contents = await handle.readFile();
    return new Uint8Array(contents.buffer, contents.byteOffset, contents.byteLength);
  } finally {
    await handle.close();
  }
}

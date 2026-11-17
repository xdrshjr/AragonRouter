/**
 * Getting an artifact's bytes into a temporary `.part` file (spec §5.8 "落盘流式").
 *
 * Staging is everything that happens *before* the content hash is known: stream to a random
 * name while hashing, enforce the size limits on the bytes actually written, sniff the type
 * from the first chunk and give up early on anything that is not media. A staged file that
 * is not committed is always deleted here; the caller never has to clean up after a throw.
 */

import { createHash } from 'node:crypto';
import fsp from 'node:fs/promises';
import path from 'node:path';
import { AssetDownloadError, AssetMimeError, AssetTooLargeError } from '../errors';
import type { AssetKind } from '../types';
import { removeFile } from './files';
import { newPartFilePath } from './paths';
import { assertFitsQuota, type QuotaWindow } from './storage-quota';
import {
  readMediaMetadata,
  resolveMime,
  SNIFF_MIN_BYTES,
  type MediaMetadata,
  type SniffedMedia,
} from './sniff';

/** How much of the file's start is kept for sniffing and for the metadata readers. */
export const HEAD_BYTES = 128 * 1024;

/** The two limits a single artifact has to respect. */
export interface WriteBudget {
  fileCapBytes: number;
  /** `null` when the owner has no cap. */
  quota: QuotaWindow | null;
}

/** A complete file waiting under a temporary name for its content address. */
export interface StagedFile {
  partPath: string;
  sha256: string;
  bytes: number;
  media: SniffedMedia;
  metadata: MediaMetadata;
}

/** What both staging entry points need to know about the artifact being accepted. */
export interface StageRules {
  budget: WriteBudget;
  declaredMime: string | null;
  expectedKind?: AssetKind;
}

export interface StageResponseOptions extends StageRules {
  /** Host shown in error messages; never the full URL, which may carry a signed token. */
  host: string;
  signal?: AbortSignal;
  /** Deadline for reading the whole body once the response has started. */
  timeoutMs: number;
}

interface BodySignals {
  caller: AbortSignal | undefined;
  combined: AbortSignal;
  timeoutMs: number;
}

interface BodySummary {
  sha256: string;
  bytes: number;
  media: SniffedMedia;
  metadata: MediaMetadata;
}

/**
 * Refuse a size that breaks either limit.
 *
 * @throws AssetTooLargeError over the per-file cap.
 * @throws StorageQuotaExceededError over the account's cumulative cap.
 */
export function assertWithinBudget(budget: WriteBudget, totalBytes: number): void {
  if (totalBytes > budget.fileCapBytes) throw new AssetTooLargeError(budget.fileCapBytes);
  assertFitsQuota(budget.quota, totalBytes);
}

/**
 * Sniff `head` and require the kind the caller expects.
 *
 * @throws AssetMimeError for an unknown, contradicted or unexpected type.
 */
export function classifyMedia(
  declaredMime: string | null,
  head: Uint8Array,
  expectedKind?: AssetKind,
): SniffedMedia {
  const media = resolveMime(declaredMime, head);
  if (expectedKind && media.kind !== expectedKind) {
    throw new AssetMimeError(`expected ${expectedKind} content but the file is ${media.kind}`);
  }
  return media;
}

async function createPartDirectory(partPath: string): Promise<void> {
  await fsp.mkdir(path.dirname(partPath), { recursive: true });
}

/**
 * Stage bytes that are already in memory (an image or speech an adapter returned).
 *
 * @throws AssetTooLargeError, StorageQuotaExceededError, AssetMimeError as for a download.
 */
export async function stageBytes(bytes: Uint8Array, rules: StageRules): Promise<StagedFile> {
  assertWithinBudget(rules.budget, bytes.byteLength);
  const head = bytes.subarray(0, HEAD_BYTES);
  const media = classifyMedia(rules.declaredMime, head, rules.expectedKind);
  const partPath = newPartFilePath();
  await createPartDirectory(partPath);
  try {
    await fsp.writeFile(partPath, bytes, { flag: 'wx' });
  } catch (error) {
    await removeFile(partPath);
    throw error;
  }
  return {
    partPath,
    sha256: createHash('sha256').update(bytes).digest('hex'),
    bytes: bytes.byteLength,
    media,
    metadata: readMediaMetadata(head, media.mime, bytes.byteLength),
  };
}

function parseContentLength(header: string | null): number | null {
  if (header === null) return null;
  const parsed = Number(header);
  return Number.isFinite(parsed) && parsed >= 0 ? parsed : null;
}

/** Free the connection of a response that will not be read. */
async function discardBody(response: Response): Promise<void> {
  // The download is already being refused; failing to cancel the stream changes nothing.
  await response.body?.cancel().catch(() => undefined);
}

/** Cheap rejections that need no byte of the body: the status and the announced size. */
async function rejectBeforeReading(
  response: Response,
  options: StageResponseOptions,
): Promise<void> {
  if (!response.ok) {
    await discardBody(response);
    throw new AssetDownloadError(
      `the download from ${options.host} answered HTTP ${response.status}`,
    );
  }
  const announced = parseContentLength(response.headers.get('content-length'));
  if (announced === null) return;
  try {
    assertWithinBudget(options.budget, announced);
  } catch (error) {
    await discardBody(response);
    throw error;
  }
}

/** Fold the caller's signal and the body deadline into one signal. */
function buildBodySignals(options: StageResponseOptions): BodySignals {
  const deadline = AbortSignal.timeout(options.timeoutMs);
  const combined = options.signal ? AbortSignal.any([options.signal, deadline]) : deadline;
  return { caller: options.signal, combined, timeoutMs: options.timeoutMs };
}

/** The error for an aborted read: the caller's own reason, else a deadline error. */
function describeAbort(signals: BodySignals): unknown {
  if (signals.caller?.aborted) return signals.caller.reason;
  return new AssetDownloadError(`the download exceeded its ${signals.timeoutMs} ms deadline`);
}

async function readNextChunk(
  reader: ReadableStreamDefaultReader<Uint8Array>,
  signals: BodySignals,
  host: string,
): Promise<ReadableStreamReadResult<Uint8Array>> {
  let result: ReadableStreamReadResult<Uint8Array>;
  try {
    result = await reader.read();
  } catch (error) {
    if (signals.combined.aborted) throw describeAbort(signals);
    const reason = error instanceof Error ? error.message : String(error);
    throw new AssetDownloadError(`the download from ${host} was interrupted: ${reason}`);
  }
  if (signals.combined.aborted) throw describeAbort(signals);
  return result;
}

function appendToHead(head: Uint8Array, length: number, chunk: Uint8Array): number {
  const room = head.length - length;
  if (room <= 0) return length;
  const slice = room >= chunk.length ? chunk : chunk.subarray(0, room);
  head.set(slice, length);
  return length + slice.length;
}

/**
 * Copy the body to `handle`, hashing as it goes.
 *
 * The cap is judged on the bytes *received so far*, never on a header: a body that lies
 * about its length is cut off the moment it passes the limit, and one that is not media is
 * cut off after its first chunk instead of after 200 MiB of an HTML error page.
 */
async function pumpBody(
  reader: ReadableStreamDefaultReader<Uint8Array>,
  handle: fsp.FileHandle,
  options: StageResponseOptions & { signals: BodySignals },
): Promise<BodySummary> {
  const hash = createHash('sha256');
  const head = new Uint8Array(HEAD_BYTES);
  let headLength = 0;
  let written = 0;
  let media: SniffedMedia | null = null;
  for (;;) {
    const { done, value } = await readNextChunk(reader, options.signals, options.host);
    if (done) break;
    written += value.byteLength;
    assertWithinBudget(options.budget, written);
    headLength = appendToHead(head, headLength, value);
    if (media === null && headLength >= SNIFF_MIN_BYTES) {
      const start = head.subarray(0, headLength);
      media = classifyMedia(options.declaredMime, start, options.expectedKind);
    }
    hash.update(value);
    await handle.writeFile(value);
  }
  const start = head.subarray(0, headLength);
  media ??= classifyMedia(options.declaredMime, start, options.expectedKind);
  return {
    sha256: hash.digest('hex'),
    bytes: written,
    media,
    metadata: readMediaMetadata(start, media.mime, written),
  };
}

/** Close and delete a part file after a failure; the original error is what matters. */
async function abandonPart(handle: fsp.FileHandle | null, partPath: string): Promise<void> {
  // Closing can only fail on a handle that already broke, and the file is deleted next.
  await handle?.close().catch(() => undefined);
  await removeFile(partPath);
}

/**
 * Stage a fetched response body.
 *
 * @throws AssetDownloadError for a non-2xx status, a broken or too slow body.
 * @throws AssetTooLargeError / StorageQuotaExceededError as soon as a limit is passed.
 * @throws AssetMimeError when the first bytes are not an accepted media type.
 */
export async function stageResponse(
  response: Response,
  options: StageResponseOptions,
): Promise<StagedFile> {
  await rejectBeforeReading(response, options);
  if (!response.body) throw new AssetDownloadError(`the download from ${options.host} had no body`);
  const reader = response.body.getReader();
  const signals = buildBodySignals(options);
  const cancelOnAbort = (): void => {
    // The read loop notices the abort itself; a failing cancel adds nothing to report.
    void reader.cancel(signals.combined.reason).catch(() => undefined);
  };
  signals.combined.addEventListener('abort', cancelOnAbort, { once: true });
  const partPath = newPartFilePath();
  let handle: fsp.FileHandle | null = null;
  try {
    await createPartDirectory(partPath);
    handle = await fsp.open(partPath, 'wx');
    const summary = await pumpBody(reader, handle, { ...options, signals });
    await handle.close();
    handle = null;
    return { partPath, ...summary };
  } catch (error) {
    await reader.cancel().catch(() => undefined);
    await abandonPart(handle, partPath);
    throw error;
  } finally {
    signals.combined.removeEventListener('abort', cancelOnAbort);
  }
}

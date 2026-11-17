/**
 * Putting an artifact into the library (spec §5.8, §5.8.2, §5.8.4).
 *
 * Both entry points stage the bytes under a random name (`stage.ts`), then commit under the
 * lock of the content hash: place the file at its content address, and in ONE transaction
 * re-check the account's cap, insert the row and let the caller's `finalize` decide whether
 * the write stands. Any failure after the file was placed removes it again, unless another
 * row still references the same content.
 */

import { randomUUID } from 'node:crypto';
import fsp from 'node:fs/promises';
import path from 'node:path';
import { withTransaction } from '@/lib/db';
import { EgressError, type EgressPlan } from '@/lib/egress';
import {
  getMediaAssetMaxBytes,
  getMediaAssetRetentionDays,
  getMediaAudioRetentionDays,
} from '@/lib/env';
import { fetchWithGuard, type DnsLookup } from '../adapters/url-guard';
import { AssetDownloadError, MediaError, type UrlSource } from '../errors';
import type { AssetKind, AssetOrigin, Attribution, MediaAssetRow } from '../types';
import { isRegularFile, removeFile } from './files';
import { withShaLock } from './lock';
import { absolutePathFor, extensionForMime, storagePathFor } from './paths';
import { assertFitsQuota, readQuotaWindow, type AssetOwner } from './storage-quota';
import { countRowsForSha, insertAsset } from './repository';
import { stageBytes, stageResponse, type StagedFile, type WriteBudget } from './stage';

const DAY_MS = 24 * 60 * 60 * 1000;
/** Admin live-test artifacts are throw-away: a day, whatever the retention setting says. */
export const ADMIN_TEST_TTL_MS = DAY_MS;
/** Longest `title` kept; it is only a prompt excerpt for the "my assets" list. */
export const ASSET_TITLE_MAX_CHARS = 200;

/** What every store call is told about the artifact and who it belongs to. */
export interface StoreAssetInput {
  owner: AssetOwner;
  origin: AssetOrigin;
  capabilityId?: string;
  providerId?: string;
  jobId?: string;
  title?: string;
  attribution?: Attribution;
  /** Clock for `created_at` and `expires_at`; defaults to `Date.now()` at commit time. */
  now?: number;
  /** The `Content-Type` the source declared; it must agree with the sniffed type. */
  declaredMime?: string | null;
  /** Refuse any other kind (an `ai_image` result must be an image). */
  expectedKind?: AssetKind;
  /**
   * Runs inside the transaction that inserts the row. Returning `false` rolls the whole
   * write back: no row, and the file is removed unless another row uses it (RV-5: this is
   * how a late video completion loses against a cancel).
   */
  finalize?: (asset: MediaAssetRow) => boolean;
}

/** A download: the guarded fetch settings come with the URL. */
export interface StoreRemoteInput extends StoreAssetInput {
  url: string;
  plan: EgressPlan;
  /** Whether loopback / plain-http targets are allowed (stubs only; §5.8.1). */
  allowPrivate: boolean;
  /** Who supplied the URL, which decides who is blamed when it is rejected. */
  source: UrlSource;
  signal?: AbortSignal;
  timeoutMs: number;
  fetchImpl?: typeof fetch;
  /** DNS lookup override of the guard (tests). */
  lookup?: DnsLookup;
  callIndex?: number;
  /** Request field the URL came from, for error messages. */
  field?: string;
}

/** Thrown inside the write transaction to roll it back when `finalize` says no. */
class CompletionRefusedError extends Error {
  constructor() {
    super('the write was refused by its finalize hook');
    this.name = 'CompletionRefusedError';
  }
}

/** `expires_at` for a new asset: a day for admin tests, else the retention of its kind. */
export function computeExpiresAt(kind: AssetKind, origin: AssetOrigin, now: number): number | null {
  if (origin === 'admin_test') return now + ADMIN_TEST_TTL_MS;
  const days = kind === 'audio' ? getMediaAudioRetentionDays() : getMediaAssetRetentionDays();
  return days === 0 ? null : now + days * DAY_MS;
}

function clipTitle(title: string | undefined): string | null {
  const trimmed = title?.trim() ?? '';
  if (trimmed.length === 0) return null;
  return Array.from(trimmed).slice(0, ASSET_TITLE_MAX_CHARS).join('');
}

function buildAssetRow(
  staged: StagedFile,
  input: StoreAssetInput,
  storagePath: string,
  createdAt: number,
): MediaAssetRow {
  return {
    id: randomUUID(),
    kind: staged.media.kind,
    mime: staged.media.mime,
    bytes: staged.bytes,
    sha256: staged.sha256,
    storage_path: storagePath,
    width: staged.metadata.width,
    height: staged.metadata.height,
    duration_ms: staged.metadata.durationMs,
    title: clipTitle(input.title),
    origin: input.origin,
    capability_id: input.capabilityId ?? null,
    provider_id: input.providerId ?? null,
    job_id: input.jobId ?? null,
    user_id: input.owner.userId,
    owner_api_key_id: input.owner.apiKeyId,
    attribution_json: input.attribution ? JSON.stringify(input.attribution) : null,
    expires_at: computeExpiresAt(staged.media.kind, input.origin, createdAt),
    deleted_at: null,
    created_at: createdAt,
  };
}

/**
 * Move the staged file to its content address, or drop it when identical content is
 * already there (same hash means same bytes: no rewrite, the existing file stays).
 */
async function placeFile(partPath: string, storagePath: string): Promise<void> {
  const target = absolutePathFor(storagePath);
  try {
    if (await isRegularFile(target)) {
      await removeFile(partPath);
      return;
    }
    await fsp.mkdir(path.dirname(target), { recursive: true });
    await fsp.rename(partPath, target);
  } catch (error) {
    // After a successful rename the part is already gone and this is a no-op.
    await removeFile(partPath);
    throw error;
  }
}

/**
 * Remove the file at `storagePath` unless some row, live or in its grace period, uses it.
 * Runs on a failure path, so a cleanup problem is logged instead of replacing the error
 * the caller has to see; the leftover is a harmless content-addressed file.
 */
async function discardOrphanFile(sha256: string, storagePath: string): Promise<void> {
  try {
    if (countRowsForSha(sha256) > 0) return;
    await removeFile(absolutePathFor(storagePath));
  } catch (cleanupError) {
    console.warn(`[media] could not remove the orphan asset file ${storagePath}:`, cleanupError);
  }
}

/** The one transaction of a store: cap re-check, row insert, finalize. */
function writeAssetRow(row: MediaAssetRow, input: StoreAssetInput): void {
  withTransaction(() => {
    assertFitsQuota(readQuotaWindow(input.owner, row.created_at), row.bytes);
    insertAsset(row);
    if (input.finalize && !input.finalize(row)) throw new CompletionRefusedError();
  });
}

async function commitStagedFile(
  staged: StagedFile,
  input: StoreAssetInput,
): Promise<MediaAssetRow | null> {
  const storagePath = storagePathFor(staged.sha256, extensionForMime(staged.media.mime));
  return withShaLock(staged.sha256, async () => {
    await placeFile(staged.partPath, storagePath);
    const row = buildAssetRow(staged, input, storagePath, input.now ?? Date.now());
    try {
      writeAssetRow(row, input);
      return row;
    } catch (error) {
      await discardOrphanFile(staged.sha256, storagePath);
      if (error instanceof CompletionRefusedError) return null;
      throw error;
    }
  });
}

function buildWriteBudget(input: StoreAssetInput): WriteBudget {
  return {
    fileCapBytes: getMediaAssetMaxBytes(),
    quota: readQuotaWindow(input.owner, input.now ?? Date.now()),
  };
}

/**
 * Store bytes the gateway already holds (a generated image, synthesised speech).
 *
 * @returns the new row, or `null` when `input.finalize` refused the write.
 * @throws AssetTooLargeError over `MEDIA_ASSET_MAX_BYTES_MB`.
 * @throws StorageQuotaExceededError over the account's cumulative cap (no row, no file).
 * @throws AssetMimeError for an unknown, contradicted or unexpected type.
 */
export async function storeAssetFromBytes(
  bytes: Uint8Array,
  input: StoreAssetInput,
): Promise<MediaAssetRow | null> {
  const staged = await stageBytes(bytes, {
    budget: buildWriteBudget(input),
    declaredMime: input.declaredMime ?? null,
    expectedKind: input.expectedKind,
  });
  return commitStagedFile(staged, input);
}

function describeHost(url: string): string {
  return URL.canParse(url) ? new URL(url).host : 'the remote host';
}

/**
 * Send the download request, turning a network failure into the one error a download has.
 *
 * A refused or reset connection, a TLS or DNS failure and a header timeout reach this point as
 * bare `TypeError`s; left alone they would answer 500 for what is a bad answer from a CDN.
 * The guard's own refusals, the egress layer's failures and the caller leaving pass through.
 */
async function fetchArtifact(
  input: StoreRemoteInput,
): ReturnType<typeof fetchWithGuard> {
  try {
    return await fetchWithGuard(input.url, {
      plan: input.plan,
      callIndex: input.callIndex,
      allowPrivate: input.allowPrivate,
      source: input.source,
      field: input.field,
      signal: input.signal,
      timeoutMs: input.timeoutMs,
      fetchImpl: input.fetchImpl,
      lookup: input.lookup,
    });
  } catch (error) {
    if (error instanceof MediaError || error instanceof EgressError) throw error;
    if (input.signal?.aborted) throw error;
    const reason = error instanceof Error ? error.message : String(error);
    throw new AssetDownloadError(`the request to ${describeHost(input.url)} failed: ${reason}`);
  }
}

/**
 * Download an artifact through the SSRF guard and the egress plan, then store it.
 *
 * Bytes stream to a temporary file while they are hashed; the per-file cap is judged on
 * the bytes written, so a lying `Content-Length` cannot fill the disk. The download is
 * abandoned, leaving no row and no temporary file, as soon as a limit is passed or the
 * first bytes are not media.
 *
 * @returns the new row, or `null` when `input.finalize` refused the write.
 * @throws AssetDownloadError for a failed connection, a non-2xx answer or a broken body.
 * @throws AssetTooLargeError, StorageQuotaExceededError, AssetMimeError as for bytes.
 * @throws RemoteUrlRejectedError whatever the guard refuses.
 */
export async function storeAssetFromRemote(
  input: StoreRemoteInput,
): Promise<MediaAssetRow | null> {
  const budget = buildWriteBudget(input);
  const { response } = await fetchArtifact(input);
  const staged = await stageResponse(response, {
    budget,
    declaredMime: response.headers.get('content-type') ?? input.declaredMime ?? null,
    expectedKind: input.expectedKind,
    host: describeHost(input.url),
    signal: input.signal,
    timeoutMs: input.timeoutMs,
  });
  return commitStagedFile(staged, input);
}

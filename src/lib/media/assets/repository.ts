/**
 * Reads and writes of the `media_assets` table (spec §5.8, §8.8).
 *
 * "Live" below means "not soft-deleted"; an asset a reader can still see is also not past
 * its `expires_at` (the hourly purge soft-deletes those a little later). Rows are never
 * hard-deleted here except by the purge helpers at the bottom, which only the purge uses.
 */

import { execute, queryAll, queryOne, withTransaction } from '@/lib/db';
import { MediaValidationError } from '../errors';
import { ownsRecord } from '../ownership';
import type { AssetKind, MediaAssetRow, MediaCaller } from '../types';
import { removeFileOrWarn } from './files';
import { withShaLock } from './lock';
import { absolutePathFor } from './paths';

/** Page size bounds of the listing helpers; the routes validate, this is the safety net. */
export const ASSET_LIST_LIMIT_MAX = 200;
/** The admin console shows the ten biggest accounts and no more (RV-11). */
export const TOP_STORAGE_USERS_MAX = 10;

const CURSOR_PATTERN = /^(\d{1,16})\|([0-9A-Za-z-]{1,64})$/;
const VISIBLE_CONDITION = 'deleted_at IS NULL AND (expires_at IS NULL OR expires_at > ?)';

/** Whose bytes an asset counts against: an account, or a system-level key with none. */
export interface AssetOwnerRef {
  userId: string | null;
  apiKeyId: string | null;
}

export interface AssetListOptions {
  kind?: AssetKind;
  limit: number;
  /** `nextCursor` of the previous page. */
  cursor?: string | null;
  /** Clock for the expiry filter. */
  now?: number;
}

export interface AssetPage {
  rows: MediaAssetRow[];
  nextCursor: string | null;
}

/** One account (or system key) and what it holds, for the admin's top-ten list. */
export interface StorageUsage {
  userId: string | null;
  /** Only set for a system-level key, which has no account to aggregate under. */
  apiKeyId: string | null;
  bytes: number;
  assets: number;
}

/** The rows of one hash that the purge may remove now, summarised. */
export interface PurgeableRows {
  rowCount: number;
  storagePath: string | null;
  bytes: number;
}

/** The row with this id, whatever its state. */
export function getAsset(id: string): MediaAssetRow | null {
  return queryOne<MediaAssetRow>('SELECT * FROM media_assets WHERE id = ?', [id]) ?? null;
}

/** The row with this id if a reader may still see it: not deleted and not expired. */
export function getLiveAsset(id: string, now: number = Date.now()): MediaAssetRow | null {
  const row = queryOne<MediaAssetRow>(
    `SELECT * FROM media_assets WHERE id = ? AND ${VISIBLE_CONDITION}`,
    [id, now],
  );
  return row ?? null;
}

/** Insert one row; call it inside the caller's transaction when it must commit with others. */
export function insertAsset(row: MediaAssetRow): void {
  execute(
    `INSERT INTO media_assets (
       id, kind, mime, bytes, sha256, storage_path, width, height, duration_ms, title,
       origin, capability_id, provider_id, job_id, user_id, owner_api_key_id,
       attribution_json, expires_at, deleted_at, created_at
     ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    [
      row.id,
      row.kind,
      row.mime,
      row.bytes,
      row.sha256,
      row.storage_path,
      row.width,
      row.height,
      row.duration_ms,
      row.title,
      row.origin,
      row.capability_id,
      row.provider_id,
      row.job_id,
      row.user_id,
      row.owner_api_key_id,
      row.attribution_json,
      row.expires_at,
      row.deleted_at,
      row.created_at,
    ],
  );
}

function clampLimit(limit: number): number {
  if (!Number.isFinite(limit)) return ASSET_LIST_LIMIT_MAX;
  return Math.min(Math.max(1, Math.trunc(limit)), ASSET_LIST_LIMIT_MAX);
}

function parseAssetCursor(cursor: string): { createdAt: number; id: string } {
  const match = CURSOR_PATTERN.exec(cursor);
  if (!match) throw new MediaValidationError('the cursor is not valid', 'invalid_cursor', 'cursor');
  return { createdAt: Number(match[1]), id: match[2] ?? '' };
}

function encodeAssetCursor(row: MediaAssetRow): string {
  return `${row.created_at}|${row.id}`;
}

/** Keyset page, newest first; `conditions` already restrict the visible rows. */
function queryAssetPage(
  conditions: string[],
  params: (string | number)[],
  options: AssetListOptions,
): AssetPage {
  const limit = clampLimit(options.limit);
  const where = [...conditions];
  const bound = [...params];
  if (options.kind) {
    where.push('kind = ?');
    bound.push(options.kind);
  }
  if (options.cursor) {
    const cursor = parseAssetCursor(options.cursor);
    where.push('(created_at < ? OR (created_at = ? AND id < ?))');
    bound.push(cursor.createdAt, cursor.createdAt, cursor.id);
  }
  const rows = queryAll<MediaAssetRow>(
    `SELECT * FROM media_assets WHERE ${where.join(' AND ')}
     ORDER BY created_at DESC, id DESC LIMIT ?`,
    [...bound, limit + 1],
  );
  const hasMore = rows.length > limit;
  const page = hasMore ? rows.slice(0, limit) : rows;
  const last = page[page.length - 1];
  return { rows: page, nextCursor: hasMore && last ? encodeAssetCursor(last) : null };
}

/**
 * One account's own assets, newest first. Only `user_id = userId`: an unowned asset
 * (system key) never appears in anyone's "my assets".
 *
 * @throws MediaValidationError `invalid_cursor` for a cursor this module did not issue.
 */
export function listAssetsForUser(options: AssetListOptions & { userId: string }): AssetPage {
  const now = options.now ?? Date.now();
  return queryAssetPage(['user_id = ?', VISIBLE_CONDITION], [options.userId, now], options);
}

/**
 * Every visible asset for the admin console, optionally narrowed to one account.
 *
 * @throws MediaValidationError `invalid_cursor` for a cursor this module did not issue.
 */
export function listAllAssets(options: AssetListOptions & { userId?: string }): AssetPage {
  const now = options.now ?? Date.now();
  if (options.userId) {
    return listAssetsForUser({ ...options, userId: options.userId, now });
  }
  return queryAssetPage([VISIBLE_CONDITION], [now], options);
}

function readTotal(row: { total: number | bigint } | undefined): number {
  return Number(row?.total ?? 0);
}

/**
 * Bytes an account (or a system-level key, which has no account) holds right now (RV-11).
 *
 * Every live row counts at its own size, even when several rows share one file: the
 * reference count decides when a file may go, not what an account is charged.
 */
export function sumUserBytes(owner: AssetOwnerRef, now: number = Date.now()): number {
  if (owner.userId !== null) {
    return readTotal(
      queryOne<{ total: number }>(
        `SELECT COALESCE(SUM(bytes), 0) AS total FROM media_assets
         WHERE user_id = ? AND ${VISIBLE_CONDITION}`,
        [owner.userId, now],
      ),
    );
  }
  return readTotal(
    queryOne<{ total: number }>(
      `SELECT COALESCE(SUM(bytes), 0) AS total FROM media_assets
       WHERE user_id IS NULL AND owner_api_key_id IS ? AND ${VISIBLE_CONDITION}`,
      [owner.apiKeyId, now],
    ),
  );
}

/** The accounts holding the most bytes, biggest first, at most {@link TOP_STORAGE_USERS_MAX}. */
export function topStorageUsers(limit: number = TOP_STORAGE_USERS_MAX): StorageUsage[] {
  const bounded = Math.min(Math.max(1, Math.trunc(limit)), TOP_STORAGE_USERS_MAX);
  const owner = 'CASE WHEN user_id IS NULL THEN owner_api_key_id END';
  const rows = queryAll<{
    user_id: string | null;
    api_key_id: string | null;
    bytes: number;
    assets: number;
  }>(
    `SELECT user_id, ${owner} AS api_key_id, SUM(bytes) AS bytes, COUNT(*) AS assets
     FROM media_assets WHERE deleted_at IS NULL
     GROUP BY user_id, ${owner} ORDER BY bytes DESC, assets DESC LIMIT ?`,
    [bounded],
  );
  return rows.map((row) => ({
    userId: row.user_id,
    apiKeyId: row.api_key_id,
    bytes: Number(row.bytes),
    assets: Number(row.assets),
  }));
}

/** Sum of the sizes of all live rows: what the accounts together are charged. */
export function totalBytes(): number {
  return readTotal(
    queryOne<{ total: number }>(
      'SELECT COALESCE(SUM(bytes), 0) AS total FROM media_assets WHERE deleted_at IS NULL',
    ),
  );
}

/** Live (not soft-deleted) rows that reference this content hash. */
export function countLiveRowsForSha(sha256: string): number {
  const row = queryOne<{ total: number }>(
    'SELECT COUNT(*) AS total FROM media_assets WHERE sha256 = ? AND deleted_at IS NULL',
    [sha256],
  );
  return readTotal(row);
}

/**
 * Rows in any state that reference this content hash. A soft-deleted row still inside its
 * grace period needs the file as much as a live one does, so a file may only be unlinked
 * when this reaches zero.
 */
export function countRowsForSha(sha256: string): number {
  const row = queryOne<{ total: number }>(
    'SELECT COUNT(*) AS total FROM media_assets WHERE sha256 = ?',
    [sha256],
  );
  return readTotal(row);
}

/**
 * Soft-delete one row.
 *
 * @returns false when the row does not exist or was already deleted (nothing changed).
 */
export function softDeleteAsset(id: string, now: number = Date.now()): boolean {
  const result = execute(
    'UPDATE media_assets SET deleted_at = ? WHERE id = ? AND deleted_at IS NULL',
    [now, id],
  );
  return result.changes > 0;
}

/** May `caller` read this asset's bytes? Delegates to the single ownership predicate. */
export function canReadAsset(caller: MediaCaller, row: MediaAssetRow): boolean {
  return ownsRecord(caller, row);
}

/** May `caller` delete this asset? Same rule as reading (RV-13), kept as its own name. */
export function canDeleteAsset(caller: MediaCaller, row: MediaAssetRow): boolean {
  return ownsRecord(caller, row);
}

/** What `DELETE /assets/{id}` should answer: 204, 204 (idempotent), 404. */
export type DeleteAssetOutcome = 'deleted' | 'already_deleted' | 'not_found';

/**
 * Soft-delete one row and say whether its file just lost its last reference.
 *
 * The row stays (audit, and the purge's reference count), but it is no longer anyone's: the
 * count that decides the file's fate therefore ignores it, while still honouring every other
 * row of the same content in any state. Must run under `withShaLock(row.sha256)`, so no
 * store of the same bytes can slip a new row in between the count and the unlink.
 *
 * @returns `changed: false` when the row was already deleted; `orphanPath` is the
 *   storage path to unlink, or `null` while another row still needs the file.
 */
function softDeleteAndReleaseFile(
  row: MediaAssetRow,
  now: number,
): { changed: boolean; orphanPath: string | null } {
  return withTransaction(() => {
    if (!softDeleteAsset(row.id, now)) return { changed: false, orphanPath: null };
    const otherRows = countRowsForSha(row.sha256) - 1;
    return { changed: true, orphanPath: otherRows === 0 ? row.storage_path : null };
  });
}

/**
 * Delete an asset for good from the user's point of view, and free its bytes right away.
 *
 * An explicit delete has no recovery path, so a grace period would only keep the file on
 * disk after the owner's quota was already released, which an ingest-then-delete loop turns
 * into unbounded disk use (RW-3). Only retention expiry keeps its grace period.
 * An unlink that fails is logged and left to the purge: the row is already deleted.
 *
 * @returns `deleted`, or `already_deleted` when the row had been deleted before.
 */
export async function deleteAssetNow(
  row: MediaAssetRow,
  now: number = Date.now(),
): Promise<'deleted' | 'already_deleted'> {
  const released = await withShaLock(row.sha256, async () => {
    const result = softDeleteAndReleaseFile(row, now);
    if (result.orphanPath !== null) await removeFileOrWarn(absolutePathFor(result.orphanPath));
    return result;
  });
  return released.changed ? 'deleted' : 'already_deleted';
}

/**
 * `DELETE /assets/{id}` for one caller (L-6): somebody else's asset and an unknown id are
 * both `not_found`, so the endpoint is no existence oracle; the owner deleting twice gets
 * `already_deleted` (an idempotent 204). The file goes with the row unless another row of
 * the same content still needs it.
 */
export async function deleteAssetFor(
  caller: MediaCaller,
  id: string,
  now: number = Date.now(),
): Promise<DeleteAssetOutcome> {
  const row = getAsset(id);
  if (!row || !canDeleteAsset(caller, row)) return 'not_found';
  if (row.deleted_at !== null) return 'already_deleted';
  return deleteAssetNow(row, now);
}

/* ------------------------------------------------------------------ *
 * Purge support
 * ------------------------------------------------------------------ */

/** Count of live rows whose retention has run out and that the purge will soft-delete. */
export function countExpiredLiveAssets(now: number): number {
  const row = queryOne<{ total: number }>(
    `SELECT COUNT(*) AS total FROM media_assets
     WHERE deleted_at IS NULL AND expires_at IS NOT NULL AND expires_at <= ?`,
    [now],
  );
  return readTotal(row);
}

/** Soft-delete every live row past its `expires_at`; returns how many were. */
export function softDeleteExpiredAssets(now: number): number {
  const result = execute(
    `UPDATE media_assets SET deleted_at = ?
     WHERE deleted_at IS NULL AND expires_at IS NOT NULL AND expires_at <= ?`,
    [now, now],
  );
  return result.changes;
}

/** Hashes that have at least one row soft-deleted at or before `cutoff`. */
export function listPurgeableShas(cutoff: number): string[] {
  const rows = queryAll<{ sha256: string }>(
    `SELECT DISTINCT sha256 FROM media_assets
     WHERE deleted_at IS NOT NULL AND deleted_at <= ?`,
    [cutoff],
  );
  return rows.map((row) => row.sha256);
}

/** Summary of the rows of `sha256` that were soft-deleted at or before `cutoff`. */
export function describePurgeableRows(sha256: string, cutoff: number): PurgeableRows {
  const row = queryOne<{ row_count: number; storage_path: string | null; bytes: number | null }>(
    `SELECT COUNT(*) AS row_count, MIN(storage_path) AS storage_path, MAX(bytes) AS bytes
     FROM media_assets WHERE sha256 = ? AND deleted_at IS NOT NULL AND deleted_at <= ?`,
    [sha256, cutoff],
  );
  return {
    rowCount: Number(row?.row_count ?? 0),
    storagePath: row?.storage_path ?? null,
    bytes: Number(row?.bytes ?? 0),
  };
}

/** Hard-delete the rows of `sha256` soft-deleted at or before `cutoff`; returns the count. */
export function deletePurgeableRows(sha256: string, cutoff: number): number {
  const result = execute(
    'DELETE FROM media_assets WHERE sha256 = ? AND deleted_at IS NOT NULL AND deleted_at <= ?',
    [sha256, cutoff],
  );
  return result.changes;
}

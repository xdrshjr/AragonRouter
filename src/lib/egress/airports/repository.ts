import { open, seal } from '@/lib/crypto';
import { queryAll, queryOne } from '@/lib/db';
import type {
  AirportHealthSummary,
  AirportPublic,
  AirportSyncRun,
  AirportSyncStatus,
  AirportTrafficSnapshot,
} from '@/lib/types';
/** One `airports` row, exactly as stored (the URL is ciphertext). */
export interface AirportRow {
  id: string;
  name: string;
  subscription_url_enc: string;
  subscription_url_hint: string;
  enabled: number;
  auto_sync: number;
  sync_interval_min: number;
  last_sync_at: number | null;
  last_sync_status: AirportSyncStatus | null;
  last_sync_error: string | null;
  last_sync_run_id: string | null;
  node_count: number;
  traffic_upload_bytes: number | null;
  traffic_download_bytes: number | null;
  traffic_total_bytes: number | null;
  subscription_expires_at: number | null;
  created_at: number;
  updated_at: number;
}

export interface AirportSyncRunRow {
  id: string;
  airport_id: string;
  started_at: number;
  finished_at: number | null;
  status: 'running' | AirportSyncStatus;
  mode: 'dry-run' | 'apply';
  added: number;
  updated: number;
  removed: number;
  unchanged: number;
  skipped: number;
  error: string | null;
  actor: string;
}

/** A missing (or already deleted) airport; the admin API maps it to 404. */
export class AirportNotFoundError extends Error {
  constructor(message = 'airport not found') {
    super(message);
    this.name = 'AirportNotFoundError';
  }
}

const DEFAULT_LIMIT = 50;
const MAX_LIMIT = 200;

function iso(value: number | null): string | null {
  return value === null || value === undefined ? null : new Date(Number(value)).toISOString();
}

function numberOrNull(value: number | null): number | null {
  return value === null || value === undefined ? null : Number(value);
}

function trafficOf(row: AirportRow): AirportTrafficSnapshot | null {
  if (
    row.traffic_upload_bytes === null &&
    row.traffic_download_bytes === null &&
    row.traffic_total_bytes === null
  ) {
    return null;
  }
  return {
    uploadBytes: numberOrNull(row.traffic_upload_bytes),
    downloadBytes: numberOrNull(row.traffic_download_bytes),
    totalBytes: numberOrNull(row.traffic_total_bytes),
  };
}

/** The only way an airport row becomes API output: never the ciphertext. */
export function toAirportPublic(row: AirportRow, summary: AirportHealthSummary): AirportPublic {
  return {
    id: row.id,
    name: row.name,
    enabled: Number(row.enabled) === 1,
    autoSync: Number(row.auto_sync) === 1,
    syncIntervalMin: Number(row.sync_interval_min),
    subscriptionUrlHint: row.subscription_url_hint,
    lastSyncAt: iso(row.last_sync_at),
    lastSyncStatus: row.last_sync_status,
    lastSyncError: row.last_sync_error,
    traffic: trafficOf(row),
    expiresAt: iso(row.subscription_expires_at),
    nodeCount: Number(row.node_count),
    summary,
    createdAt: new Date(Number(row.created_at)).toISOString(),
    updatedAt: new Date(Number(row.updated_at)).toISOString(),
  };
}

export interface ListAirportsOptions {
  search?: string | null;
  enabled?: boolean | null;
  limit?: number | string | null;
  cursor?: string | null;
}

export function parseAirportLimit(value: number | string | null | undefined): number {
  const parsed = typeof value === 'number' ? value : Number.parseInt(String(value ?? ''), 10);
  if (!Number.isFinite(parsed) || parsed <= 0) return DEFAULT_LIMIT;
  return Math.min(Math.trunc(parsed), MAX_LIMIT);
}

/** Keyset cursor for airports: `<created_at>|<id>`, the same shape the log pages use. */
export function encodeAirportCursor(row: { created_at: number; id: string }): string {
  return `${Number(row.created_at)}|${row.id}`;
}

export function parseAirportCursor(
  cursor: string | null | undefined,
): { createdAt: number; id: string } | null {
  if (typeof cursor !== 'string' || cursor.length === 0) return null;
  const separator = cursor.indexOf('|');
  if (separator <= 0) return null;
  const createdAt = Number.parseInt(cursor.slice(0, separator), 10);
  const id = cursor.slice(separator + 1);
  if (!Number.isFinite(createdAt) || id.length === 0) return null;
  return { createdAt, id };
}

export interface ListAirportsResult {
  rows: AirportRow[];
  nextCursor: string | null;
}

/**
 * One page of airports, newest first.
 *
 * `search` matches the name and the redacted hint, so an operator can find an airport by
 * the host of its subscription without the token ever being part of the query.
 */
export function listAirportRows(options: ListAirportsOptions = {}): ListAirportsResult {
  const limit = parseAirportLimit(options.limit);
  const conditions: string[] = [];
  const params: (string | number)[] = [];
  if (options.enabled === true) conditions.push('enabled = 1');
  if (options.enabled === false) conditions.push('enabled = 0');
  if (typeof options.search === 'string' && options.search.trim().length > 0) {
    conditions.push("(name LIKE ? ESCAPE '\\' OR subscription_url_hint LIKE ? ESCAPE '\\')");
    const pattern = `%${options.search.trim().replace(/[\\%_]/g, (match) => `\\${match}`)}%`;
    params.push(pattern, pattern);
  }
  const cursor = parseAirportCursor(options.cursor);
  if (cursor) {
    conditions.push('(created_at < ? OR (created_at = ? AND id < ?))');
    params.push(cursor.createdAt, cursor.createdAt, cursor.id);
  }
  const where = conditions.length > 0 ? `WHERE ${conditions.join(' AND ')}` : '';
  const rows = queryAll<AirportRow>(
    `SELECT * FROM airports ${where} ORDER BY created_at DESC, id DESC LIMIT ?`,
    [...params, limit + 1],
  );
  const hasMore = rows.length > limit;
  const page = hasMore ? rows.slice(0, limit) : rows;
  const last = page[page.length - 1];
  return { rows: page, nextCursor: hasMore && last ? encodeAirportCursor(last) : null };
}

export function getAirportRow(id: string): AirportRow | undefined {
  return queryOne<AirportRow>('SELECT * FROM airports WHERE id = ?', [id]);
}

/** @throws AirportNotFoundError so callers cannot silently continue on a missing id. */
export function requireAirportRow(id: string): AirportRow {
  const row = getAirportRow(id);
  if (!row) throw new AirportNotFoundError();
  return row;
}

/**
 * Case-insensitive name lookup.
 *
 * `COLLATE NOCASE` matches the unique index exactly; a lookup written any other way would
 * disagree with the constraint and turn a duplicate into a 500 instead of a clear 400.
 */
export function findAirportByName(name: string): AirportRow | undefined {
  return queryOne<AirportRow>('SELECT * FROM airports WHERE name = ? COLLATE NOCASE', [name]);
}

export function countAirports(): number {
  const row = queryOne<{ total: number }>('SELECT COUNT(*) AS total FROM airports');
  return row ? Number(row.total) : 0;
}

/** Decrypt the subscription URL; the one place the plaintext exists. */
export function openSubscriptionUrl(row: AirportRow): string {
  return open(row.subscription_url_enc);
}

/** Encrypt + mask; used by every create and by an update that changes the URL. */
export function sealSubscriptionUrl(url: string): { enc: string; hint: string } {
  return { enc: seal(url), hint: redactUrlHint(url) };
}

/** `https://host/path?token=[redacted]` */
export function redactUrlHint(url: string): string {
  let parsed: URL;
  try {
    parsed = new URL(url);
  } catch {
    return '[redacted subscription url]';
  }
  const params = new URLSearchParams();
  parsed.searchParams.forEach((value, key) => {
    const sensitive = /token|sub|key|passw|auth/i.test(key);
    params.set(key, sensitive ? '[redacted]' : value);
  });
  const query = params.toString();
  return `${parsed.origin}${parsed.pathname}${query.length > 0 ? `?${query}` : ''}`;
}

export function toSyncRunPublic(row: AirportSyncRunRow): AirportSyncRun {
  return {
    id: row.id,
    airportId: row.airport_id,
    startedAt: new Date(Number(row.started_at)).toISOString(),
    finishedAt: iso(row.finished_at),
    status: row.status,
    mode: row.mode,
    added: Number(row.added),
    updated: Number(row.updated),
    removed: Number(row.removed),
    unchanged: Number(row.unchanged),
    skipped: Number(row.skipped),
    error: row.error,
    actor: row.actor,
  };
}

/** Sync history, newest first, capped at 50 rows. */
export function listSyncRuns(airportId: string, limit = 20): AirportSyncRun[] {
  const capped = Math.min(Math.max(1, Math.trunc(limit)), 50);
  const rows = queryAll<AirportSyncRunRow>(
    'SELECT * FROM airport_sync_runs WHERE airport_id = ? ORDER BY started_at DESC, id DESC LIMIT ?',
    [airportId, capped],
  );
  return rows.map(toSyncRunPublic);
}

/** Airports bound to one provider, in binding order. */
export function listProviderAirportIds(providerId: string): string[] {
  const rows = queryAll<{ airport_id: string }>(
    `SELECT airport_id FROM provider_egress_airports
      WHERE provider_id = ? ORDER BY position ASC, airport_id ASC`,
    [providerId],
  );
  return rows.map((row) => row.airport_id);
}

/** How many subscriptions are due for their next automatic sync. */
export function countAirportsDueForSync(now: number): number {
  const row = queryOne<{ total: number }>(
    `SELECT COUNT(*) AS total FROM airports
      WHERE enabled = 1 AND auto_sync = 1
        AND (last_sync_at IS NULL OR last_sync_at + sync_interval_min * 60000 <= ?)`,
    [now],
  );
  return row ? Number(row.total) : 0;
}

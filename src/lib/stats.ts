import { queryAll, queryOne, type SqliteValue } from '@/lib/db';
import { buildApiKeyScopeFilter, buildOwnerScopeFilter } from '@/lib/logs';
import type {
  StatsByCapability,
  StatsByKey,
  StatsByModel,
  StatsPayload,
  StatsRange,
  StatsSeriesPoint,
  StatsTotals,
} from '@/lib/types';

const HOUR_MS = 3_600_000;
const DAY_MS = 86_400_000;

export const STATS_RANGES: readonly StatsRange[] = ['24h', '7d', '30d'] as const;
export const DEFAULT_STATS_RANGE: StatsRange = '7d';

interface RangeConfig {
  bucket: 'hour' | 'day';
  buckets: number;
  bucketMs: number;
}

const RANGE_CONFIG: Record<StatsRange, RangeConfig> = {
  '24h': { bucket: 'hour', buckets: 24, bucketMs: HOUR_MS },
  '7d': { bucket: 'day', buckets: 7, bucketMs: DAY_MS },
  '30d': { bucket: 'day', buckets: 30, bucketMs: DAY_MS },
};

/** Coerce an arbitrary query value into a supported range (defaults to `7d`). */
export function normalizeStatsRange(value: unknown): StatsRange {
  if (value === '24h' || value === '7d' || value === '30d') return value;
  return DEFAULT_STATS_RANGE;
}

/** C-ME-API: optional aggregation scope. */
export interface ComputeStatsOptions {
  /**
   * Only aggregate rows whose `api_key_id` is one of these ids (revoked keys
   * included - their history still belongs to the owner).
   *
   * Omitted/`null` keeps the instance-wide aggregate every pre-existing caller gets,
   * with the same SQL as before. An **empty array** is an explicit scope that matches
   * nothing and returns an all-zero payload: it must never widen into "every row".
   */
  apiKeyIds?: readonly string[] | null;
  /**
   * Also count the rows made for this account without a key: a Studio call carries the
   * console session, so its row has a `user_id` and no `api_key_id`. Without it a member
   * who only uses the Studio would see an all-zero usage page. The `byKey` table is not
   * affected: a session call has no key to list.
   */
  ownerUserId?: string | null;
}

/** A `WHERE` clause plus the values to bind after the window start. */
interface ScopedWhere {
  sql: string;
  params: string[];
}

/**
 * Build `WHERE <timeColumn> >= ?`, extended by the optional owner scope.
 *
 * Both column names come from this module's own source (never from a request), and
 * the scope values are always bound as parameters.
 */
function buildStatsWhere(
  timeColumn: string,
  keyColumn: string,
  apiKeyIds: readonly string[] | null | undefined,
  ownerUserId?: string | null,
): ScopedWhere {
  // The owner form always reads `api_key_id`, which is what the unaliased query passes.
  const scope = ownerUserId
    ? buildOwnerScopeFilter(apiKeyIds, ownerUserId)
    : buildApiKeyScopeFilter(keyColumn, apiKeyIds);
  if (!scope.condition) return { sql: `WHERE ${timeColumn} >= ?`, params: [] };
  return { sql: `WHERE ${timeColumn} >= ? AND ${scope.condition}`, params: scope.params };
}

function toNumber(value: SqliteValue | undefined): number {
  if (typeof value === 'number') return Number.isFinite(value) ? value : 0;
  if (typeof value === 'bigint') return Number(value);
  if (typeof value === 'string') {
    const parsed = Number.parseFloat(value);
    return Number.isFinite(parsed) ? parsed : 0;
  }
  return 0;
}

function floorTo(ms: number, unit: number): number {
  return Math.floor(ms / unit) * unit;
}

/** SQLite bucket expression matching {@link bucketKey}. */
function sqlBucket(config: RangeConfig): string {
  const format = config.bucket === 'hour' ? '%Y-%m-%dT%H:00:00Z' : '%Y-%m-%d';
  return `strftime('${format}', created_at / 1000, 'unixepoch')`;
}

function bucketKey(bucketStartMs: number, bucket: 'hour' | 'day'): string {
  const iso = new Date(bucketStartMs).toISOString();
  return bucket === 'hour' ? `${iso.slice(0, 13)}:00:00Z` : iso.slice(0, 10);
}

interface Window {
  config: RangeConfig;
  startMs: number;
  bucketStarts: number[];
}

function buildWindow(range: StatsRange, now: number): Window {
  const config = RANGE_CONFIG[range];
  const lastBucketStart = floorTo(now, config.bucketMs);
  const bucketStarts: number[] = [];
  for (let index = config.buckets - 1; index >= 0; index -= 1) {
    bucketStarts.push(lastBucketStart - index * config.bucketMs);
  }
  const startMs = bucketStarts[0] ?? lastBucketStart;
  return { config, startMs, bucketStarts };
}

/**
 * Aggregate request logs for the console dashboard (C7).
 *
 * `totals.requests` is a plain `COUNT(*)` over the same window as the series, so
 * it always equals the number of `request_logs` rows in the range. `totals.avgLatencyMs` is
 * the one figure that skips rows: a media call is measured in seconds (a generated image, a
 * synthesised paragraph) and would swamp the relay latency this number is read as.
 * Buckets are aligned to UTC hours (`24h`) or UTC days (`7d` / `30d`) and the
 * series is dense (empty buckets are zero-filled).
 *
 * C-ME-API: `options.apiKeyIds` narrows every aggregate (totals, series, byModel,
 * byKey) to one account's keys. Every caller that omits it - `GET /api/admin/stats`,
 * the existing tests - gets exactly the query and the payload it always got, because
 * an absent scope adds neither a condition nor a bound value.
 */
export function computeStats(
  range: StatsRange,
  now: number = Date.now(),
  options: ComputeStatsOptions = {},
): StatsPayload {
  const window = buildWindow(range, now);
  const { config, startMs, bucketStarts } = window;
  const where = buildStatsWhere(
    'created_at',
    'api_key_id',
    options.apiKeyIds,
    options.ownerUserId,
  );
  // The `byKey` aggregate joins `api_keys`, so its columns are qualified: an
  // unqualified `api_key_id` would be ambiguous the moment `api_keys` grows one.
  const keyWhere = buildStatsWhere('l.created_at', 'l.api_key_id', options.apiKeyIds);

  const totalsRow = queryOne<Record<string, SqliteValue>>(
    `SELECT
        COUNT(*) AS requests,
        COALESCE(SUM(input_tokens), 0) AS inputTokens,
        COALESCE(SUM(output_tokens), 0) AS outputTokens,
        COALESCE(SUM(CASE WHEN status >= 400 THEN 1 ELSE 0 END), 0) AS errors,
        COALESCE(AVG(CASE WHEN protocol <> 'media' THEN latency_ms END), 0) AS avgLatencyMs
      FROM request_logs ${where.sql}`,
    [startMs, ...where.params],
  );

  const requests = toNumber(totalsRow?.requests);
  const errors = toNumber(totalsRow?.errors);
  const totals: StatsTotals = {
    requests,
    inputTokens: toNumber(totalsRow?.inputTokens),
    outputTokens: toNumber(totalsRow?.outputTokens),
    errorRate: requests > 0 ? Number((errors / requests).toFixed(4)) : 0,
    avgLatencyMs: Math.round(toNumber(totalsRow?.avgLatencyMs)),
  };

  const bucketExpr = sqlBucket(config);
  const bucketRows = queryAll<Record<string, SqliteValue>>(
    `SELECT
        ${bucketExpr} AS bucket,
        COUNT(*) AS requests,
        COALESCE(SUM(input_tokens), 0) AS inputTokens,
        COALESCE(SUM(output_tokens), 0) AS outputTokens,
        COALESCE(SUM(CASE WHEN status >= 400 THEN 1 ELSE 0 END), 0) AS errors
      FROM request_logs ${where.sql}
      GROUP BY bucket ORDER BY bucket ASC`,
    [startMs, ...where.params],
  );

  const byBucket = new Map<string, StatsSeriesPoint>();
  for (const row of bucketRows) {
    const key = typeof row.bucket === 'string' ? row.bucket : '';
    if (!key) continue;
    byBucket.set(key, {
      t: key,
      requests: toNumber(row.requests),
      inputTokens: toNumber(row.inputTokens),
      outputTokens: toNumber(row.outputTokens),
      errors: toNumber(row.errors),
    });
  }

  const series: StatsSeriesPoint[] = bucketStarts.map((bucketStart) => {
    const key = bucketKey(bucketStart, config.bucket);
    const existing = byBucket.get(key);
    // Always emit the bucket start as a full ISO string so the series has a
    // uniform shape regardless of whether the bucket had traffic.
    return {
      t: new Date(bucketStart).toISOString(),
      requests: existing?.requests ?? 0,
      inputTokens: existing?.inputTokens ?? 0,
      outputTokens: existing?.outputTokens ?? 0,
      errors: existing?.errors ?? 0,
    };
  });

  const byModel = queryAll<Record<string, SqliteValue>>(
    `SELECT
        COALESCE(NULLIF(model, ''), 'unknown') AS model,
        COUNT(*) AS requests,
        COALESCE(SUM(input_tokens), 0) AS inputTokens,
        COALESCE(SUM(output_tokens), 0) AS outputTokens
      FROM request_logs ${where.sql} AND protocol <> 'media'
      GROUP BY model ORDER BY requests DESC, model ASC`,
    [startMs, ...where.params],
  ).map<StatsByModel>((row) => ({
    model: typeof row.model === 'string' && row.model.length > 0 ? row.model : 'unknown',
    requests: toNumber(row.requests),
    inputTokens: toNumber(row.inputTokens),
    outputTokens: toNumber(row.outputTokens),
  }));

  const byKey = queryAll<Record<string, SqliteValue>>(
    `SELECT
        l.api_key_id AS apiKeyId,
        k.name AS name,
        COUNT(*) AS requests
      FROM request_logs l
      LEFT JOIN api_keys k ON k.id = l.api_key_id
      ${keyWhere.sql}
      GROUP BY l.api_key_id ORDER BY requests DESC`,
    [startMs, ...keyWhere.params],
  ).map<StatsByKey>((row) => ({
    apiKeyId: typeof row.apiKeyId === 'string' ? row.apiKeyId : null,
    name: typeof row.name === 'string' && row.name.length > 0 ? row.name : 'unknown',
    requests: toNumber(row.requests),
  }));

  const payload: StatsPayload = { range, totals, series, byModel, byKey };
  const byCapability = computeCapabilityStats(startMs, where);
  // Only present once a media call exists in the window: a relay-only gateway keeps the
  // payload shape it has always had.
  if (byCapability.length > 0) payload.byCapability = byCapability;
  return payload;
}

/**
 * Usage per media capability: calls, errors, quota units and the median latency.
 *
 * `units` is a bare `SUM`, which SQLite leaves NULL when every row of the group is from before
 * the column existed: that stays `null` so the console can show "no figure" instead of a 0
 * that would read as "nothing was used".
 *
 * SQLite has no percentile function, so the median is read with one `OFFSET` per
 * capability (at most six); that stays exact and never loads the rows into memory.
 */
function computeCapabilityStats(startMs: number, where: ScopedWhere): StatsByCapability[] {
  const rows = queryAll<Record<string, SqliteValue>>(
    `SELECT capability,
        COUNT(*) AS requests,
        COALESCE(SUM(CASE WHEN status >= 400 THEN 1 ELSE 0 END), 0) AS errors,
        SUM(capability_units) AS units
      FROM request_logs ${where.sql} AND capability IS NOT NULL
      GROUP BY capability ORDER BY requests DESC, capability ASC`,
    [startMs, ...where.params],
  );
  return rows.flatMap((row) => {
    if (typeof row.capability !== 'string') return [];
    const requests = toNumber(row.requests);
    return [
      {
        capability: row.capability,
        requests,
        errors: toNumber(row.errors),
        units: row.units === null ? null : toNumber(row.units),
        p50LatencyMs: medianLatency(startMs, where, row.capability, requests),
      },
    ];
  });
}

function medianLatency(
  startMs: number,
  where: ScopedWhere,
  capability: string,
  requests: number,
): number | null {
  if (requests === 0) return null;
  const middle = queryOne<Record<string, SqliteValue>>(
    `SELECT latency_ms AS latency FROM request_logs ${where.sql} AND capability = ?
      ORDER BY latency_ms ASC LIMIT 1 OFFSET ?`,
    [startMs, ...where.params, capability, Math.floor((requests - 1) / 2)],
  );
  return middle ? toNumber(middle.latency) : null;
}

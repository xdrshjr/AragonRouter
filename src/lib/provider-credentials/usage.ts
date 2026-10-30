import { queryAll } from '@/lib/db';
import type {
  CredentialUsage,
  CredentialUsageRow,
  UsageBucket,
  UsageWindow,
} from '@/lib/types';
import { requireCredentialRow, requireProvider } from './repository';
import { CredentialValidationError, USAGE_WINDOWS } from './validation';

const MINUTE_MS = 60_000;
const HOUR_MS = 60 * MINUTE_MS;
export const USAGE_CACHE_MS = 15_000;

interface WindowShape {
  bucketMs: number;
  buckets: number;
}

/** Fixed bucket counts (12 / 24 / 28), so a response never grows with traffic. */
const SHAPES: Record<UsageWindow, WindowShape> = {
  '1h': { bucketMs: 5 * MINUTE_MS, buckets: 12 },
  '24h': { bucketMs: HOUR_MS, buckets: 24 },
  '7d': { bucketMs: 6 * HOUR_MS, buckets: 28 },
};

/**
 * What counts as the key's failure: the statuses that blame the credential or the
 * upstream. A client's own 400/404/422 says nothing about the key.
 */
const FAILED = '(r.status IN (401, 402, 403, 429) OR r.status >= 500)';

export function parseUsageWindow(value: string | null | undefined): UsageWindow {
  if (value === undefined || value === null || value === '') return '24h';
  if ((USAGE_WINDOWS as readonly string[]).includes(value)) return value as UsageWindow;
  throw new CredentialValidationError(`window must be one of ${USAGE_WINDOWS.join(', ')}`);
}

interface UsageRow {
  credential_id: string;
  requests: number;
  failures: number;
  failovers: number;
  avg_latency: number | null;
  input_tokens: number;
  output_tokens: number;
}

interface BucketRow {
  bucket: number;
  requests: number;
  failures: number;
}

function windowMs(window: UsageWindow): number {
  return SHAPES[window].bucketMs * SHAPES[window].buckets;
}

/**
 * Start of every bucket. The grid is one bucket longer than the window because "now" is
 * rarely on a bucket edge: the oldest bucket is then only partly inside the window.
 */
function windowStarts(window: UsageWindow, now: number): number[] {
  const { bucketMs, buckets } = SHAPES[window];
  const end = Math.floor(now / bucketMs) * bucketMs;
  return Array.from({ length: buckets + 1 }, (_, index) => end - (buckets - index) * bucketMs);
}

function readRows(providerId: string, since: number): CredentialUsageRow[] {
  const rows = queryAll<UsageRow>(
    `SELECT r.credential_id AS credential_id,
            COUNT(*) AS requests,
            COALESCE(SUM(CASE WHEN ${FAILED} THEN 1 ELSE 0 END), 0) AS failures,
            COALESCE(SUM(CASE WHEN r.credential_attempts > 1 THEN 1 ELSE 0 END), 0) AS failovers,
            AVG(r.latency_ms) AS avg_latency,
            COALESCE(SUM(r.input_tokens), 0) AS input_tokens,
            COALESCE(SUM(r.output_tokens), 0) AS output_tokens
       FROM request_logs r
       JOIN provider_credentials c ON c.id = r.credential_id
      WHERE c.provider_id = ? AND r.created_at >= ?
      GROUP BY r.credential_id`,
    [providerId, since],
  );
  return rows.map((row) => ({
    credentialId: row.credential_id,
    requests: Number(row.requests),
    failures: Number(row.failures),
    failovers: Number(row.failovers),
    avgLatencyMs: row.avg_latency === null ? null : Math.round(Number(row.avg_latency)),
    inputTokens: Number(row.input_tokens),
    outputTokens: Number(row.output_tokens),
  }));
}

function readBuckets(
  providerId: string,
  window: UsageWindow,
  starts: readonly number[],
  since: number,
  credentialId?: string,
): UsageBucket[] {
  const { bucketMs } = SHAPES[window];
  const scope = credentialId ? 'AND r.credential_id = ?' : '';
  const params: (string | number)[] = [bucketMs, providerId, since];
  if (credentialId) params.push(credentialId);
  const rows = queryAll<BucketRow>(
    `SELECT CAST(r.created_at / ? AS INTEGER) AS bucket,
            COUNT(*) AS requests,
            COALESCE(SUM(CASE WHEN ${FAILED} THEN 1 ELSE 0 END), 0) AS failures
       FROM request_logs r
       JOIN provider_credentials c ON c.id = r.credential_id
      WHERE c.provider_id = ? AND r.created_at >= ? ${scope}
      GROUP BY bucket`,
    params,
  );
  const byStart = new Map(rows.map((row) => [Number(row.bucket) * bucketMs, row]));
  return starts.map((t) => {
    const row = byStart.get(t);
    const requests = row ? Number(row.requests) : 0;
    return { t, requests, failures: row ? Number(row.failures) : 0 };
  });
}

export interface UsageOptions {
  window?: string | null;
  /** Restrict the series to one key (it must belong to the provider). */
  credentialId?: string | null;
  /** Skip the short cache (the console's refresh button). */
  fresh?: boolean;
  now?: number;
}

const CACHE_KEY = Symbol.for('aragon.credentialUsageCache');

interface CacheEntry {
  at: number;
  value: CredentialUsage;
}

/** Process-wide cache; `globalThis` so duplicated bundles share one. */
function usageCache(): Map<string, CacheEntry> {
  const holder = globalThis as unknown as Record<symbol, Map<string, CacheEntry> | undefined>;
  let cache = holder[CACHE_KEY];
  if (!cache) {
    cache = new Map();
    holder[CACHE_KEY] = cache;
  }
  return cache;
}

export function clearUsageCache(): void {
  usageCache().clear();
}

function computeUsage(
  providerId: string,
  window: UsageWindow,
  credentialId: string | undefined,
  now: number,
): CredentialUsage {
  const starts = windowStarts(window, now);
  const since = now - windowMs(window);
  const perCredential = readRows(providerId, since);
  const requests = perCredential.reduce((sum, row) => sum + row.requests, 0);
  const failures = perCredential.reduce((sum, row) => sum + row.failures, 0);
  const failovers = perCredential.reduce((sum, row) => sum + row.failovers, 0);
  const usage: CredentialUsage = {
    window,
    perCredential,
    pool: {
      requests,
      failures,
      failoverRate: requests > 0 ? failovers / requests : 0,
      buckets: readBuckets(providerId, window, starts, since),
    },
  };
  if (credentialId) usage.buckets = readBuckets(providerId, window, starts, since, credentialId);
  return usage;
}

/**
 * Per-key and pool-wide usage over a window, taken from `request_logs`.
 *
 * A request belongs to the key that finally served it (or failed last): keys it failed
 * over from do not show it, which the timeline makes up for. Requests without a credential
 * (e.g. `no_credential` 503) and rows of deleted keys are not counted. Cached for 15 s.
 *
 * @throws CredentialNotFoundError for an unknown provider or a foreign `credentialId`.
 * @throws CredentialValidationError for a bad `window`.
 */
export function getCredentialUsage(
  providerId: string,
  options: UsageOptions = {},
): CredentialUsage {
  const window = parseUsageWindow(options.window);
  requireProvider(providerId);
  const credentialId = options.credentialId || undefined;
  if (credentialId) requireCredentialRow(providerId, credentialId);
  const now = options.now ?? Date.now();
  const cache = usageCache();
  const key = `${providerId}|${window}|${credentialId ?? ''}`;
  const hit = cache.get(key);
  if (hit && !options.fresh && now - hit.at < USAGE_CACHE_MS && now >= hit.at) return hit.value;
  const value = computeUsage(providerId, window, credentialId, now);
  cache.set(key, { at: now, value });
  return value;
}

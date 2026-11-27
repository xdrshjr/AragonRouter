import { fail, ok, withAdmin } from '@/lib/api-helpers';
import {
  countStaleOpenTraces,
  countTruncatedTraces,
  countTracesSince,
  oldestTraceAt,
  sumStoredBodyBytes,
} from '@/lib/trace/store';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

/** Accepted `window` values, and how many milliseconds each one covers. */
const WINDOWS: Record<string, number> = {
  '1h': 3_600_000,
  '24h': 86_400_000,
  '7d': 7 * 86_400_000,
  '30d': 30 * 86_400_000,
};

/**
 * C-TRACE `GET /api/admin/traces/stats?window=24h`: capture health (spec §7).
 *
 * This endpoint exists so "is the evidence layer actually working?" is answerable without
 * reading the disk: `flushFailures` counts traces the process opened but never closed, which
 * is the one number that silently degrades - a broken collector loses evidence and nothing
 * else, by design (spec §5.6).
 */
export async function GET(request: Request): Promise<Response> {
  return withAdmin(request, () => {
    const url = new URL(request.url);
    const window = url.searchParams.get('window')?.trim() || '24h';
    const span = WINDOWS[window];
    if (span === undefined) {
      return fail(`window must be one of ${Object.keys(WINDOWS).join(', ')}`, 400);
    }
    const since = Date.now() - span;
    const oldest = oldestTraceAt();
    return ok({
      window,
      traces: countTracesSince(since),
      bodiesBytes: sumStoredBodyBytes(),
      truncatedTraces: countTruncatedTraces(),
      // Rows still `open` an hour later: the process died mid-capture, or a flush never ran.
      flushFailures: countStaleOpenTraces(Date.now()),
      oldestAt: oldest === null ? null : new Date(oldest).toISOString(),
    });
  });
}

import type { PreflightStatsDto } from '@/lib/agent/dto';
import { preflightWaits } from '@/lib/agent/runs';

/** Nearest-rank percentile of an ascending list; `null` for an empty one. */
export function percentile(sorted: readonly number[], fraction: number): number | null {
  if (sorted.length === 0) return null;
  const index = Math.min(sorted.length - 1, Math.ceil(fraction * sorted.length) - 1);
  return sorted[Math.max(0, index)] ?? null;
}

/**
 * How long preflight made requests wait in the window (spec P2-5.4). The figure is the wait the
 * caller experienced (`detail.waitedMs`), not the model's own latency, because that is the cost
 * an administrator is trading for the earlier advice.
 */
export function preflightSummary(sinceMs: number): PreflightStatsDto {
  const waits = preflightWaits(sinceMs);
  const sorted = waits.map((row) => row.waitedMs).sort((a, b) => a - b);
  return {
    count: waits.length,
    timeouts: waits.filter((row) => row.timedOut).length,
    p50Ms: percentile(sorted, 0.5),
    p95Ms: percentile(sorted, 0.95),
    since: sinceMs,
  };
}

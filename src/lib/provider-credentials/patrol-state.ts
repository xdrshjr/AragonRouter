import { execute, queryOne } from '@/lib/db';
import type { PatrolSettings, PatrolSummary } from '@/lib/types';
import { PATROL_INTERVAL_DEFAULT } from './validation';

/** Patrol columns of one provider, as stored. */
export interface PatrolRow {
  patrol_enabled: number;
  patrol_interval_min: number;
  auto_disable_after: number;
  patrol_last_run_at: number | null;
  patrol_last_summary: string | null;
}

export function parsePatrolSummary(raw: string | null | undefined): PatrolSummary | null {
  if (!raw) return null;
  try {
    const parsed: unknown = JSON.parse(raw);
    if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
      return parsed as PatrolSummary;
    }
  } catch {
    // A summary is informational; an unreadable one is the same as none.
  }
  return null;
}

export function toPatrolSettings(row: Partial<PatrolRow>): PatrolSettings {
  const lastRunAt = row.patrol_last_run_at ?? null;
  return {
    enabled: Number(row.patrol_enabled ?? 0) === 1,
    intervalMin: Number(row.patrol_interval_min ?? PATROL_INTERVAL_DEFAULT),
    autoDisableAfter: Number(row.auto_disable_after ?? 0),
    lastRunAt: lastRunAt === null ? null : new Date(Number(lastRunAt)).toISOString(),
    lastSummary: parsePatrolSummary(row.patrol_last_summary),
  };
}

export function readPatrolRow(providerId: string): PatrolRow | undefined {
  return queryOne<PatrolRow>(
    `SELECT patrol_enabled, patrol_interval_min, auto_disable_after,
            patrol_last_run_at, patrol_last_summary
       FROM providers WHERE id = ?`,
    [providerId],
  );
}

/**
 * Forget an `unsupported` verdict. Called when something proves the provider answers
 * `/v1/models` after all (a manual test), or when its address or protocol changed.
 */
export function clearPatrolUnsupported(providerId: string): void {
  execute(
    `UPDATE providers SET patrol_last_summary = NULL
      WHERE id = ? AND patrol_last_summary LIKE '%"unsupported":true%'`,
    [providerId],
  );
}

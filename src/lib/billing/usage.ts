import { execute, queryOne } from '@/lib/db';

/** `plan_usage` counters (spec 5.6). The window key always comes from `windowStartOf`. */

const DAY = 86_400_000;
export const USAGE_RETENTION_DAYS = 400;

export interface UsageCounters {
  requests: number;
  inputTokens: number;
  outputTokens: number;
}

/** Counters of one window; a window nobody wrote to reads as zeros. */
export function getUsage(userId: string, windowStart: number): UsageCounters {
  const row = queryOne<{ requests: number; input_tokens: number; output_tokens: number }>(
    'SELECT requests, input_tokens, output_tokens FROM plan_usage ' +
      'WHERE user_id = ? AND window_start = ?',
    [userId, windowStart],
  );
  return {
    requests: row ? Number(row.requests) : 0,
    inputTokens: row ? Number(row.input_tokens) : 0,
    outputTokens: row ? Number(row.output_tokens) : 0,
  };
}

/** Make sure the counter row of a window exists (so the atomic UPDATE has a target). */
export function ensureUsageRow(userId: string, windowStart: number, now: number): void {
  execute(
    `INSERT OR IGNORE INTO plan_usage
       (user_id, window_start, requests, input_tokens, output_tokens, updated_at)
     VALUES (?, ?, 0, 0, 0, ?)`,
    [userId, windowStart, now],
  );
}

/** Zero the counters of one window (administrator action). */
export function resetUsage(userId: string, windowStart: number, now: number = Date.now()): void {
  execute(
    'UPDATE plan_usage SET requests = 0, input_tokens = 0, output_tokens = 0, updated_at = ? ' +
      'WHERE user_id = ? AND window_start = ?',
    [now, userId, windowStart],
  );
}

/** Delete every window of a user (account deletion, B-12 keeps orders and events). */
export function deleteUsageOf(userId: string): number {
  return execute('DELETE FROM plan_usage WHERE user_id = ?', [userId]).changes;
}

/** Drop windows older than the retention horizon. */
export function pruneUsage(now: number = Date.now()): number {
  return execute('DELETE FROM plan_usage WHERE window_start < ?', [
    now - USAGE_RETENTION_DAYS * DAY,
  ]).changes;
}

/** Number of live (non-revoked) keys an account owns. */
export function countActiveKeys(userId: string): number {
  const row = queryOne<{ n: number }>(
    'SELECT COUNT(*) AS n FROM api_keys WHERE owner_user_id = ? AND revoked_at IS NULL',
    [userId],
  );
  return row ? Number(row.n) : 0;
}

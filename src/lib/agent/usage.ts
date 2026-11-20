import { execute, queryAll, queryOne } from '@/lib/db';

/** `fast` counts review calls, `learn` counts learning calls: separate allowances (spec 5.11.2). */
export type UsageKind = 'fast' | 'learn';

/** UTC calendar day `YYYY-MM-DD`. */
export function utcDay(now: number = Date.now()): string {
  return new Date(now).toISOString().slice(0, 10);
}

/**
 * Atomically reserve one call. `limit <= 0` means unlimited and touches nothing.
 * One statement: the conflict update only applies while `calls < limit`, so 50 concurrent
 * reservations against a limit of 10 succeed exactly 10 times.
 */
export function reserveCall(
  userId: string,
  kind: UsageKind,
  limit: number,
  now: number = Date.now(),
): boolean {
  if (limit <= 0) return true;
  const result = execute(
    `INSERT INTO agent_usage_daily (user_id, day, kind, calls) VALUES (?, ?, ?, 1)
     ON CONFLICT (user_id, day, kind) DO UPDATE SET calls = calls + 1 WHERE calls < ?`,
    [userId, utcDay(now), kind, limit],
  );
  return result.changes > 0;
}

/** Give a reservation back (the job was dropped before the model was called). */
export function refundCall(userId: string, kind: UsageKind, now: number = Date.now()): void {
  execute(
    'UPDATE agent_usage_daily SET calls = calls - 1 WHERE user_id = ? AND day = ? AND kind = ? AND calls > 0',
    [userId, utcDay(now), kind],
  );
}

/** Fill in the token counts once the call returned. */
export function recordTokens(
  userId: string,
  kind: UsageKind,
  inputTokens: number | null,
  outputTokens: number | null,
  now: number = Date.now(),
): void {
  execute(
    `INSERT INTO agent_usage_daily (user_id, day, kind, calls, input_tokens, output_tokens)
     VALUES (?, ?, ?, 0, ?, ?)
     ON CONFLICT (user_id, day, kind) DO UPDATE SET
       input_tokens = input_tokens + excluded.input_tokens,
       output_tokens = output_tokens + excluded.output_tokens`,
    [userId, utcDay(now), kind, Math.max(0, inputTokens ?? 0), Math.max(0, outputTokens ?? 0)],
  );
}

export interface UsageDay {
  day: string;
  kind: UsageKind;
  calls: number;
  inputTokens: number;
  outputTokens: number;
}

export function usageSince(userId: string, days: number, now: number = Date.now()): UsageDay[] {
  const from = utcDay(now - days * 86_400_000);
  return queryAll<{ day: string; kind: UsageKind; calls: number; input_tokens: number; output_tokens: number }>(
    'SELECT day, kind, calls, input_tokens, output_tokens FROM agent_usage_daily WHERE user_id = ? AND day >= ? ORDER BY day',
    [userId, from],
  ).map((row) => ({
    day: row.day,
    kind: row.kind,
    calls: Number(row.calls),
    inputTokens: Number(row.input_tokens),
    outputTokens: Number(row.output_tokens),
  }));
}

export function todayCalls(userId: string, kind: UsageKind, now: number = Date.now()): number {
  const row = queryOne<{ calls: number }>(
    'SELECT calls FROM agent_usage_daily WHERE user_id = ? AND day = ? AND kind = ?',
    [userId, utcDay(now), kind],
  );
  return row ? Number(row.calls) : 0;
}

export function pruneUsage(retentionDays: number, now: number = Date.now()): number {
  return execute('DELETE FROM agent_usage_daily WHERE day < ?', [
    utcDay(now - retentionDays * 86_400_000),
  ]).changes;
}

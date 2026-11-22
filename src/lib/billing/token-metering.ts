import { execute, queryOne } from '@/lib/db';
import { getUserById } from '@/lib/users';
import { windowStartOf } from './pricing';
import { getSubscription } from './subscriptions';
import { ensureUsageRow } from './usage';

/**
 * Add a finished call's tokens to its owner's window (hook of `persistLog`). Only successful
 * calls with token counts are metered; system keys and administrators are skipped. Never
 * throws: metering must not affect the proxied response.
 */
export function recordPlanTokens(
  apiKeyId: string | null,
  usage: { inputTokens: number | null; outputTokens: number | null; status: number },
  now: number = Date.now(),
): void {
  if (!apiKeyId || usage.status >= 400) return;
  const input = usage.inputTokens ?? 0;
  const output = usage.outputTokens ?? 0;
  if (input <= 0 && output <= 0) return;
  try {
    const key = queryOne<{ owner_user_id: string | null }>(
      'SELECT owner_user_id FROM api_keys WHERE id = ?',
      [apiKeyId],
    );
    const userId = key?.owner_user_id;
    if (!userId || getUserById(userId)?.role === 'admin') return;
    const windowStart = windowStartOf(getSubscription(userId), now);
    ensureUsageRow(userId, windowStart, now);
    execute(
      `UPDATE plan_usage SET input_tokens = input_tokens + ?, output_tokens = output_tokens + ?,
              updated_at = ? WHERE user_id = ? AND window_start = ?`,
      [input, output, now, userId, windowStart],
    );
  } catch (error) {
    console.warn(
      '[billing] token metering failed:',
      error instanceof Error ? error.message : error,
    );
  }
}

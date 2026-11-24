import { queryOne } from '@/lib/db';
import type { CapabilityId } from '@/lib/media/types';

/** One indexed read that answers "did this key really call this capability after T?". */
export interface CallTrace {
  keyId: string;
  capability: CapabilityId;
  /** Milliseconds, the unit `request_logs.created_at` stores (never seconds). */
  sinceMs: number;
}

/**
 * The success test `capability/adoption.ts` already uses, so both agree on "it was called".
 * Exported for the index contract test (spec CG `AC-CG-14`): the statement must stay answerable
 * from an existing index, so the test explains this exact text rather than a copy of it.
 */
export const CALLED_SINCE_SQL = `SELECT 1 AS called FROM request_logs
 WHERE api_key_id = ? AND capability = ? AND status < 400 AND created_at >= ?
 LIMIT 1`;

/** What the caller may learn about a failed query; a plain "no call" is not an error. */
export interface CalledSinceOptions {
  /** Called only when the query itself failed (missing table, corrupt database, ...). */
  onError?: () => void;
}

/**
 * Did this key successfully call this capability at or after `sinceMs`? A read-only, indexed
 * query on `request_logs` (spec CG 4.6): the client may have compacted the call out of its own
 * history, but the gateway logged it. Fails open (`false`) so a database error only costs one
 * more reminder, never an exception (CG-INV-7). An empty answer is *not* an error: only a thrown
 * query reports through `options.onError`.
 */
export function calledSince(trace: CallTrace, options: CalledSinceOptions = {}): boolean {
  try {
    const row = queryOne<{ called: number }>(CALLED_SINCE_SQL, [
      trace.keyId,
      trace.capability,
      Math.trunc(trace.sinceMs),
    ]);
    return row !== undefined;
  } catch (error) {
    console.error(
      '[agent] capability usage trace failed:',
      error instanceof Error ? error.message : error,
    );
    options.onError?.();
    return false;
  }
}

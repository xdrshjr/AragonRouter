/**
 * Who may see or change a stored media record (spec §5.2, RV-13).
 *
 * Assets and jobs share this one predicate. Routes and the gateway must call it instead of
 * comparing owner columns themselves: the rule is subtle (an unowned record belongs to the
 * key that produced it, not to every signed-in account) and a second copy is exactly how the
 * previous round let a self-signed system key read every account's pictures (lesson L-1).
 */

import type { MediaCaller } from './types';

/**
 * The ownership columns of an asset (`owner_api_key_id`) or a job (`api_key_id`).
 * A record produced by a system-level key has `user_id = null`.
 */
export interface OwnableRecord {
  user_id: string | null;
  /** Assets: the key that produced the record. */
  owner_api_key_id?: string | null;
  /** Jobs: the key that submitted the record. */
  api_key_id?: string | null;
}

/**
 * May `caller` read, delete or cancel `row`?
 *
 * - An owned record (`user_id` set) belongs to that account, or to an administrator.
 * - An unowned record belongs to the key that produced it, or to an administrator. A
 *   session caller has no key, so it never owns one.
 *
 * `isAdmin` is the only elevated flag consulted: `isUnscoped` means "not tier limited" and
 * a system-level key has it too.
 */
export function ownsRecord(caller: MediaCaller, row: OwnableRecord): boolean {
  const producerKeyId = row.owner_api_key_id ?? row.api_key_id ?? null;
  // A capability pass sees only what its own key produced, administrators included. This must
  // come before the administrator shortcut: a leaked pass of an administrator's key would
  // otherwise read every account's records for its whole lifetime (spec CA RV-1, CA-INV-10).
  if (caller.via === 'pass') return producerKeyId !== null && caller.apiKeyId === producerKeyId;
  if (caller.isAdmin) return true;
  if (row.user_id !== null) return caller.userId !== null && row.user_id === caller.userId;
  return producerKeyId !== null && caller.apiKeyId === producerKeyId;
}

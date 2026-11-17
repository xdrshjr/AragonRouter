/**
 * The per-account storage cap (spec §5.8.4, RV-11).
 *
 * It is checked at three points that all use these two functions: before a download from the
 * announced `Content-Length`, while the bytes arrive, and once more inside the transaction
 * that writes the row, which is the only check that sees concurrent writers.
 */

import { getMediaUserStorageBytes } from '@/lib/env';
import { StorageQuotaExceededError } from '../errors';
import type { MediaCaller } from '../types';
import { sumUserBytes, type AssetOwnerRef } from './repository';

/** Who is storing: the account (or system key) the bytes are charged to. */
export interface AssetOwner extends AssetOwnerRef {
  /** Administrators are exempt from the cap, like they are from the daily quota. */
  isAdmin: boolean;
}

/** What an account holds against what it may hold; only built when a cap applies. */
export interface QuotaWindow {
  usedBytes: number;
  limitBytes: number;
}

/**
 * The cap that applies to `owner` right now, or `null` for "no cap" (an administrator, or
 * `MEDIA_USER_STORAGE_MB=0`).
 */
export function readQuotaWindow(owner: AssetOwner, now: number): QuotaWindow | null {
  if (owner.isAdmin) return null;
  const limitBytes = getMediaUserStorageBytes();
  if (limitBytes === 0) return null;
  return { usedBytes: sumUserBytes(owner, now), limitBytes };
}

/**
 * Refuse `incomingBytes` that would take the account past its cap.
 *
 * @throws StorageQuotaExceededError carrying the used amount and the limit.
 */
export function assertFitsQuota(window: QuotaWindow | null, incomingBytes: number): void {
  if (window === null) return;
  if (window.usedBytes + incomingBytes > window.limitBytes) {
    throw new StorageQuotaExceededError(window.usedBytes, window.limitBytes);
  }
}

/**
 * Refuse, before any upstream call, a caller whose storage is already full.
 *
 * The size of what a generation will produce is not known until it arrives, so this only
 * asks for one byte of room. It is what keeps an account at its cap from paying for a
 * generation it then cannot keep (the store-time check still judges the real size).
 *
 * @throws StorageQuotaExceededError carrying the used amount and the limit.
 */
export function assertCallerHasStorageRoom(caller: MediaCaller, now: number): void {
  const owner: AssetOwner = {
    userId: caller.userId,
    apiKeyId: caller.apiKeyId,
    isAdmin: caller.isAdmin,
  };
  assertFitsQuota(readQuotaWindow(owner, now), 1);
}

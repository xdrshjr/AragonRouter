/**
 * Admission of one media call: access gate, quota reservation, concurrency slot.
 *
 * `authorizeCapabilityAccess` returns a verdict; the gateway paths want a thrown, typed error
 * instead, so a refusal reaches the client through the same error table as every other failure
 * (`respondToMediaError`) and no route ever maps a denial on its own (lesson L-3).
 */

import { DENIAL_SPECS, authorizeCapabilityAccess } from '../access';
import { CapabilityRequestError, MediaError, StorageQuotaExceededError } from '../errors';
import { releaseQuota, type QuotaReservation } from '../quota';
import type {
  CapabilityFailure,
  CapabilityId,
  CapabilityKind,
  DenialReason,
  MediaCaller,
} from '../types';

/** Client-facing wording of each refusal; neutral, never naming an upstream. */
const DENIAL_MESSAGES: Readonly<Record<DenialReason, string>> = {
  capability_disabled: 'this capability is switched off',
  tier_denied: 'your plan does not include this capability',
  not_configured: 'this capability is not configured yet',
  too_many_inflight: 'too many requests are already running; wait for one to finish',
  too_many_jobs: 'too many jobs are already running; wait for one to finish',
  quota_exceeded: 'the daily quota is used up; it resets at UTC midnight',
};

/**
 * Failures after which the upstream may already be working, and billing, on the call: the
 * caller hung up, or the answer to a paid POST never came (RV-4).
 */
const MAY_BE_BILLED: ReadonlySet<CapabilityFailure> = new Set(['aborted', 'submission_unknown']);

/**
 * Whether a failed call gives its quota unit back.
 *
 * Only a failure that provably started no work does. Refunding after a hang-up would turn
 * "send the request, then disconnect" into a free paid call, so a caller that went away
 * (whatever stage the failure surfaced in, even the download after the upstream finished)
 * and a call whose outcome is unknown keep their unit spent.
 */
export function isRefundableFailure(
  failure: unknown,
  signal?: AbortSignal,
  hasUpstreamDelivered = false,
): boolean {
  if (signal?.aborted) return false;
  // A full account is refused before the upstream is called (that refund is whole). Once the
  // upstream has delivered, the same refusal is the account's own doing and the generation
  // is already paid for: refunding it would let a member at the cap repeat paid calls for free.
  if (hasUpstreamDelivered && failure instanceof StorageQuotaExceededError) return false;
  return !(failure instanceof CapabilityRequestError && MAY_BE_BILLED.has(failure.failure));
}

/**
 * How many of `failures` give a unit back (a batch refunds only those).
 *
 * These are the failures of single items of an admitted batch, which ran after the storage
 * pre-check, so a storage refusal among them came from storing a delivered result.
 */
export function countRefundable(failures: readonly unknown[], signal?: AbortSignal): number {
  return failures.filter((failure) => isRefundableFailure(failure, signal, true)).length;
}

/** What an admitted call holds until it finishes. */
export interface Admission {
  /** Free the concurrency slot. Idempotent. */
  release(): void;
  /** Give quota units back (a failed submission, or the unused part of a batch). */
  refund(units?: number): void;
  /**
   * The units this call has used up so far: what it reserved minus what it handed back, never
   * below 0. This is what the log row records, so it is read after the refunds of a call.
   */
  consumedUnits(): number;
  readonly reservation: QuotaReservation | null;
}

/** How a call is admitted when its own capability's slot rule is not the one it should obey. */
export interface AdmitOptions {
  /** Take this kind's slot instead of the capability's own (ingest counts as `generate`). */
  slot?: CapabilityKind;
}

/**
 * Admit a call or refuse it.
 *
 * The admission keeps its own count of the units rather than reading the reservation: an
 * administrator is exempt from quota (no reservation) yet their calls are still usage.
 *
 * @param units quota units this call will consume (images, `ceil(chars / 1000)`, 1).
 * @throws MediaError with the documented code and `Retry-After` when refused; a refused call
 *   consumed nothing and holds no slot.
 */
export function admit(
  caller: MediaCaller,
  capabilityId: CapabilityId,
  units: number,
  options: AdmitOptions = {},
): Admission {
  const verdict = authorizeCapabilityAccess(caller, capabilityId, { units, slot: options.slot });
  if (!verdict.ok) {
    const spec = DENIAL_SPECS[verdict.reason];
    throw new MediaError(spec.code, DENIAL_MESSAGES[verdict.reason], {
      retryAfterSeconds: verdict.retryAfterSeconds ?? spec.retryAfterSeconds,
    });
  }
  const { reservation } = verdict;
  let refunded = 0;
  return {
    release: verdict.release,
    reservation,
    consumedUnits: () => units - refunded,
    refund: (count) => {
      const held = units - refunded;
      const given = Math.min(count ?? held, held);
      if (given < 1) return;
      refunded += given;
      if (reservation) releaseQuota(reservation, { units: given });
    },
  };
}

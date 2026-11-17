/**
 * Stable error `code` -> Studio copy (spec 7.5 and the six job-level codes).
 *
 * The API answers in English and a code is the only part of an error a client may depend on, so
 * the Studio shows its own sentence per code: what went wrong and what to do next, in the
 * member's language. The sentences are written for a member - they never name an upstream, a
 * credential, a host or a provider, and an operator-only code (a probe, a bulk scope) falls back
 * to a neutral line - which is what keeps the Studio from leaking configuration (AC-28).
 */

import { ApiError } from '@/components/console/api';
import type { JobErrorCode } from '@/components/console/capability-types';
import type { MessageKey, Translate } from '@/i18n/types';

/** The 28 request-level codes of the error table (spec 7.5). */
export type MediaErrorCodeName =
  | 'invalid_request'
  | 'text_too_long'
  | 'invalid_cursor'
  | 'no_credential'
  | 'confirm_required'
  | 'authentication_error'
  | 'capability_disabled'
  | 'tier_denied'
  | 'not_found'
  | 'job_already_finished'
  | 'scope_changed'
  | 'conflict'
  | 'request_too_large'
  | 'asset_too_large'
  | 'storage_quota_exceeded'
  | 'unsupported_media'
  | 'content_rejected'
  | 'quota_exceeded'
  | 'too_many_inflight'
  | 'too_many_jobs'
  | 'upstream_rate_limited'
  | 'probe_throttled'
  | 'upstream_unavailable'
  | 'invalid_provider_response'
  | 'capability_not_configured'
  | 'capability_unavailable'
  | 'egress_unavailable'
  | 'upstream_timeout';

/** Exhaustive on purpose: a code added to the server's table is a compile error here. */
export const MEDIA_ERROR_COPY_KEYS: Readonly<Record<MediaErrorCodeName, MessageKey>> = {
  invalid_request: 'media.error.invalidRequest',
  text_too_long: 'media.error.textTooLong',
  invalid_cursor: 'media.error.invalidCursor',
  no_credential: 'media.error.noCredential',
  confirm_required: 'media.error.confirmRequired',
  authentication_error: 'media.error.authenticationError',
  capability_disabled: 'media.error.capabilityDisabled',
  tier_denied: 'media.error.tierDenied',
  not_found: 'media.error.notFound',
  job_already_finished: 'media.error.jobAlreadyFinished',
  scope_changed: 'media.error.scopeChanged',
  conflict: 'media.error.conflict',
  request_too_large: 'media.error.requestTooLarge',
  asset_too_large: 'media.error.assetTooLarge',
  storage_quota_exceeded: 'media.error.storageQuotaExceeded',
  unsupported_media: 'media.error.unsupportedMedia',
  content_rejected: 'media.error.contentRejected',
  quota_exceeded: 'media.error.quotaExceeded',
  too_many_inflight: 'media.error.tooManyInflight',
  too_many_jobs: 'media.error.tooManyJobs',
  upstream_rate_limited: 'media.error.upstreamRateLimited',
  probe_throttled: 'media.error.probeThrottled',
  upstream_unavailable: 'media.error.upstreamUnavailable',
  invalid_provider_response: 'media.error.invalidProviderResponse',
  capability_not_configured: 'media.error.capabilityNotConfigured',
  capability_unavailable: 'media.error.capabilityUnavailable',
  egress_unavailable: 'media.error.egressUnavailable',
  upstream_timeout: 'media.error.upstreamTimeout',
};

/** The six task-level codes a video job can end with (RV-19). */
export const JOB_ERROR_COPY_KEYS: Readonly<Record<JobErrorCode, MessageKey>> = {
  submission_unknown: 'media.jobError.submissionUnknown',
  upstream_generation_failed: 'media.jobError.upstreamGenerationFailed',
  upstream_task_expired: 'media.jobError.upstreamTaskExpired',
  local_deadline_exceeded: 'media.jobError.localDeadlineExceeded',
  asset_download_failed: 'media.jobError.assetDownloadFailed',
  invalid_provider_response: 'media.jobError.invalidProviderResponse',
};

function isRequestErrorCode(code: string): code is MediaErrorCodeName {
  return Object.prototype.hasOwnProperty.call(MEDIA_ERROR_COPY_KEYS, code);
}

function isJobErrorCode(code: string): code is JobErrorCode {
  return Object.prototype.hasOwnProperty.call(JOB_ERROR_COPY_KEYS, code);
}

/** The sentence for one request-level code; an unknown one gets the neutral line. */
export function describeErrorCode(t: Translate, code: string | null): string {
  if (code !== null && isRequestErrorCode(code)) return t(MEDIA_ERROR_COPY_KEYS[code]);
  return t('media.error.generic');
}

/**
 * The sentence for a failed request.
 *
 * A dead session is announced by the shell, but the form still needs a line, so a 401 maps to
 * the sign-in sentence. A request that never reached the server has no code and says so.
 */
export function describeMediaFailure(t: Translate, error: unknown): string {
  if (!(error instanceof ApiError)) return t('media.error.generic');
  if (error.status === 401) return t(MEDIA_ERROR_COPY_KEYS.authentication_error);
  if (error.kind === 'network') return t('media.error.network');
  return describeErrorCode(t, error.code);
}

/**
 * The sentence for a job that ended badly: the task-level code when it is one of the six, the
 * request-level table for a code that belongs there, else the neutral line.
 */
export function describeJobFailure(t: Translate, code: string | null): string {
  if (code !== null && isJobErrorCode(code)) return t(JOB_ERROR_COPY_KEYS[code]);
  return describeErrorCode(t, code);
}

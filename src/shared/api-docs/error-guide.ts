import type { MessageKey } from '@/i18n/types';

export interface DocError {
  code: string;
  status: number;
  descriptionKey: MessageKey;
}

/** Complete public reference vocabulary, including explicitly identified admin-only errors. */
export const DOC_ERRORS = [
  { code: 'invalid_request', status: 400, descriptionKey: 'docs.error.invalidRequest' },
  { code: 'text_too_long', status: 400, descriptionKey: 'docs.error.textTooLong' },
  { code: 'invalid_cursor', status: 400, descriptionKey: 'docs.error.invalidCursor' },
  { code: 'no_credential', status: 400, descriptionKey: 'docs.error.noCredential' },
  { code: 'confirm_required', status: 400, descriptionKey: 'docs.error.confirmRequired' },
  { code: 'authentication_error', status: 401, descriptionKey: 'docs.error.authentication' },
  { code: 'capability_disabled', status: 403, descriptionKey: 'docs.error.disabled' },
  { code: 'tier_denied', status: 403, descriptionKey: 'docs.error.tier' },
  { code: 'not_found', status: 404, descriptionKey: 'docs.error.notFound' },
  { code: 'job_already_finished', status: 409, descriptionKey: 'docs.error.finished' },
  { code: 'scope_changed', status: 409, descriptionKey: 'docs.error.scope' },
  { code: 'conflict', status: 409, descriptionKey: 'docs.error.conflict' },
  { code: 'request_too_large', status: 413, descriptionKey: 'docs.error.requestLarge' },
  { code: 'asset_too_large', status: 413, descriptionKey: 'docs.error.assetLarge' },
  { code: 'storage_quota_exceeded', status: 413, descriptionKey: 'docs.error.storage' },
  { code: 'unsupported_media', status: 415, descriptionKey: 'docs.error.unsupported' },
  { code: 'content_rejected', status: 422, descriptionKey: 'docs.error.content' },
  { code: 'quota_exceeded', status: 429, descriptionKey: 'docs.error.quota' },
  { code: 'too_many_inflight', status: 429, descriptionKey: 'docs.error.inflight' },
  { code: 'too_many_jobs', status: 429, descriptionKey: 'docs.error.jobs' },
  { code: 'upstream_rate_limited', status: 429, descriptionKey: 'docs.error.rate' },
  { code: 'probe_throttled', status: 429, descriptionKey: 'docs.error.probe' },
  { code: 'upstream_unavailable', status: 502, descriptionKey: 'docs.error.upstream' },
  { code: 'invalid_provider_response', status: 502, descriptionKey: 'docs.error.invalidResponse' },
  { code: 'capability_not_configured', status: 503, descriptionKey: 'docs.error.notConfigured' },
  { code: 'capability_unavailable', status: 503, descriptionKey: 'docs.error.unavailable' },
  { code: 'egress_unavailable', status: 503, descriptionKey: 'docs.error.egress' },
  { code: 'upstream_timeout', status: 504, descriptionKey: 'docs.error.timeout' },
] as const satisfies readonly DocError[];

export const DOC_JOB_ERRORS = [
  { code: 'submission_unknown', descriptionKey: 'docs.job.unknown' },
  { code: 'upstream_generation_failed', descriptionKey: 'docs.job.failed' },
  { code: 'upstream_task_expired', descriptionKey: 'docs.job.expired' },
  { code: 'local_deadline_exceeded', descriptionKey: 'docs.job.deadline' },
  { code: 'asset_download_failed', descriptionKey: 'docs.job.download' },
  { code: 'invalid_provider_response', descriptionKey: 'docs.job.invalid' },
] as const satisfies readonly { code: string; descriptionKey: MessageKey }[];

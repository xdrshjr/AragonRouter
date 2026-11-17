/**
 * Error classes of the media capability plane (spec §5.9, §6.1, §7.5).
 *
 * Every class that can reach a client carries a stable `code` from `MEDIA_ERROR_CODES`;
 * `MEDIA_ERROR_STATUS` maps each code to its HTTP status once, so the routes never decide
 * a status themselves (lesson L-3 / L-4: hand-written maps drift and leak 500s).
 */

import type { CapabilityFailure, MediaErrorCode } from './types';

/** The documented HTTP status of every error code. Exhaustive: a new code needs a row. */
export const MEDIA_ERROR_STATUS: Record<MediaErrorCode, number> = {
  invalid_request: 400,
  text_too_long: 400,
  invalid_cursor: 400,
  no_credential: 400,
  confirm_required: 400,
  authentication_error: 401,
  capability_disabled: 403,
  tier_denied: 403,
  not_found: 404,
  job_already_finished: 409,
  scope_changed: 409,
  conflict: 409,
  request_too_large: 413,
  asset_too_large: 413,
  storage_quota_exceeded: 413,
  unsupported_media: 415,
  content_rejected: 422,
  quota_exceeded: 429,
  too_many_inflight: 429,
  too_many_jobs: 429,
  upstream_rate_limited: 429,
  probe_throttled: 429,
  upstream_unavailable: 502,
  invalid_provider_response: 502,
  capability_not_configured: 503,
  capability_unavailable: 503,
  egress_unavailable: 503,
  upstream_timeout: 504,
};

/** Base of every client-visible media error: a code, a message and an optional retry hint. */
export class MediaError extends Error {
  readonly code: MediaErrorCode;
  /** Seconds a well-behaved client should wait; becomes `Retry-After`. */
  readonly retryAfterSeconds?: number;
  /** Extra fields merged into the error body (`actual` for `scope_changed`). */
  readonly extra?: Readonly<Record<string, unknown>>;

  constructor(
    code: MediaErrorCode,
    message: string,
    options: { retryAfterSeconds?: number; extra?: Record<string, unknown> } = {},
  ) {
    super(message);
    this.name = new.target.name;
    this.code = code;
    this.retryAfterSeconds = options.retryAfterSeconds;
    this.extra = options.extra;
  }

  get status(): number {
    return MEDIA_ERROR_STATUS[this.code];
  }
}

/** A request field is wrong. `code` defaults to `invalid_request`; `field` names it. */
export class MediaValidationError extends MediaError {
  readonly field?: string;

  constructor(message: string, code: MediaErrorCode = 'invalid_request', field?: string) {
    super(code, message);
    this.field = field;
  }
}

/** An adapter could not read a request or an upstream answer. Never carries user content. */
export class AdapterContractError extends Error {
  readonly code: 'invalid_request' | 'invalid_provider_response';
  readonly field?: string;

  constructor(
    code: 'invalid_request' | 'invalid_provider_response',
    message: string,
    field?: string,
  ) {
    super(message);
    this.name = 'AdapterContractError';
    this.code = code;
    this.field = field;
  }
}

/**
 * The orchestrator gave up: the final classified failure of `runAttempts`.
 * `failure` selects the HTTP mapping (§5.9); `message` is already redacted.
 */
export class CapabilityRequestError extends Error {
  readonly failure: CapabilityFailure;
  readonly upstreamStatus: number | null;
  readonly retryAfterMs: number | null;
  /** Upstream calls spent, for the log row. */
  readonly attempts: number;
  /** The upstream instance and credential of the call that failed, when there was one. */
  readonly providerId: string | null;
  readonly credentialId: string | null;

  constructor(
    failure: CapabilityFailure,
    message: string,
    details: {
      upstreamStatus?: number | null;
      retryAfterMs?: number | null;
      attempts?: number;
      providerId?: string | null;
      credentialId?: string | null;
    } = {},
  ) {
    super(message);
    this.name = 'CapabilityRequestError';
    this.failure = failure;
    this.upstreamStatus = details.upstreamStatus ?? null;
    this.retryAfterMs = details.retryAfterMs ?? null;
    this.attempts = details.attempts ?? 0;
    this.providerId = details.providerId ?? null;
    this.credentialId = details.credentialId ?? null;
  }
}

/** A downloaded artifact exceeded `MEDIA_ASSET_MAX_BYTES_MB`. */
export class AssetTooLargeError extends MediaError {
  readonly limitBytes: number;

  constructor(limitBytes: number) {
    const limitMiB = Math.floor(limitBytes / 1048576);
    super('asset_too_large', `the artifact exceeds the ${limitMiB} MiB limit`);
    this.limitBytes = limitBytes;
  }
}

/** The account's cumulative storage would pass `MEDIA_USER_STORAGE_MB` (RV-11). */
export class StorageQuotaExceededError extends MediaError {
  readonly usedBytes: number;
  readonly limitBytes: number;

  constructor(usedBytes: number, limitBytes: number) {
    super(
      'storage_quota_exceeded',
      `storage quota exceeded (${Math.ceil(usedBytes / 1048576)} MiB used of ` +
        `${Math.floor(limitBytes / 1048576)} MiB); delete files you no longer need`,
    );
    this.usedBytes = usedBytes;
    this.limitBytes = limitBytes;
  }
}

/**
 * What a client or a member is told about any failed artifact download: no CDN host (it can
 * name the operator's reseller or an internal proxy), no status line, no socket text.
 */
export const ASSET_DOWNLOAD_CLIENT_MESSAGE =
  'the generated file could not be downloaded from the provider; try again later';

/** Fetching an artifact failed (network, status, truncated body). Maps to 502. */
export class AssetDownloadError extends MediaError {
  /** The operator-facing reason (host, status, socket error); logged, never sent to a client. */
  readonly detail: string;

  constructor(detail: string) {
    super('upstream_unavailable', ASSET_DOWNLOAD_CLIENT_MESSAGE);
    this.detail = detail;
  }
}

/** Sniffed type outside the whitelist, or it contradicts the declared type. Maps to 415. */
export class AssetMimeError extends MediaError {
  constructor(message: string) {
    super('unsupported_media', message);
  }
}

/** Where a rejected URL came from decides who gets blamed (§5.8.1). */
export type UrlSource = 'client' | 'upstream' | 'admin';

/** The SSRF guard refused a URL. A client or admin URL is a 400; an upstream one a 502. */
export class RemoteUrlRejectedError extends MediaError {
  readonly source: UrlSource;
  readonly field?: string;

  constructor(reason: string, source: UrlSource = 'client', field?: string) {
    super(source === 'upstream' ? 'upstream_unavailable' : 'invalid_request', reason);
    this.source = source;
    this.field = field;
  }
}

/** The asset or job does not exist or is not the caller's: one 404, no existence oracle. */
export class MediaAssetNotFoundError extends MediaError {
  constructor(message = 'not found') {
    super('not_found', message);
  }
}

/** Admin-side validation of a capability, an upstream, a credential or a quota. */
export class ProviderValidationError extends MediaError {
  readonly field?: string;

  constructor(message: string, field?: string, code: MediaErrorCode = 'invalid_request') {
    super(code, message);
    this.field = field;
  }
}

export class CapabilityNotFoundError extends MediaError {
  constructor(message = 'not found') {
    super('not_found', message);
  }
}

/** A name that is already taken inside its capability. */
export class CapabilityConflictError extends MediaError {
  constructor(message: string) {
    super('conflict', message);
  }
}

/** A bulk action's `scope` no longer matches what the admin confirmed. */
export class CapabilityScopeChangedError extends MediaError {
  readonly actual: number;

  constructor(actual: number) {
    super('scope_changed', 'the selection changed while you were confirming; review it again', {
      extra: { actual },
    });
    this.actual = actual;
  }
}

/** The probe throttle fired for this credential. */
export class ProbeThrottledError extends MediaError {
  constructor(retryAfterSeconds: number) {
    super('probe_throttled', 'this credential was tested a moment ago; wait before testing again', {
      retryAfterSeconds,
    });
  }
}

/** A billed live test without `confirmBilled: true`. */
export class ConfirmRequiredError extends MediaError {
  constructor() {
    super('confirm_required', 'this test makes a real, billed upstream call; confirm it first');
  }
}

/** A test was asked for but the upstream has no credential to test with. */
export class NoCredentialError extends MediaError {
  constructor() {
    super('no_credential', 'this upstream has no credential to test with; add one first');
  }
}

/** Cancel on a job that already reached a terminal state. */
export class JobAlreadyFinishedError extends MediaError {
  constructor() {
    super('job_already_finished', 'the job already finished');
  }
}

/**
 * The one place a media call is written to `request_logs` (spec §5.13).
 *
 * A media row differs from a relay row in four ways, and keeping the writer here is what
 * keeps them that way: `protocol` is `media`, token columns are NULL (a picture has no
 * token count, and `0` would drag averages), `model` is the real upstream model, and the
 * capability / upstream / job / asset / account columns are filled in. An asynchronous
 * capability logs once, at submission; its terminal state lives in `media_jobs`.
 */

import { EgressError } from '@/lib/egress/types';
import { insertRequestLog } from '@/lib/logs';
import { failureToHttp } from './classify';
import { AdapterContractError, CapabilityRequestError, MediaError } from './errors';
import type { CapabilityFailure, MediaCaller } from './types';

export interface MediaLogEntry {
  /** The real request path, e.g. `/api/v1/media/images/generations`. */
  path: string;
  capability: string;
  caller: Pick<MediaCaller, 'userId' | 'apiKeyId'>;
  status: number;
  latencyMs: number;
  /** Real upstream model name; `null` for searches. */
  model?: string | null;
  /** Upstream instance name (operator-facing, never shown to members). */
  upstream?: string | null;
  providerId?: string | null;
  credentialId?: string | null;
  jobId?: string | null;
  assetId?: string | null;
  /** Stable error token (`tier_denied`, `stream_truncated`, a failure code); `null` on success. */
  error?: string | null;
  /**
   * The operator sentence behind `error` (`no HTTP answer: fetch failed: connect ETIMEDOUT
   * <ip>:443`). Kept apart from `error` so that column stays an enumerable code.
   */
  errorDetail?: string | null;
  /**
   * Quota units the call finally consumed (`Admission.consumedUnits()`): 0 for a refused or
   * refunded call. `null` for a call that is not metered, e.g. an administrator's live test.
   */
  units?: number | null;
  /** True only for a streamed TTS response. */
  stream?: boolean;
  /** Upstream provider attempts / credential attempts / node attempts of this call. */
  attempts?: number | null;
  credentialAttempts?: number | null;
  egress?: {
    airportId: string | null;
    nodeId: string | null;
    nodeName: string | null;
    attempts: number | null;
  } | null;
  /** Test seam. */
  now?: number;
}

/**
 * Write one media log row. Never throws: a log failure must not turn a delivered image
 * into an error, exactly like the relay's `persistLog`.
 */
export function logMediaRequest(entry: MediaLogEntry): string | null {
  try {
    return insertRequestLog({
      protocol: 'media',
      path: entry.path,
      model: entry.model ?? null,
      upstream: entry.upstream ?? null,
      status: entry.status,
      latencyMs: entry.latencyMs,
      inputTokens: null,
      outputTokens: null,
      apiKeyId: entry.caller.apiKeyId,
      error: entry.error ?? null,
      errorDetail: entry.errorDetail ?? null,
      stream: entry.stream === true,
      attempts: entry.attempts ?? undefined,
      credentialId: entry.credentialId ?? null,
      credentialAttempts: entry.credentialAttempts ?? null,
      egressAirportId: entry.egress?.airportId ?? null,
      egressNodeId: entry.egress?.nodeId ?? null,
      egressNodeName: entry.egress?.nodeName ?? null,
      egressAttempts: entry.egress?.attempts ?? null,
      capability: entry.capability,
      capabilityProviderId: entry.providerId ?? null,
      jobId: entry.jobId ?? null,
      assetId: entry.assetId ?? null,
      userId: entry.caller.userId,
      capabilityUnits: entry.units ?? null,
      createdAt: entry.now,
    });
  } catch (error) {
    console.error('[media] unable to persist request log:', error);
    return null;
  }
}

const OPERATOR_PROBLEM_MESSAGE = 'this capability is temporarily unavailable; try again later';

/** What every surface says when the egress plan of an upstream is exhausted. */
export const EGRESS_UNAVAILABLE_MESSAGE = 'the egress route for this capability is unavailable';

/**
 * What a client is told about each classified failure.
 *
 * `CapabilityRequestError.message` is written for the operator's log: it names the HTTP
 * status, whether the key was rejected or the wallet is empty, and quotes a preview of the
 * upstream's body. A client gets none of that (spec §5.9: operator problems all read as one
 * neutral `capability_unavailable`; §5.14: the upstream's body is not echoed back). This is
 * the one table every surface words a failure from - the whole-request error of the routes
 * and the per-entry `errors[]` of a partly successful batch. Exhaustive, so a new failure
 * kind cannot reach a client without a sentence of its own.
 */
export const CLIENT_FAILURE_MESSAGES: Readonly<Record<CapabilityFailure, string>> = {
  invalid_request: 'the provider refused the request as invalid; check the parameters',
  content_rejected: 'the content was refused by the provider moderation; change the prompt',
  rate_limited: 'the provider is rate limited right now; try again later',
  invalid_credentials: OPERATOR_PROBLEM_MESSAGE,
  quota_exhausted: OPERATOR_PROBLEM_MESSAGE,
  not_entitled: OPERATOR_PROBLEM_MESSAGE,
  upstream_misconfigured: OPERATOR_PROBLEM_MESSAGE,
  upstream_error: 'the provider failed; try again later',
  timeout: 'the provider did not answer in time; try again later',
  unreachable: 'the provider could not be reached; try again later',
  submission_unknown:
    'the request may or may not have reached the provider; check before retrying',
  invalid_provider_response: 'the provider returned an answer that could not be used',
  aborted: 'the request was cancelled',
};

/**
 * The documented error code of §7.5 and the neutral wording for a failure that is reported
 * inside a successful answer (the `errors[]` of a partly successful batch). The log keeps
 * the operator-facing reason; see `failureLogFields`.
 */
export function failureClientFields(error: unknown): { code: string; message: string } {
  if (error instanceof MediaError) return { code: error.code, message: error.message };
  if (error instanceof CapabilityRequestError) {
    return {
      code: failureToHttp(error.failure).code,
      message: CLIENT_FAILURE_MESSAGES[error.failure],
    };
  }
  if (error instanceof EgressError) {
    return { code: 'egress_unavailable', message: EGRESS_UNAVAILABLE_MESSAGE };
  }
  if (error instanceof AdapterContractError) return { code: error.code, message: error.message };
  return { code: 'internal_error', message: 'internal server error' };
}

/**
 * The `status` and `error` columns a failed call is logged with.
 *
 * Operator-facing detail goes in `error` (the classified failure, e.g. `quota_exhausted`),
 * while `status` is what the client was actually sent, so the log and the wire agree.
 */
export function failureLogFields(error: unknown): { status: number; error: string } {
  if (error instanceof MediaError) return { status: error.status, error: error.code };
  if (error instanceof CapabilityRequestError) {
    return { status: failureToHttp(error.failure).status, error: error.failure };
  }
  if (error instanceof EgressError) return { status: 503, error: 'egress_unavailable' };
  if (error instanceof AdapterContractError) {
    return { status: error.code === 'invalid_request' ? 400 : 502, error: error.code };
  }
  return { status: 500, error: 'internal_error' };
}

/**
 * The `error_detail` column of a failed row: the operator sentence behind the stable `error`
 * code.
 *
 * The discriminating bit is the prefix: `no HTTP answer` means the call died in the transport
 * (nothing reached the upstream, so nothing was billed), while `HTTP 502` means the upstream
 * itself refused. Telling those two apart from the log used to need a probe on the host.
 */
export function failureDetailField(error: unknown): string | null {
  if (!(error instanceof CapabilityRequestError)) return null;
  // An answered call already leads with `HTTP <status>:` (the classifier words it that way); a
  // call that never got one gets the prefix that matters: nothing reached the upstream.
  return error.upstreamStatus === null ? `no HTTP answer: ${error.message}` : error.message;
}

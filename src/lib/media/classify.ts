/**
 * Classifier of one upstream answer (spec §5.9): which failure it is, who must act next
 * and what it means for the credential that was used.
 *
 * Pure: no database, no clock of its own (`now` is an input), no secrets. The orchestrator
 * passes the verdict straight to `bookCapabilityOutcome`, so `verdict.kind` uses the same
 * `CredentialOutcomeKind` vocabulary as the LLM pool and the booking rules stay shared.
 *
 * The one rule that is easy to get wrong is RV-4: a paid, non-idempotent POST whose answer
 * is a gateway error (502 / 504) or whose connection died after it may have been sent cannot
 * be proven to have left the upstream idle. Retrying it on another key or upstream could
 * bill twice, so it ends as `submission_unknown` and nothing is booked against the key.
 *
 * One upstream breaks the "status tells the story" assumption: Volcano TTS answers HTTP 200
 * and reports a refusal (voice not licensed, bad key, no balance) as a failure frame inside
 * the NDJSON body, so for that preset a 2xx body is read before it is called a success.
 */

import { findSpeechFailure } from './adapters/ndjson';
import { MEDIA_ERROR_STATUS } from './errors';
import type { CapabilityFailure, MediaErrorCode, RetryKind } from './types';
import {
  isBadKeyProblem,
  isQuotaOrBillingProblem,
  parseRetryAfterMs,
  type CredentialOutcomeKind,
  type CredentialVerdict,
} from '@/lib/provider-credentials/health';
import { redactPreview } from '@/lib/upstream';

/** Longest body prefix the classifier reads; the caller already caps it. */
const BODY_PEEK_LIMIT = 8 * 1024;
/** Longest upstream excerpt copied into a message. */
const PREVIEW_LIMIT = 160;

/** Join a branch array into one case-insensitive alternation, each branch grouped. */
function joinBranches(branches: readonly RegExp[]): RegExp {
  return new RegExp(branches.map((branch) => `(?:${branch.source})`).join('|'), 'i');
}

/**
 * Wording of "this account may not use this model / voice": 400 / 403 / 404 bodies only.
 * Every quantifier is bounded so a hostile 8 KiB body cannot make the match backtrack.
 * Exported so `classify.test.ts` pins each branch against a sample body.
 */
export const NOT_ENTITLED_BRANCHES: readonly RegExp[] = [
  /not activated/i,
  /not[_ ]entitled/i,
  /permission/i,
  /does not exist or you do not have access/i,
  /model[_ ]?not[_ ]?open/i,
  /not granted/i,
  /mismatch\w*[^\n]{0,40}speaker/i,
  /(?:voice|speaker)[^\n]{0,40}(?:unavailable|not available|not found)/i,
  /未开通|未激活|没有权限|无权限/,
  /grant not found/i,
  /not licen[sc]ed/i,
];

/**
 * Wording of a failure frame that reports a bad key, beyond what the shared
 * `isBadKeyProblem` already knows. Frames of one product only (Volcano TTS).
 */
export const SPEECH_AUTH_BRANCHES: readonly RegExp[] = [
  /unauthori[sz]ed/i,
  /invalid[^\n]{0,20}(?:api[ _-]?key|token|credential)/i,
  /authenticat\w*[^\n]{0,20}(?:fail|invalid|error)/i,
  /鉴权|认证失败|密钥无效|令牌无效/,
];

/**
 * Wording of a failure frame that reports a transient limit (Volcano's "quota exceeded for
 * types: concurrency" must not read as an empty wallet, which would cool the key for
 * 30 minutes). Checked before the balance wording.
 */
export const SPEECH_THROTTLE_BRANCHES: readonly RegExp[] = [
  /concurren/i,
  /rate[ _-]?limit|too many requests/i,
];

/**
 * Wording of an upstream content-moderation refusal: 400 / 422 bodies only. A different
 * prompt is the remedy, so it must not be reported as a broken request or a bad key.
 */
export const MODERATION_BRANCHES: readonly RegExp[] = [
  /sensitive/i,
  /moderation/i,
  /content[_ ]policy/i,
  /违规/,
  /敏感/,
];

const NOT_ENTITLED_PATTERN = joinBranches(NOT_ENTITLED_BRANCHES);
const MODERATION_PATTERN = joinBranches(MODERATION_BRANCHES);
const SPEECH_AUTH_PATTERN = joinBranches(SPEECH_AUTH_BRANCHES);
const SPEECH_THROTTLE_PATTERN = joinBranches(SPEECH_THROTTLE_BRANCHES);

/** What the answer means; `retryAfterMs` and the message are added by the caller. */
interface Rule {
  failure: CapabilityFailure | null;
  retry: RetryKind;
  kind: CredentialOutcomeKind;
  /** What the message quotes instead of the raw body (the failure frame of a 2xx). */
  detail?: string;
}

const OK_RULE: Rule = { failure: null, retry: 'none', kind: 'ok' };
const INVALID_REQUEST: Rule = { failure: 'invalid_request', retry: 'none', kind: 'request' };
const CONTENT_REJECTED: Rule = { failure: 'content_rejected', retry: 'none', kind: 'request' };
const NOT_ENTITLED: Rule = {
  failure: 'not_entitled',
  retry: 'credential',
  kind: 'model_denied',
};
const INVALID_CREDENTIALS: Rule = {
  failure: 'invalid_credentials',
  retry: 'credential',
  kind: 'invalid',
};
const QUOTA_EXHAUSTED: Rule = {
  failure: 'quota_exhausted',
  retry: 'credential',
  kind: 'exhausted',
};
const RATE_LIMITED: Rule = { failure: 'rate_limited', retry: 'credential', kind: 'rate_limited' };
const MISCONFIGURED: Rule = { failure: 'upstream_misconfigured', retry: 'none', kind: 'request' };
/**
 * A task lookup that found nothing: the task may live under another key of the same upstream,
 * so the next credential gets a turn. Nothing is booked - the key did nothing wrong.
 */
const TASK_NOT_FOUND: Rule = {
  failure: 'upstream_misconfigured',
  retry: 'credential',
  kind: 'request',
};
const TIMEOUT: Rule = { failure: 'timeout', retry: 'provider', kind: 'error' };
const UPSTREAM_ERROR: Rule = { failure: 'upstream_error', retry: 'provider', kind: 'error' };
/** Nothing is known about the key, so nothing is booked (`aborted` is a no-op outcome). */
const SUBMISSION_UNKNOWN: Rule = { failure: 'submission_unknown', retry: 'none', kind: 'aborted' };
const INVALID_PROVIDER_RESPONSE: Rule = {
  failure: 'invalid_provider_response',
  retry: 'none',
  kind: 'aborted',
};

/** Statuses whose body may say the account is out of money. */
const BALANCE_BODY_STATUSES: ReadonlySet<number> = new Set([400, 403, 429]);
/** Statuses whose body may say the account is not entitled to the model. */
const ENTITLEMENT_BODY_STATUSES: ReadonlySet<number> = new Set([400, 403, 404]);
/** Statuses whose body may say the prompt was refused by moderation. */
const MODERATION_BODY_STATUSES: ReadonlySet<number> = new Set([400, 422]);
/**
 * Gateway-layer statuses: the middle box did not hear back, the upstream may have started.
 * 520 / 522 / 524 are Cloudflare's "unknown origin error" / "connection timed out" / "origin
 * did not reply in time". This widens spec §5.9 / RV-4, which names only 502 and 504; 521 and
 * 523 (origin provably down or unreachable) stay plain upstream errors.
 */
const GATEWAY_STATUSES: ReadonlySet<number> = new Set([502, 504, 520, 522, 524]);
/** The product whose HTTP 200 may carry a failure frame instead of audio (spec §4.3). */
const SPEECH_PRESET_ID = 'volcano-tts';

/**
 * Per-product readings of a status that differ from the generic table. Unsplash answers a
 * rate limit with 403, ARK answers "this account has no access to the model" with 403.
 */
const PRESET_STATUS_RULES: Readonly<Record<string, Readonly<Record<number, Rule>>>> = {
  unsplash: { 403: RATE_LIMITED },
  'ark-seedream': { 403: NOT_ENTITLED },
  'ark-seedance': { 403: NOT_ENTITLED },
};

/** Statuses with one reading regardless of the body. */
const STATUS_RULES: Readonly<Record<number, Rule>> = {
  400: INVALID_REQUEST,
  401: INVALID_CREDENTIALS,
  403: INVALID_CREDENTIALS,
  404: MISCONFIGURED,
  408: TIMEOUT,
  422: INVALID_REQUEST,
  425: TIMEOUT,
  429: RATE_LIMITED,
};

/** Everything a rule may look at. */
interface HttpAnswer {
  presetId: string;
  status: number;
  body: string;
  idempotent: boolean;
  /** The call asks about an existing task (a poll), so a 404 means "not under this key". */
  pollsTask: boolean;
}

type HttpRule = (answer: HttpAnswer) => Rule | null;

function isSuccessStatus(status: number): boolean {
  return status >= 200 && status < 300;
}

function taskLookupRule(answer: HttpAnswer): Rule | null {
  return answer.pollsTask && answer.status === 404 ? TASK_NOT_FOUND : null;
}

function balanceRule(answer: HttpAnswer): Rule | null {
  if (answer.status === 402) return QUOTA_EXHAUSTED;
  const mayCarryBalanceBody = BALANCE_BODY_STATUSES.has(answer.status);
  return mayCarryBalanceBody && isQuotaOrBillingProblem(answer.body) ? QUOTA_EXHAUSTED : null;
}

function presetRule(answer: HttpAnswer): Rule | null {
  return PRESET_STATUS_RULES[answer.presetId]?.[answer.status] ?? null;
}

function entitlementRule(answer: HttpAnswer): Rule | null {
  const mayCarryEntitlementBody = ENTITLEMENT_BODY_STATUSES.has(answer.status);
  return mayCarryEntitlementBody && NOT_ENTITLED_PATTERN.test(answer.body) ? NOT_ENTITLED : null;
}

function moderationRule(answer: HttpAnswer): Rule | null {
  const mayCarryModerationBody = MODERATION_BODY_STATUSES.has(answer.status);
  return mayCarryModerationBody && MODERATION_PATTERN.test(answer.body) ? CONTENT_REJECTED : null;
}

function statusRule(answer: HttpAnswer): Rule | null {
  return STATUS_RULES[answer.status] ?? null;
}

/**
 * 5xx: the upstream refused (500 / 503) or a middle box failed (502 / 504). A middle-box
 * failure on a paid, non-idempotent POST is `submission_unknown` (RV-4).
 */
function serverErrorRule(answer: HttpAnswer): Rule | null {
  if (answer.status < 500 || answer.status > 599) return null;
  if (!answer.idempotent && GATEWAY_STATUSES.has(answer.status)) return SUBMISSION_UNKNOWN;
  return UPSTREAM_ERROR;
}

/**
 * What is left once the table is exhausted. A redirect means the configured base URL is
 * wrong; any other 4xx is the request's fault; a status outside 100-599 is not HTTP at all.
 */
function leftoverRule(answer: HttpAnswer): Rule {
  if (answer.status >= 300 && answer.status < 400) return MISCONFIGURED;
  if (answer.status >= 400 && answer.status < 500) return INVALID_REQUEST;
  return UPSTREAM_ERROR;
}

/**
 * Order is the precedence: an empty wallet beats a per-product reading, which beats the
 * body features, which beat the bare status. So an ARK 403 whose body says the account is
 * overdue is `quota_exhausted`, and a 400 that mentions moderation is `content_rejected`.
 */
const HTTP_RULES: readonly HttpRule[] = [
  taskLookupRule,
  balanceRule,
  presetRule,
  entitlementRule,
  moderationRule,
  statusRule,
  serverErrorRule,
];

function isBadSpeechKey(message: string): boolean {
  return isBadKeyProblem(message) || SPEECH_AUTH_PATTERN.test(message);
}

/** How a failure frame's own wording reads, in precedence order. */
const SPEECH_FAILURE_RULES: ReadonlyArray<readonly [(message: string) => boolean, Rule]> = [
  [(message) => SPEECH_THROTTLE_PATTERN.test(message), RATE_LIMITED],
  [isQuotaOrBillingProblem, QUOTA_EXHAUSTED],
  [(message) => NOT_ENTITLED_PATTERN.test(message), NOT_ENTITLED],
  [isBadSpeechKey, INVALID_CREDENTIALS],
];

/**
 * A 2xx is a success, except that Volcano TTS may open its NDJSON body with a failure frame.
 * Any frame whose wording matches no branch is an unusable answer: not retried, not booked.
 */
function classifySuccess(answer: HttpAnswer): Rule {
  if (answer.presetId !== SPEECH_PRESET_ID) return OK_RULE;
  const failure = findSpeechFailure(answer.body);
  if (!failure) return OK_RULE;
  const match = SPEECH_FAILURE_RULES.find(([matches]) => matches(failure.message));
  const rule = match ? match[1] : INVALID_PROVIDER_RESPONSE;
  return { ...rule, detail: `frame code ${failure.code}: ${failure.message}` };
}

function classifyHttpAnswer(answer: HttpAnswer): Rule {
  if (isSuccessStatus(answer.status)) return classifySuccess(answer);
  for (const rule of HTTP_RULES) {
    const hit = rule(answer);
    if (hit) return hit;
  }
  return leftoverRule(answer);
}

/** Why a call produced no HTTP answer. `none` means an answer was received. */
export type NetworkPhase = 'none' | 'not_sent' | 'maybe_sent';

/** One upstream answer (or the lack of one) as the orchestrator saw it. */
export interface ClassifyInput {
  /** Preset id of the upstream, e.g. `unsplash`; selects per-product readings. */
  presetId: string;
  /** HTTP status; `0` when no answer was received. */
  status: number;
  /** First bytes of the body (the caller caps it at 8 KiB). */
  bodyPeek: string;
  retryAfter: string | null;
  /** Defaults to `none`. */
  networkPhase?: NetworkPhase;
  /** True for reads (search, poll); false for the paid POSTs. */
  idempotent: boolean;
  now: number;
  /** A network failure that provably never sent: another node of the plan may still work. */
  hasOtherNodes?: boolean;
  /** The call asks about an existing task (a poll): a 404 then tries the next credential. */
  pollsTask?: boolean;
}

/** What the classifier decided: the failure, who acts next and what to book. */
export interface CapabilityClassification {
  /** `null` for a 2xx. */
  failure: CapabilityFailure | null;
  retry: RetryKind;
  kind: CredentialOutcomeKind;
  /** Ready for `bookCapabilityOutcome`. */
  verdict: CredentialVerdict;
  /** Parsed `Retry-After`, only for `rate_limited`. */
  retryAfterMs: number | null;
  /** Operator-facing one-liner; the caller still redacts the credential it used. */
  message: string;
}

/**
 * A call that produced no HTTP answer. Provably never sent: nothing happened upstream, the
 * node or the upstream is at fault. Maybe sent: a read can simply be asked again, a paid
 * POST must not be (RV-4).
 */
function classifyNetworkError(input: ClassifyInput): Rule {
  if (input.networkPhase === 'not_sent') {
    const retry: RetryKind = input.hasOtherNodes ? 'node' : 'provider';
    return { failure: 'unreachable', retry, kind: 'aborted' };
  }
  return input.idempotent ? TIMEOUT : SUBMISSION_UNKNOWN;
}

const FAILURE_PHRASES: Record<CapabilityFailure, string> = {
  invalid_request: 'the upstream rejected the request',
  content_rejected: 'the upstream moderation refused the content',
  rate_limited: 'the upstream rate limit was hit',
  invalid_credentials: 'the upstream rejected the credential',
  quota_exhausted: 'the upstream account is out of balance or quota',
  not_entitled: 'the credential is not entitled to this model or voice',
  upstream_misconfigured: 'the configured upstream endpoint does not answer as expected',
  upstream_error: 'the upstream failed',
  timeout: 'the upstream did not answer in time',
  unreachable: 'the upstream could not be reached',
  submission_unknown: 'the request may or may not have reached the upstream',
  invalid_provider_response: 'the upstream answered with an unusable payload',
  aborted: 'the caller went away',
};

function hasHttpAnswer(input: ClassifyInput): boolean {
  return input.networkPhase === undefined || input.networkPhase === 'none';
}

function describeAnswer(input: ClassifyInput, rule: Rule): string {
  if (rule.failure === null) return '';
  const phrase = FAILURE_PHRASES[rule.failure];
  if (!hasHttpAnswer(input)) return phrase;
  const preview = redactPreview(rule.detail ?? input.bodyPeek, [], PREVIEW_LIMIT);
  const lead = `HTTP ${input.status}: ${phrase}`;
  return preview ? `${lead} (${preview})` : lead;
}

/**
 * Classify one upstream answer.
 *
 * @param input the status (0 when the call produced no answer), a body prefix, the
 *   `Retry-After` header, the network phase and whether the request may be repeated.
 * @returns the failure (`null` for a 2xx), who retries, the credential verdict and a message.
 */
export function classifyCapabilityOutcome(input: ClassifyInput): CapabilityClassification {
  const hasAnswer = hasHttpAnswer(input);
  const rule = hasAnswer
    ? classifyHttpAnswer({
        presetId: input.presetId,
        status: input.status,
        body: input.bodyPeek.slice(0, BODY_PEEK_LIMIT),
        idempotent: input.idempotent,
        pollsTask: input.pollsTask === true,
      })
    : classifyNetworkError(input);
  const retryAfterMs =
    rule.failure === 'rate_limited' ? parseRetryAfterMs(input.retryAfter, input.now) : null;
  const message = describeAnswer(input, rule);
  const verdict: CredentialVerdict = {
    kind: rule.kind,
    status: hasAnswer ? input.status : null,
    message: message || null,
    retryAfterMs,
  };
  const { failure, retry, kind } = rule;
  return { failure, retry, kind, verdict, retryAfterMs, message };
}

/** The HTTP answer a client gets for a final failure. */
export interface FailureHttp {
  status: number;
  code: MediaErrorCode;
}

function httpFor(code: MediaErrorCode): FailureHttp {
  return { status: MEDIA_ERROR_STATUS[code], code };
}

/**
 * "Failure to HTTP" table of §5.9. Exhaustive: a new `CapabilityFailure` without a row is a
 * compile error (lessons L-3 / L-4). Operator problems (bad key, empty wallet, no entitlement,
 * wrong endpoint) all read as one neutral `capability_unavailable` to the client; the
 * detailed reason lives in the admin log. `aborted` is never delivered (the client is gone);
 * it takes the generic upstream row only to keep the table total.
 */
export const FAILURE_HTTP: Readonly<Record<CapabilityFailure, FailureHttp>> = {
  invalid_request: httpFor('invalid_request'),
  content_rejected: httpFor('content_rejected'),
  rate_limited: httpFor('upstream_rate_limited'),
  invalid_credentials: httpFor('capability_unavailable'),
  quota_exhausted: httpFor('capability_unavailable'),
  not_entitled: httpFor('capability_unavailable'),
  upstream_misconfigured: httpFor('capability_unavailable'),
  upstream_error: httpFor('upstream_unavailable'),
  timeout: httpFor('upstream_timeout'),
  unreachable: httpFor('upstream_unavailable'),
  submission_unknown: httpFor('upstream_unavailable'),
  invalid_provider_response: httpFor('invalid_provider_response'),
  aborted: httpFor('upstream_unavailable'),
};

/** Map a final failure to the status and error code the client sees. */
export function failureToHttp(failure: CapabilityFailure): FailureHttp {
  return FAILURE_HTTP[failure];
}

/**
 * Which sentence each enum value of the capability console says.
 *
 * One table per enum, each typed `Record<EnumUnion, MessageKey>`, so a value added to a union
 * without copy is a compile error and a key that no table names is a dead key the coverage
 * test reports. Every key is spelled out as a literal: the dead-copy scan greps for them.
 *
 * Nothing here is display text itself; the functions at the bottom only join keys, counts and
 * the clock-free helpers of `capability-state.ts` into sentences.
 */

import { ApiError, describeApiFailure } from '@/components/console/api';
import { localizeApiError } from '@/components/console/api-error-copy';
import { formatLatency } from '@/components/console/format';
import { formatRelativeIn } from '@/components/console/time-copy';
import type {
  AssetKind,
  AssetOrigin,
  CapabilityId,
  CapabilityKind,
  CredentialState,
  JobErrorCode,
  JobPhase,
  JobStatus,
  KeyStrategyName,
  MediaErrorCode,
  ProbeOutcome,
  ProbeSummaryDto,
  QuotaUnit,
  ReadinessState,
  UserTier,
} from '@/components/console/capability-types';
import type {
  ChecklistStepId,
  CredentialFilter,
  DrawerSection,
  NextActionKind,
  ParamProblem,
  PoolSegmentId,
  ReadinessReason,
  SpanBucket,
  TabId,
} from '@/components/console/capabilities/capability-state';
import type { FormProblem } from '@/components/console/capabilities/credential-form';
import type { DraftProblem } from '@/components/console/capabilities/provider-form';
import { formatElapsed } from '@/components/console/capabilities/capability-state';
import type { Locale, MessageKey, Translate } from '@/i18n/types';

export const KIND_KEYS: Readonly<Record<CapabilityKind, MessageKey>> = {
  generate: 'capability.kind.generate',
  async: 'capability.kind.async',
  stream: 'capability.kind.stream',
  search: 'capability.kind.search',
};

export const UNIT_KEYS: Readonly<Record<QuotaUnit, MessageKey>> = {
  image: 'capability.unit.image',
  video: 'capability.unit.video',
  thousand_chars: 'capability.unit.thousandChars',
  search: 'capability.unit.search',
};

export const TIER_KEYS: Readonly<Record<UserTier, MessageKey>> = {
  basic: 'capability.tier.basic',
  standard: 'capability.tier.standard',
  premium: 'capability.tier.premium',
};

export const TIER_SHORT_KEYS: Readonly<Record<UserTier, MessageKey>> = {
  basic: 'capability.tier.basicShort',
  standard: 'capability.tier.standardShort',
  premium: 'capability.tier.premiumShort',
};

export const READINESS_LABEL_KEYS: Readonly<Record<ReadinessState, MessageKey>> = {
  off: 'capability.readiness.off',
  no_provider: 'capability.readiness.noProvider',
  no_credential: 'capability.readiness.noCredential',
  down: 'capability.readiness.down',
  degraded: 'capability.readiness.degraded',
  ready: 'capability.readiness.ready',
};

export const READINESS_REASON_KEYS: Readonly<Record<ReadinessReason, MessageKey>> = {
  capability_off: 'capability.reason.capabilityOff',
  no_provider: 'capability.reason.noProvider',
  no_credential: 'capability.reason.noCredential',
  all_credentials_down: 'capability.reason.allCredentialsDown',
  awaiting_recheck: 'capability.reason.awaitingRecheck',
  credentials_unhealthy: 'capability.reason.credentialsUnhealthy',
  last_test_failed: 'capability.reason.lastTestFailed',
  healthy: 'capability.reason.healthy',
};

export const NEXT_ACTION_KEYS: Readonly<Record<NextActionKind, MessageKey>> = {
  enable: 'capability.next.enable',
  addProvider: 'capability.next.addProvider',
  addCredential: 'capability.next.addCredential',
  test: 'capability.next.test',
};

export const CHECKLIST_STEP_KEYS: Readonly<Record<ChecklistStepId, MessageKey>> = {
  switch: 'capability.checklist.switch',
  provider: 'capability.checklist.provider',
  credential: 'capability.checklist.credential',
};

export const POOL_SEGMENT_KEYS: Readonly<Record<PoolSegmentId, MessageKey>> = {
  available: 'capability.pool.available',
  cooling: 'capability.pool.cooling',
  failed: 'capability.pool.failed',
  disabled: 'capability.pool.disabled',
  expired: 'capability.pool.expired',
};

/** The three lines a probe outcome carries: the badge, what it means, what to do next. */
export interface ProbeCopyKeys {
  label: MessageKey;
  diagnosis: MessageKey;
  next: MessageKey;
}

export const PROBE_KEYS: Readonly<Record<ProbeOutcome, ProbeCopyKeys>> = {
  ok: {
    label: 'capability.probe.ok',
    diagnosis: 'capability.probe.okDiagnosis',
    next: 'capability.probe.okNext',
  },
  invalid_credentials: {
    label: 'capability.probe.invalidCredentials',
    diagnosis: 'capability.probe.invalidCredentialsDiagnosis',
    next: 'capability.probe.invalidCredentialsNext',
  },
  not_entitled: {
    label: 'capability.probe.notEntitled',
    diagnosis: 'capability.probe.notEntitledDiagnosis',
    next: 'capability.probe.notEntitledNext',
  },
  rate_limited: {
    label: 'capability.probe.rateLimited',
    diagnosis: 'capability.probe.rateLimitedDiagnosis',
    next: 'capability.probe.rateLimitedNext',
  },
  unreachable: {
    label: 'capability.probe.unreachable',
    diagnosis: 'capability.probe.unreachableDiagnosis',
    next: 'capability.probe.unreachableNext',
  },
  upstream_error: {
    label: 'capability.probe.upstreamError',
    diagnosis: 'capability.probe.upstreamErrorDiagnosis',
    next: 'capability.probe.upstreamErrorNext',
  },
  unverifiable: {
    label: 'capability.probe.unverifiable',
    diagnosis: 'capability.probe.unverifiableDiagnosis',
    next: 'capability.probe.unverifiableNext',
  },
};

export const CREDENTIAL_STATE_KEYS: Readonly<Record<CredentialState, MessageKey>> = {
  available: 'capability.credential.stateAvailable',
  cooling: 'capability.credential.stateCooling',
  invalid: 'capability.credential.stateInvalid',
  exhausted: 'capability.credential.stateExhausted',
  disabled: 'capability.credential.stateDisabled',
  expired: 'capability.credential.stateExpired',
};

export const CREDENTIAL_FILTER_KEYS: Readonly<Record<CredentialFilter, MessageKey>> = {
  all: 'capability.credential.filterAll',
  available: 'capability.credential.filterAvailable',
  cooling: 'capability.credential.filterCooling',
  failed: 'capability.credential.filterFailed',
  disabled: 'capability.credential.filterDisabled',
  expired: 'capability.credential.filterExpired',
};

export const JOB_STATUS_KEYS: Readonly<Record<JobStatus, MessageKey>> = {
  queued: 'capability.job.statusQueued',
  running: 'capability.job.statusRunning',
  succeeded: 'capability.job.statusSucceeded',
  failed: 'capability.job.statusFailed',
  expired: 'capability.job.statusExpired',
  cancelled: 'capability.job.statusCancelled',
};

export const JOB_PHASE_KEYS: Readonly<Record<JobPhase, MessageKey>> = {
  queued: 'capability.job.phaseQueued',
  generating: 'capability.job.phaseGenerating',
  downloading: 'capability.job.phaseDownloading',
  ready: 'capability.job.phaseReady',
};

export const KEY_STRATEGY_KEYS: Readonly<Record<KeyStrategyName, MessageKey>> = {
  failover: 'capability.strategy.failover',
  'round-robin': 'capability.strategy.roundRobin',
  random: 'capability.strategy.random',
};

export const ASSET_KIND_KEYS: Readonly<Record<AssetKind, MessageKey>> = {
  image: 'capability.asset.kindImage',
  video: 'capability.asset.kindVideo',
  audio: 'capability.asset.kindAudio',
};

export const ASSET_ORIGIN_KEYS: Readonly<Record<AssetOrigin, MessageKey>> = {
  generated: 'capability.asset.originGenerated',
  ingest: 'capability.asset.originIngest',
  admin_test: 'capability.asset.originAdminTest',
};

/** Timeline kinds (`capability_events.kind`); an unknown kind falls back to its raw token. */
export const EVENT_KIND_KEYS: Readonly<Record<string, MessageKey>> = {
  health_changed: 'capability.event.healthChanged',
  credential_added: 'capability.event.credentialAdded',
  credential_updated: 'capability.event.credentialUpdated',
  credential_removed: 'capability.event.credentialRemoved',
  credential_tested: 'capability.event.credentialTested',
  provider_created: 'capability.event.providerCreated',
  provider_updated: 'capability.event.providerUpdated',
  provider_removed: 'capability.event.providerRemoved',
  provider_tested: 'capability.event.providerTested',
  capability_toggled: 'capability.event.capabilityToggled',
  grant_changed: 'capability.event.grantChanged',
  quota_changed: 'capability.event.quotaChanged',
  alert_sent: 'capability.event.alertSent',
  alert_failed: 'capability.event.alertFailed',
};

/** What the live test runs per capability (the fixed minimal samples of spec 5.10). */
export const SAMPLE_KEYS: Readonly<Record<CapabilityId, MessageKey>> = {
  ai_image: 'capability.live.sampleAiImage',
  ai_video: 'capability.live.sampleAiVideo',
  tts: 'capability.live.sampleTts',
  image_search: 'capability.live.sampleImageSearch',
  video_search: 'capability.live.sampleVideoSearch',
  audio_search: 'capability.live.sampleAudioSearch',
};

export const MEDIA_ERROR_KEYS: Readonly<Record<MediaErrorCode, MessageKey>> = {
  invalid_request: 'api.mediaError.invalidRequest',
  text_too_long: 'api.mediaError.textTooLong',
  invalid_cursor: 'api.mediaError.invalidCursor',
  no_credential: 'api.mediaError.noCredential',
  confirm_required: 'api.mediaError.confirmRequired',
  authentication_error: 'api.mediaError.authenticationError',
  capability_disabled: 'api.mediaError.capabilityDisabled',
  tier_denied: 'api.mediaError.tierDenied',
  not_found: 'api.mediaError.notFound',
  job_already_finished: 'api.mediaError.jobAlreadyFinished',
  scope_changed: 'api.mediaError.scopeChanged',
  conflict: 'api.mediaError.conflict',
  request_too_large: 'api.mediaError.requestTooLarge',
  asset_too_large: 'api.mediaError.assetTooLarge',
  storage_quota_exceeded: 'api.mediaError.storageQuotaExceeded',
  unsupported_media: 'api.mediaError.unsupportedMedia',
  content_rejected: 'api.mediaError.contentRejected',
  quota_exceeded: 'api.mediaError.quotaExceeded',
  too_many_inflight: 'api.mediaError.tooManyInflight',
  too_many_jobs: 'api.mediaError.tooManyJobs',
  upstream_rate_limited: 'api.mediaError.upstreamRateLimited',
  probe_throttled: 'api.mediaError.probeThrottled',
  upstream_unavailable: 'api.mediaError.upstreamUnavailable',
  invalid_provider_response: 'api.mediaError.invalidProviderResponse',
  capability_not_configured: 'api.mediaError.capabilityNotConfigured',
  capability_unavailable: 'api.mediaError.capabilityUnavailable',
  egress_unavailable: 'api.mediaError.egressUnavailable',
  upstream_timeout: 'api.mediaError.upstreamTimeout',
};

export const JOB_ERROR_KEYS: Readonly<Record<JobErrorCode, MessageKey>> = {
  submission_unknown: 'api.jobError.submissionUnknown',
  upstream_generation_failed: 'api.jobError.upstreamGenerationFailed',
  upstream_task_expired: 'api.jobError.upstreamTaskExpired',
  local_deadline_exceeded: 'api.jobError.localDeadlineExceeded',
  asset_download_failed: 'api.jobError.assetDownloadFailed',
  invalid_provider_response: 'api.mediaError.invalidProviderResponse',
};

/** Label and hint of a preset field, by the `labelKey` the preset declares. */
export interface ParamCopyKeys {
  label: MessageKey;
  hint: MessageKey;
}

export const PARAM_COPY_KEYS: Readonly<Record<string, ParamCopyKeys>> = {
  defaultModel: {
    label: 'capability.param.defaultModel',
    hint: 'capability.param.defaultModelHint',
  },
  customModel: {
    label: 'capability.param.customModel',
    hint: 'capability.param.customModelHint',
  },
  customProfile: {
    label: 'capability.param.customProfile',
    hint: 'capability.param.customProfileHint',
  },
  resourceId: {
    label: 'capability.param.resourceId',
    hint: 'capability.param.resourceIdHint',
  },
  defaultVoice: {
    label: 'capability.param.defaultVoice',
    hint: 'capability.param.defaultVoiceHint',
  },
};

/** Presets whose probe only proves the key; the model is proven by a live test (spec 5.10). */
const KEY_ONLY_PROBE_PRESETS: ReadonlySet<string> = new Set(['ark-seedream', 'ark-seedance']);

/** True when an `ok` probe of this preset should point the administrator at the live test. */
export function isKeyOnlyProbe(presetId: string): boolean {
  return KEY_ONLY_PROBE_PRESETS.has(presetId);
}

/** The name in the viewer's language; the registry ships both, so no Han lives in a component. */
export function pickLabel(label: { en: string; zh: string }, locale: Locale): string {
  const text = locale === 'zh-CN' ? label.zh : label.en;
  return text.length > 0 ? text : label.en;
}

/** `3 min ago`, `just now`, or `never` for an unset (`0` / `null`) instant. */
export function formatRelativeEpoch(t: Translate, at: number | null, now: number): string {
  if (at === null || at <= 0) return t('common.state.never');
  return formatRelativeIn(t, new Date(at).toISOString(), now);
}

/** `in 2 d`, `in 5 h`, `in 12 min` or `in under a minute`. */
export function describeSpan(t: Translate, bucket: SpanBucket): string {
  if (bucket.kind === 'now') return t('capability.time.soon');
  if (bucket.kind === 'minutes') return t('capability.time.inMinutes', { count: bucket.value });
  if (bucket.kind === 'hours') return t('capability.time.inHours', { count: bucket.value });
  return t('capability.time.inDays', { count: bucket.value });
}

/** `ok - 120 ms - 3 min ago` for the last-probe badge of an upstream. */
export function describeProbeSummary(t: Translate, probe: ProbeSummaryDto, now: number): string {
  const parts = [t(PROBE_KEYS[probe.outcome].label)];
  if (probe.latencyMs !== null) parts.push(formatLatency(probe.latencyMs));
  parts.push(formatRelativeEpoch(t, probe.at, now));
  return parts.join(' · ');
}

/** `Cooling down: 2m 30s left`. */
export function describeCooldownLeft(t: Translate, minutes: number, seconds: number): string {
  const time = formatElapsed((minutes * 60 + seconds) * 1000);
  return t('capability.credential.cooldown', { time });
}

function hasOwn<T extends object>(table: T, key: string): key is Extract<keyof T, string> {
  return Object.prototype.hasOwnProperty.call(table, key);
}

/** The copy key of a media error code, or `null` when the code is not one of the 28. */
export function mediaErrorKey(code: string | null): MessageKey | null {
  return code !== null && hasOwn(MEDIA_ERROR_KEYS, code) ? MEDIA_ERROR_KEYS[code] : null;
}

/** The copy key of a task-level error code, or `null` for an unknown one. */
export function jobErrorKey(code: string | null): MessageKey | null {
  return code !== null && hasOwn(JOB_ERROR_KEYS, code) ? JOB_ERROR_KEYS[code] : null;
}

/**
 * The sentence a failed request is reported with: the cause and the next step.
 *
 * A known `error.code` gets its dictionary copy (a bad field keeps the server's own wording
 * appended, because that names the field); anything else falls back to the server message
 * and finally to `fallbackKey`, so the administrator is never shown a bare "failed".
 */
export function describeFailure(t: Translate, cause: unknown, fallbackKey: MessageKey): string {
  if (!(cause instanceof ApiError)) return t(fallbackKey);
  const key = mediaErrorKey(cause.code);
  if (key !== null) {
    return cause.code === 'invalid_request' ? `${t(key)} ${cause.message}` : t(key);
  }
  if (cause.kind === 'network') return t('capability.error.network');
  if (cause.status === 403 || cause.status === 401) {
    return localizeApiError(t, describeApiFailure(cause));
  }
  return cause.message.trim().length > 0 ? cause.message : t(fallbackKey);
}

export const TAB_KEYS: Readonly<Record<TabId, MessageKey>> = {
  overview: 'capability.tab.overview',
  providers: 'capability.tab.providers',
  jobs: 'capability.tab.jobs',
  quotas: 'capability.tab.quotas',
  assets: 'capability.tab.assets',
  activity: 'capability.tab.activity',
};

export const DRAWER_SECTION_KEYS: Readonly<Record<DrawerSection, MessageKey>> = {
  settings: 'capability.drawer.settings',
  credentials: 'capability.drawer.credentials',
  egress: 'capability.drawer.egress',
  activity: 'capability.drawer.activity',
};

export const FORM_PROBLEM_KEYS: Readonly<Record<FormProblem, MessageKey>> = {
  keyRequired: 'capability.problem.keyRequired',
  pasteRequired: 'capability.problem.pasteRequired',
  labelRequired: 'capability.problem.labelRequired',
  labelTooLong: 'capability.problem.labelTooLong',
  noteTooLong: 'capability.problem.noteTooLong',
  expiryInvalid: 'capability.problem.expiryInvalid',
  rpmInvalid: 'capability.problem.rpmInvalid',
};

export const DRAFT_PROBLEM_KEYS: Readonly<Record<DraftProblem, MessageKey>> = {
  required: 'capability.problem.required',
  tooLong: 'capability.problem.nameTooLong',
  invalidUrl: 'capability.problem.invalidUrl',
  outOfRange: 'capability.problem.outOfRange',
};

export const PARAM_PROBLEM_KEYS: Readonly<Record<ParamProblem, MessageKey>> = {
  required: 'capability.problem.paramRequired',
  format: 'capability.problem.paramFormat',
  choice: 'capability.problem.paramChoice',
};

import { ApiError } from '@/components/console/api';
import type {
  AgentRun,
  CapabilityMode,
  GeneFeedbackKind,
  RunKind,
  RunStatus,
  SignalKind,
} from '@/components/console/agent/agent-types';
import {
  detailCount,
  isTriageRun,
  runTriage,
  type RunCapabilityHint,
  type TriageOutcome,
} from '@/components/console/agent/agent-view';
import { capabilityName } from '@/components/console/media/media-copy';
import type { MessageKey, Translate } from '@/i18n/types';

/**
 * Stable codes -> copy for the member page. Every table is exhaustive over the contract's
 * enumeration (a `Record` keyed by the union), so a code added on the server is a compile
 * error here instead of a raw string on screen.
 */

export const AGENT_ERROR_KEYS: Readonly<Record<string, MessageKey>> = {
  AGENT_VALIDATION: 'agent.error.validation',
  AGENT_SECRET_DETECTED: 'agent.error.secretDetected',
  AGENT_NOT_FOUND: 'agent.error.notFound',
  AGENT_CONFLICT: 'agent.error.conflict',
  AGENT_LIMIT_REACHED: 'agent.error.limitReached',
  AGENT_FAST_UNAVAILABLE: 'agent.error.fastUnavailable',
  AGENT_FAST_FAILED: 'agent.error.fastFailed',
  AGENT_DISABLED: 'agent.error.disabled',
  AGENT_CONFIRM_REQUIRED: 'agent.error.confirmRequired',
};

/** The sentence for a failed request: by code first, then by transport kind. */
export function describeAgentFailure(t: Translate, error: unknown): string {
  if (!(error instanceof ApiError)) return t('agent.error.generic');
  if (error.status === 401) return t('agent.error.unauthorized');
  if (error.kind === 'network') return t('agent.error.network');
  const key = error.code === null ? undefined : AGENT_ERROR_KEYS[error.code];
  return t(key ?? 'agent.error.generic');
}

export const SIGNAL_KEYS: Readonly<Record<SignalKind, MessageKey>> = {
  user_correction: 'agent.inbox.signalCorrection',
  explicit_preference: 'agent.inbox.signalPreference',
  recovery: 'agent.inbox.signalRecovery',
  periodic: 'agent.inbox.signalPeriodic',
  import: 'agent.inbox.signalImport',
};

export const FEEDBACK_KEYS: Readonly<Record<GeneFeedbackKind, MessageKey>> = {
  helped: 'agent.gene.feedbackHelped',
  misleading: 'agent.gene.feedbackMisleading',
  not_applicable: 'agent.gene.feedbackNotApplicable',
  outdated: 'agent.gene.feedbackOutdated',
};

export const RUN_KIND_KEYS: Readonly<Record<RunKind, MessageKey>> = {
  inject: 'agent.activity.kindInject',
  reflection: 'agent.activity.kindReflection',
  learn: 'agent.activity.kindLearn',
  command: 'agent.activity.kindCommand',
  maintenance: 'agent.activity.kindMaintenance',
};

export const RUN_STATUS_KEYS: Readonly<Record<RunStatus, MessageKey>> = {
  ok: 'agent.activity.statusOk',
  advice: 'agent.activity.statusAdvice',
  empty: 'agent.activity.statusEmpty',
  skipped: 'agent.activity.statusSkipped',
  failed: 'agent.activity.statusFailed',
  dropped: 'agent.activity.statusDropped',
  timeout: 'agent.activity.statusTimeout',
  invalid_output: 'agent.activity.statusInvalid',
};

export const RUN_KINDS: readonly RunKind[] = [
  'inject',
  'reflection',
  'learn',
  'command',
  'maintenance',
];

export const RUN_STATUSES: readonly RunStatus[] = [
  'ok',
  'advice',
  'empty',
  'skipped',
  'failed',
  'dropped',
  'timeout',
  'invalid_output',
];

/** Reason codes stored on activity rows (drop reasons, skip reasons, fast failures). */
export const REASON_KEYS: Readonly<Record<string, MessageKey>> = {
  expired: 'agent.reason.expired',
  prefix_mismatch: 'agent.reason.prefixMismatch',
  queue_full: 'agent.reason.queueFull',
  stale: 'agent.reason.stale',
  inbox_overflow: 'agent.reason.inboxOverflow',
  secret_detected: 'agent.reason.secretDetected',
  injection_suspect: 'agent.reason.injectionSuspect',
  duplicate: 'agent.reason.duplicate',
  low_confidence: 'agent.reason.lowConfidence',
  rejected_tombstone: 'agent.reason.rejectedTombstone',
  inject_rejected: 'agent.reason.injectRejected',
  breaker_open: 'agent.reason.breakerOpen',
  quota_exhausted: 'agent.reason.quotaExhausted',
  no_user_tail: 'agent.reason.noUserTail',
  plan_error: 'agent.reason.planError',
  inject_error: 'agent.reason.injectError',
  timeout: 'agent.reason.timeout',
  upstream_error: 'agent.reason.upstreamError',
  no_credential: 'agent.reason.noCredential',
  egress_unavailable: 'agent.reason.egressUnavailable',
  bad_response: 'agent.reason.badResponse',
  aborted: 'agent.reason.aborted',
  no_target: 'agent.reason.noTarget',
  not_onboarded: 'agent.reason.notOnboarded',
  AGENT_SECRET_DETECTED: 'agent.reason.secretInput',
};

export function describeReason(t: Translate, reason: string | null): string {
  if (reason === null) return t('agent.activity.noReason');
  const key = REASON_KEYS[reason];
  return key ? t(key) : reason;
}

export const TRIAGE_OUTCOME_KEYS: Readonly<Record<TriageOutcome, MessageKey>> = {
  hit: 'agent.capability.triageHit',
  none: 'agent.capability.triageNone',
  timeout: 'agent.capability.triageTimeout',
  late: 'agent.capability.triageLate',
  unparsed: 'agent.capability.triageUnparsed',
  failed: 'agent.capability.triageFailed',
};

/** "Task triage: Images · injected": a triage row is never worded as a review. */
function describeTriage(t: Translate, run: AgentRun): string | null {
  const triage = runTriage(run);
  if (triage === null) return null;
  const outcome = t(TRIAGE_OUTCOME_KEYS[triage.outcome]);
  if (triage.needs.length === 0) return t('agent.capability.triageLineBare', { outcome });
  const names = triage.needs.map((id) => capabilityName(t, id)).join(', ');
  return t('agent.capability.triageLine', { names, outcome });
}

/** One readable line for an activity row. */
export function describeRun(t: Translate, run: AgentRun): string {
  const triage = describeTriage(t, run);
  if (triage !== null) return triage;
  const kind = isTriageRun(run) ? t('agent.capability.triageKind') : t(RUN_KIND_KEYS[run.kind]);
  const reason = describeReason(t, run.reason);
  if (run.status === 'failed' || run.status === 'timeout' || run.status === 'invalid_output') {
    return t('agent.activity.lineFailed', { kind, reason });
  }
  if (run.status === 'skipped') return t('agent.activity.lineSkipped', { kind, reason });
  if (run.status === 'dropped') return t('agent.activity.lineDropped', { kind, reason });
  if (run.kind === 'inject') return describeInject(t, run);
  if (run.kind === 'reflection') return describeReflection(t, run);
  if (run.kind === 'learn') return describeLearn(t, run);
  if (run.kind === 'command') return t('agent.activity.lineCommand');
  if (run.kind === 'maintenance') return t('agent.activity.lineMaintenance');
  return t('agent.activity.lineOther', { kind, reason });
}

function describeInject(t: Translate, run: AgentRun): string {
  const genes = detailCount(run.detail, 'genes');
  const memories = detailCount(run.detail, 'memory', 'memories');
  const withReview = run.detail.review === true;
  const key = withReview ? 'agent.activity.lineInjectReview' : 'agent.activity.lineInject';
  return t(key, { genes, memories });
}

function describeReflection(t: Translate, run: AgentRun): string {
  if (run.status === 'advice') {
    return run.turn === null
      ? t('agent.activity.lineReviewAdvice')
      : t('agent.activity.lineReviewAdviceTurn', { turn: run.turn });
  }
  if (run.status === 'empty') return t('agent.activity.lineReviewEmpty');
  return t('agent.activity.lineReviewOk');
}

function describeLearn(t: Translate, run: AgentRun): string {
  const count = detailCount(run.detail, 'created', 'proposals');
  return count > 0
    ? t('agent.activity.lineLearn', { count })
    : t('agent.activity.lineLearnNone');
}

/** Skip reasons from the preview plan -> the member-facing sentence. */
export const SKIP_KEYS: Readonly<Record<string, MessageKey>> = {
  layer_off: 'agent.preview.skipLayerOff',
  master_off: 'agent.preview.skipMasterOff',
  no_subject: 'agent.preview.skipNoSubject',
  header_off: 'agent.preview.skipHeaderOff',
  admin_disabled_user: 'agent.preview.skipAdminDisabled',
  user_off: 'agent.preview.skipUserOff',
  tier_denied: 'agent.preview.skipTierDenied',
  model_not_enabled: 'agent.preview.skipModelNotEnabled',
  feature_user_off: 'agent.preview.skipFeatureUserOff',
  no_fast_model: 'agent.preview.skipNoFastModel',
  breaker_open: 'agent.preview.skipBreakerOpen',
  quota_exhausted: 'agent.preview.skipQuota',
  no_user_tail: 'agent.preview.skipNoUserTail',
  already_injected: 'agent.preview.skipAlreadyInjected',
  no_conversation: 'agent.preview.skipNoConversation',
};

export function describeSkip(t: Translate, reason: string): string {
  return t(SKIP_KEYS[reason] ?? 'agent.preview.skipOther');
}

export const FEATURE_KEYS: Readonly<Record<string, MessageKey>> = {
  reflection: 'agent.preview.featureReflection',
  gene: 'agent.preview.featureGene',
  memory: 'agent.preview.featureMemory',
  learning: 'agent.preview.featureLearning',
};

/** `{feature}: {reason}` pairs of a preview plan, joined for one line. */
export function describeSkippedPlan(t: Translate, skipped: Record<string, string>): string {
  return Object.entries(skipped)
    .map(([feature, reason]) =>
      t('agent.preview.skipFeature', {
        feature: t(FEATURE_KEYS[feature] ?? 'agent.preview.skipOther'),
        reason: describeSkip(t, reason),
      }),
    )
    .join('; ');
}

/** Wording of a degraded preview entry. */
export function describeDegraded(t: Translate, reason: string): string {
  if (reason.includes('drop')) return t('agent.preview.reasonDropped');
  return t('agent.preview.reasonBudget');
}

export const CAPABILITY_MODE_KEYS: Readonly<Record<CapabilityMode, MessageKey>> = {
  card: 'agent.capability.modeCard',
  continue: 'agent.capability.modeContinue',
  pointer: 'agent.capability.modePointer',
  reminder: 'agent.capability.modeReminder',
  menu: 'agent.capability.modeMenu',
};

const CAPABILITY_SOURCE_KEYS: Readonly<Record<string, MessageKey>> = {
  lexicon: 'agent.capability.sourceLexicon',
  reflection: 'agent.capability.sourceReflection',
  gap: 'agent.capability.sourceGap',
  sticky: 'agent.capability.sourceSticky',
  intake: 'agent.capability.sourceIntake',
  menu: 'agent.capability.sourceMenu',
};

/** The name of a capability id, or the id itself for one this console does not know. */
export function describeCapabilityIds(t: Translate, ids: readonly string[]): string {
  return ids.map((id) => capabilityName(t, id)).join(', ');
}

/** "Images, Video · Word list": what an `inject` row offered and where each hint came from. */
export function describeRunCapability(t: Translate, hint: RunCapabilityHint): string {
  const sources = hint.sources.map((source) => {
    const key = CAPABILITY_SOURCE_KEYS[source];
    return key === undefined ? source : t(key);
  });
  const names = describeCapabilityIds(t, hint.ids);
  return t('agent.capability.runHint', { names, sources: sources.join(', ') });
}

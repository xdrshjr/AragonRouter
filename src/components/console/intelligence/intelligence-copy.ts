/**
 * Which sentence each enum value of the Intelligence console says.
 *
 * One table per enum, typed `Record<EnumUnion, MessageKey>`, so a value added to a union
 * without copy is a compile error. Every key is spelled out as a literal: the dead-copy test
 * greps for them. Nothing here is display text itself.
 */

import { ApiError } from '@/components/console/api';
import type {
  AgentFeature,
  AgentTier,
  FastFailure,
  LearningMode,
  RunKind,
  RunStatus,
  SkipReason,
} from '@/components/console/intelligence/intelligence-types';
import type {
  DryRunTier,
  ExcludedReason,
  GuidanceImportReason,
} from '@/components/console/intelligence/guidance-types';
import type { PackProblem } from '@/components/console/intelligence/guidance-view';
import type { TabId } from '@/components/console/intelligence/intelligence-view';
import type { MessageKey } from '@/i18n/types';

export const TAB_KEYS: Readonly<Record<TabId, MessageKey>> = {
  overview: 'intelligence.tabs.overview',
  models: 'intelligence.tabs.models',
  fastModel: 'intelligence.tabs.fastModel',
  tiers: 'intelligence.tabs.tiers',
  guidance: 'intelligence.tabs.guidance',
  capability: 'intelligence.tabs.capability',
  users: 'intelligence.tabs.users',
  activity: 'intelligence.tabs.activity',
  advanced: 'intelligence.tabs.advanced',
};

export const FEATURE_KEYS: Readonly<Record<AgentFeature, MessageKey>> = {
  reflection: 'intelligence.feature.reflection',
  gene: 'intelligence.feature.gene',
  memory: 'intelligence.feature.memory',
};

export const FEATURE_HINT_KEYS: Readonly<Record<AgentFeature, MessageKey>> = {
  reflection: 'intelligence.feature.reflectionHint',
  gene: 'intelligence.feature.geneHint',
  memory: 'intelligence.feature.memoryHint',
};

export const TIER_KEYS: Readonly<Record<AgentTier, MessageKey>> = {
  basic: 'intelligence.tier.basic',
  standard: 'intelligence.tier.standard',
  premium: 'intelligence.tier.premium',
};

export const LEARNING_KEYS: Readonly<Record<LearningMode, MessageKey>> = {
  off: 'intelligence.learning.off',
  suggest: 'intelligence.learning.suggest',
  auto: 'intelligence.learning.auto',
};

export const SKIP_KEYS: Readonly<Record<SkipReason, MessageKey>> = {
  layer_off: 'intelligence.skip.layerOff',
  master_off: 'intelligence.skip.masterOff',
  no_subject: 'intelligence.skip.noSubject',
  header_off: 'intelligence.skip.headerOff',
  admin_disabled_user: 'intelligence.skip.adminDisabledUser',
  user_off: 'intelligence.skip.userOff',
  tier_denied: 'intelligence.skip.tierDenied',
  model_not_enabled: 'intelligence.skip.modelNotEnabled',
  feature_user_off: 'intelligence.skip.featureUserOff',
  no_fast_model: 'intelligence.skip.noFastModel',
  breaker_open: 'intelligence.skip.breakerOpen',
  quota_exhausted: 'intelligence.skip.quotaExhausted',
  no_user_tail: 'intelligence.skip.noUserTail',
  already_injected: 'intelligence.skip.alreadyInjected',
  no_conversation: 'intelligence.skip.noConversation',
  plan_error: 'intelligence.skip.planError',
  not_onboarded: 'intelligence.skip.notOnboarded',
  preflight_busy: 'intelligence.skip.preflightBusy',
  preflight_slow: 'intelligence.skip.preflightSlow',
  preflight_aborted: 'intelligence.skip.preflightAborted',
  reflection_holdout: 'intelligence.skip.reflectionHoldout',
  inject_rejected: 'intelligence.skip.injectRejected',
  inject_error: 'intelligence.skip.injectError',
};

export const FAILURE_KEYS: Readonly<Record<FastFailure, MessageKey>> = {
  no_target: 'intelligence.failure.noTarget',
  breaker_open: 'intelligence.failure.breakerOpen',
  timeout: 'intelligence.failure.timeout',
  upstream_error: 'intelligence.failure.upstreamError',
  no_credential: 'intelligence.failure.noCredential',
  egress_unavailable: 'intelligence.failure.egressUnavailable',
  bad_response: 'intelligence.failure.badResponse',
  aborted: 'intelligence.failure.aborted',
};

export const KIND_KEYS: Readonly<Record<RunKind, MessageKey>> = {
  inject: 'intelligence.kind.inject',
  reflection: 'intelligence.kind.reflection',
  learn: 'intelligence.kind.learn',
  command: 'intelligence.kind.command',
  maintenance: 'intelligence.kind.maintenance',
};

export const STATUS_KEYS: Readonly<Record<RunStatus, MessageKey>> = {
  ok: 'intelligence.status.ok',
  advice: 'intelligence.status.advice',
  empty: 'intelligence.status.empty',
  skipped: 'intelligence.status.skipped',
  failed: 'intelligence.status.failed',
  dropped: 'intelligence.status.dropped',
  timeout: 'intelligence.status.timeout',
  invalid_output: 'intelligence.status.invalidOutput',
};

/** Badge tone of a run status. */
export const STATUS_TONES: Readonly<
  Record<RunStatus, 'neutral' | 'brand' | 'success' | 'warning' | 'danger' | 'info'>
> = {
  ok: 'success',
  advice: 'brand',
  empty: 'neutral',
  skipped: 'neutral',
  failed: 'danger',
  dropped: 'warning',
  timeout: 'danger',
  invalid_output: 'warning',
};

/** The reason an Agent-layer failure carried (`error.details.reason`), localized by key. */
export function failureReasonKey(error: unknown): MessageKey {
  if (error instanceof ApiError) {
    const reason = error.details?.reason;
    if (typeof reason === 'string' && reason in FAILURE_KEYS) {
      return FAILURE_KEYS[reason as FastFailure];
    }
  }
  return 'intelligence.failure.unknown';
}

/** Why a dry run did not deliver an entry. */
export const EXCLUDED_REASON_KEYS: Readonly<Record<ExcludedReason, MessageKey>> = {
  disabled: 'intelligence.guidance.reasonDisabled',
  model: 'intelligence.guidance.reasonModel',
  tier: 'intelligence.guidance.reasonTier',
  not_relevant: 'intelligence.guidance.reasonNotRelevant',
  budget: 'intelligence.guidance.reasonBudget',
};

export const DRY_RUN_TIER_KEYS: Readonly<Record<DryRunTier, MessageKey>> = {
  basic: 'intelligence.tier.basic',
  standard: 'intelligence.tier.standard',
  premium: 'intelligence.tier.premium',
  admin: 'intelligence.guidance.tierAdmin',
};

export const PACK_PROBLEM_KEYS: Readonly<Record<PackProblem, MessageKey | null>> = {
  empty: null,
  not_json: 'intelligence.guidance.problemNotJson',
  not_pack: 'intelligence.guidance.problemNotPack',
  too_many: 'intelligence.guidance.problemTooMany',
  too_large: 'intelligence.guidance.problemTooLarge',
};

export const IMPORT_REJECT_KEYS: Readonly<Record<GuidanceImportReason, MessageKey>> = {
  invalid: 'intelligence.guidance.rejectInvalid',
  secret: 'intelligence.guidance.rejectSecret',
  cap: 'intelligence.guidance.rejectCap',
};

/** The form fields a refused write can name, spelled for the error line. */
export const GUIDANCE_FIELD_KEYS: Readonly<Record<string, MessageKey>> = {
  title: 'intelligence.guidance.fieldTitle',
  body: 'intelligence.guidance.fieldBody',
  tags: 'intelligence.guidance.fieldTags',
  models: 'intelligence.guidance.fieldModels',
  tiers: 'intelligence.guidance.fieldTiers',
};

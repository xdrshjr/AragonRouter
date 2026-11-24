/**
 * Which sentence each code of the "Capability awareness" tab says.
 *
 * One table per enum, each typed `Record<Union, MessageKey>`, so a value added to a union
 * without copy is a compile error. Keys are spelled out as literals: the dead-copy scan greps
 * for them.
 */

import {
  READINESS_TONES,
  type StatusTone,
} from '@/components/console/capabilities/capability-state';
import {
  type CapabilitySource,
  type CapabilityWarning,
  type ChainStepId,
  type ChainStepState,
  type DryRunMode,
  type ExecutorClass,
  type IntakeKind,
  type ReadinessState,
} from '@/components/console/intelligence/capability/capability-types';
import type { DryRunExample } from '@/components/console/intelligence/capability/capability-view';
import type { TabId } from '@/components/console/intelligence/intelligence-view';
import type { MessageKey, Translate } from '@/i18n/types';

export const WARNING_KEYS: Readonly<Record<CapabilityWarning, MessageKey>> = {
  origin_http: 'intelligence.capability.warnOriginHttp',
  origin_loopback: 'intelligence.capability.warnOriginLoopback',
  no_fast_model: 'intelligence.capability.noFastModelHint',
  nothing_ready: 'intelligence.capability.warnNothingReady',
  reflection_off_everywhere: 'intelligence.capability.warnReflectionOff',
};

export const EXECUTOR_KEYS: Readonly<Record<ExecutorClass, MessageKey>> = {
  shell: 'intelligence.capability.executorShell',
  script: 'intelligence.capability.executorScript',
  get_only: 'intelligence.capability.executorGetOnly',
  none: 'intelligence.capability.executorNone',
};

export const EXECUTOR_HINT_KEYS: Readonly<Record<ExecutorClass, MessageKey>> = {
  shell: 'intelligence.capability.executorShellHint',
  script: 'intelligence.capability.executorScriptHint',
  get_only: 'intelligence.capability.executorGetOnlyHint',
  none: 'intelligence.capability.executorNoneHint',
};

export const SOURCE_KEYS: Readonly<Record<CapabilitySource, MessageKey>> = {
  lexicon: 'intelligence.capability.sourceLexicon',
  reflection: 'intelligence.capability.sourceReflection',
  gap: 'intelligence.capability.sourceGap',
  sticky: 'intelligence.capability.sourceSticky',
  intake: 'intelligence.capability.sourceIntake',
  menu: 'intelligence.capability.sourceMenu',
};

export const MODE_KEYS: Readonly<Record<DryRunMode, MessageKey>> = {
  card: 'intelligence.capability.modeCard',
  continue: 'intelligence.capability.modeContinue',
  pointer: 'intelligence.capability.modePointer',
  reminder: 'intelligence.capability.modeReminder',
  menu: 'intelligence.capability.modeMenu',
  none: 'intelligence.capability.modeNone',
};

export const COUNTER_KEYS = {
  noExecutor: {
    label: 'intelligence.capability.counterNoExecutor',
    hint: 'intelligence.capability.counterNoExecutorHint',
  },
  noOrigin: {
    label: 'intelligence.capability.counterNoOrigin',
    hint: 'intelligence.capability.counterNoOriginHint',
  },
  needInvalid: {
    label: 'intelligence.capability.counterNeedInvalid',
    hint: 'intelligence.capability.counterNeedInvalidHint',
  },
  passFailed: {
    label: 'intelligence.capability.counterPassFailed',
    hint: 'intelligence.capability.counterPassFailedHint',
  },
} as const satisfies Record<string, { label: MessageKey; hint: MessageKey }>;

export type CounterId = keyof typeof COUNTER_KEYS;
export const COUNTER_IDS = Object.keys(COUNTER_KEYS) as CounterId[];

/** Reason tokens of the dry run (`reasonsOf` on the server). */
const REASON_KEYS: Readonly<Record<string, MessageKey>> = {
  no_intent: 'intelligence.capability.reasonNoIntent',
  capability_unmet: 'intelligence.capability.reasonUnmet',
  nothing_usable: 'intelligence.capability.reasonNothingUsable',
  capability_no_executor: 'intelligence.capability.reasonNoExecutor',
  nothing_placed: 'intelligence.capability.reasonNothingPlaced',
  capability_menu_off: 'intelligence.capability.reasonMenuOff',
  capability_menu_superseded: 'intelligence.capability.reasonMenuSuperseded',
  capability_menu_no_arrival: 'intelligence.capability.reasonMenuNoArrival',
  capability_menu_no_session: 'intelligence.capability.reasonMenuNoSession',
  capability_menu_dedup: 'intelligence.capability.reasonMenuDedup',
  capability_menu_empty: 'intelligence.capability.reasonMenuEmpty',
  capability_no_origin: 'intelligence.capability.reasonNoOrigin',
};

/** The sentence for a dry-run reason; a token the console does not know is shown as it is. */
export function describeReason(t: Translate, reason: string): string {
  const key = REASON_KEYS[reason];
  return key === undefined ? reason : t(key);
}

export const EXAMPLE_KEYS: Readonly<Record<DryRunExample['id'], MessageKey>> = {
  zh: 'intelligence.capability.exampleZh',
  en: 'intelligence.capability.exampleEn',
  negative: 'intelligence.capability.exampleNegative',
};

export function readinessTone(state: ReadinessState): StatusTone {
  return READINESS_TONES[state];
}

export const INTAKE_KIND_KEYS: Readonly<Record<IntakeKind, MessageKey>> = {
  need: 'intelligence.capability.intakeKindNeed',
  none: 'intelligence.capability.intakeKindNone',
  unparsed: 'intelligence.capability.intakeKindUnparsed',
  failed: 'intelligence.capability.intakeKindFailed',
  timeout: 'intelligence.capability.intakeKindTimeout',
};

/** The gate's name and the sentence for a closed gate. */
export interface ChainStepKeys {
  label: MessageKey;
  reason: MessageKey;
}

export const CHAIN_STEP_KEYS: Readonly<Record<ChainStepId, ChainStepKeys>> = {
  layer: {
    label: 'intelligence.capability.chainStepLayer',
    reason: 'intelligence.capability.chainReasonLayer',
  },
  agent_enabled: {
    label: 'intelligence.capability.chainStepAgentEnabled',
    reason: 'intelligence.capability.chainReasonAgentEnabled',
  },
  subject: {
    label: 'intelligence.capability.chainStepSubject',
    reason: 'intelligence.capability.chainReasonSubject',
  },
  member_agent: {
    label: 'intelligence.capability.chainStepMemberAgent',
    reason: 'intelligence.capability.chainReasonMemberAgent',
  },
  model_policy: {
    label: 'intelligence.capability.chainStepModelPolicy',
    reason: 'intelligence.capability.chainReasonModelPolicy',
  },
  tier_grant: {
    label: 'intelligence.capability.chainStepTierGrant',
    reason: 'intelligence.capability.chainReasonTierGrant',
  },
  member_reflection: {
    label: 'intelligence.capability.chainStepMemberReflection',
    reason: 'intelligence.capability.chainReasonMemberReflection',
  },
  member_capability_hints: {
    label: 'intelligence.capability.chainStepMemberHints',
    reason: 'intelligence.capability.chainReasonMemberHints',
  },
  capability_master: {
    label: 'intelligence.capability.chainStepCapabilityMaster',
    reason: 'intelligence.capability.chainReasonCapabilityMaster',
  },
  origin: {
    label: 'intelligence.capability.chainStepOrigin',
    reason: 'intelligence.capability.chainReasonOrigin',
  },
  fast_model: {
    label: 'intelligence.capability.chainStepFastModel',
    reason: 'intelligence.capability.chainReasonFastModel',
  },
  breaker: {
    label: 'intelligence.capability.chainStepBreaker',
    reason: 'intelligence.capability.chainReasonBreaker',
  },
  usable_capability: {
    label: 'intelligence.capability.chainStepUsable',
    reason: 'intelligence.capability.chainReasonUsable',
  },
  executor: {
    label: 'intelligence.capability.chainStepExecutor',
    reason: 'intelligence.capability.chainReasonExecutor',
  },
  menu: {
    label: 'intelligence.capability.chainStepMenu',
    reason: 'intelligence.capability.chainReasonMenu',
  },
};

export const CHAIN_STATE_KEYS: Readonly<Record<ChainStepState, MessageKey>> = {
  pass: 'intelligence.capability.chainStatePass',
  fail: 'intelligence.capability.chainStateFail',
  not_applicable: 'intelligence.capability.chainStateSkip',
};

/** Where a closed gate is fixed: a tab, an anchor in the settings above, or another page. */
export type ChainJump =
  | { kind: 'tab'; tab: TabId; label: MessageKey }
  | { kind: 'anchor'; id: string; label: MessageKey }
  | { kind: 'route'; href: string; label: MessageKey };

export const SETTINGS_ANCHOR = 'capability-settings';
export const ORIGIN_ANCHOR = 'capability-origin';

/** `null`: nothing the administrator can change from here (an environment flag, the member). */
export const CHAIN_JUMPS: Readonly<Record<ChainStepId, ChainJump | null>> = {
  layer: null,
  agent_enabled: {
    kind: 'tab',
    tab: 'overview',
    label: 'intelligence.capability.chainJumpOverview',
  },
  subject: { kind: 'tab', tab: 'users', label: 'intelligence.capability.chainJumpUsers' },
  member_agent: { kind: 'tab', tab: 'users', label: 'intelligence.capability.chainJumpUsers' },
  model_policy: { kind: 'tab', tab: 'models', label: 'intelligence.capability.chainJumpModels' },
  tier_grant: { kind: 'tab', tab: 'tiers', label: 'intelligence.capability.chainJumpTiers' },
  member_reflection: null,
  member_capability_hints: null,
  capability_master: {
    kind: 'anchor',
    id: SETTINGS_ANCHOR,
    label: 'intelligence.capability.chainJumpSwitch',
  },
  origin: { kind: 'anchor', id: ORIGIN_ANCHOR, label: 'intelligence.capability.chainJumpOrigin' },
  fast_model: {
    kind: 'tab',
    tab: 'fastModel',
    label: 'intelligence.capability.noFastModelLink',
  },
  breaker: { kind: 'tab', tab: 'fastModel', label: 'intelligence.capability.noFastModelLink' },
  usable_capability: {
    kind: 'route',
    href: '/console/capabilities',
    label: 'intelligence.capability.chainJumpCapabilities',
  },
  executor: null,
  menu: { kind: 'anchor', id: SETTINGS_ANCHOR, label: 'intelligence.capability.chainJumpSwitch' },
};

/** Failures of the fast-model trial by the server's stable code (or by status for a limit). */
const ASK_FAST_ERROR_KEYS: Readonly<Record<string, MessageKey>> = {
  AGENT_VALIDATION: 'intelligence.capability.askFastInvalid',
  AGENT_BUSY: 'intelligence.capability.askFastBusy',
  AGENT_RATE_LIMITED: 'intelligence.capability.askFastRateLimited',
  AGENT_FAST_UNAVAILABLE: 'intelligence.capability.askFastUnavailable',
};

/** The sentence for a failed trial, or `null` for a failure this table has no wording for. */
export function askFastFailureKey(code: string | null, status: number): MessageKey | null {
  if (code !== null && ASK_FAST_ERROR_KEYS[code] !== undefined) return ASK_FAST_ERROR_KEYS[code];
  return status === 429 ? 'intelligence.capability.askFastRateLimited' : null;
}

export const ORIGIN_PROBLEM_KEYS = {
  tooLong: 'intelligence.capability.originTooLong',
  invalid: 'intelligence.capability.originInvalid',
} as const satisfies Record<string, MessageKey>;

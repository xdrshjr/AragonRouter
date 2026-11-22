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
  type DryRunMode,
  type ExecutorClass,
  type ReadinessState,
} from '@/components/console/intelligence/capability/capability-types';
import type { DryRunExample } from '@/components/console/intelligence/capability/capability-view';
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
};

export const MODE_KEYS: Readonly<Record<DryRunMode, MessageKey>> = {
  card: 'intelligence.capability.modeCard',
  continue: 'intelligence.capability.modeContinue',
  pointer: 'intelligence.capability.modePointer',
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

export const ORIGIN_PROBLEM_KEYS = {
  tooLong: 'intelligence.capability.originTooLong',
  invalid: 'intelligence.capability.originInvalid',
} as const satisfies Record<string, MessageKey>;

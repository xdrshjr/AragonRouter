/**
 * Console mirror of the capability-awareness wire shapes (`src/lib/agent/capability/admin.ts`,
 * `dry-run.ts` and `CapabilityConfig` in `src/lib/agent/config.ts`).
 *
 * The console never imports `@/lib/**`, so the shapes are restated here and a contract test
 * compares them with what the real handlers return: a field renamed on one side fails a test
 * instead of blanking the tab.
 */

import {
  CAPABILITY_IDS,
  USER_TIERS,
  type CapabilityId,
  type ReadinessState,
  type UserTier,
} from '@/components/console/capability-types';

export { CAPABILITY_IDS, USER_TIERS };
export type { CapabilityId, ReadinessState, UserTier };

export type ExecutorClass = 'shell' | 'script' | 'get_only' | 'none';
export const EXECUTOR_CLASSES: readonly ExecutorClass[] = ['shell', 'script', 'get_only', 'none'];

export type CapabilitySource = 'lexicon' | 'reflection' | 'gap' | 'sticky' | 'intake' | 'menu';
export const CAPABILITY_SOURCES: readonly CapabilitySource[] = [
  'lexicon',
  'reflection',
  'gap',
  'sticky',
  'intake',
  'menu',
];

export type CapabilityMode = 'card' | 'continue' | 'pointer' | 'reminder' | 'menu';
export type DryRunMode = CapabilityMode | 'none';
export const DRY_RUN_MODES: readonly DryRunMode[] = [
  'card',
  'continue',
  'pointer',
  'reminder',
  'menu',
  'none',
];

export type CapabilityWarning =
  | 'origin_http'
  | 'origin_loopback'
  | 'no_fast_model'
  | 'nothing_ready'
  | 'reflection_off_everywhere';
export const CAPABILITY_WARNINGS: readonly CapabilityWarning[] = [
  'origin_http',
  'origin_loopback',
  'no_fast_model',
  'nothing_ready',
  'reflection_off_everywhere',
];

export const READINESS_STATES: readonly ReadinessState[] = [
  'off',
  'no_provider',
  'no_credential',
  'down',
  'degraded',
  'ready',
];

/** Task triage (spec CA2 15.6.1); `enabled` and `followThrough` are independent switches. */
export interface IntakeSettings {
  enabled: boolean;
  /** How long a lexicon-blind first request may wait for the fast model, in milliseconds. */
  waitMs: number;
  detachOnLexiconHit: boolean;
  followThrough: boolean;
}

/** The deterministic arrival menu (spec CG 4.3, 6.1). */
export interface MenuSettings {
  enabled: boolean;
  /** How many capabilities one menu names; independent of `maxCards`. */
  maxIds: number;
  minCjkChars: number;
  minChars: number;
}

/** The failure closure of a media call (spec CG 4.5, 6.1). */
export interface FailureRecoverySettings {
  enabled: boolean;
  /** Turns a `wait` action keeps the reminders quiet for. */
  muteTurns: number;
  /** Allow the one parameter-level block per task. */
  escalate: boolean;
}

/** `agent_config.capability`: what the administrator edits. */
export interface CapabilitySettings {
  enabled: boolean;
  sources: { lexicon: boolean; reflection: boolean; gap: boolean; intake: boolean };
  budgetUnits: number;
  maxCards: number;
  stickyTurns: number;
  compactWithinSec: number;
  pass: { enabled: boolean; ttlSec: number };
  /** Empty means "infer it from the request". */
  publicOrigin: string;
  exclude: CapabilityId[];
  studioPointer: boolean;
  intake: IntakeSettings;
  menu: MenuSettings;
  failureRecovery: FailureRecoverySettings;
}

/** The server's defaults; the readers fall back to these for a missing or malformed field. */
export const DEFAULT_CAPABILITY_SETTINGS: CapabilitySettings = {
  enabled: false,
  sources: { lexicon: true, reflection: true, gap: true, intake: true },
  budgetUnits: 2000,
  maxCards: 2,
  stickyTurns: 4,
  compactWithinSec: 600,
  pass: { enabled: true, ttlSec: 1200 },
  publicOrigin: '',
  exclude: [],
  studioPointer: true,
  intake: { enabled: true, waitMs: 2500, detachOnLexiconHit: true, followThrough: true },
  menu: { enabled: true, maxIds: 3, minCjkChars: 3, minChars: 8 },
  failureRecovery: { enabled: true, muteTurns: 2, escalate: true },
};

/** The ranges the server clamps to; the number boxes show and apply the same ones. */
export const CAPABILITY_BOUNDS = {
  budgetUnits: { min: 400, max: 4000 },
  maxCards: { min: 1, max: 3 },
  stickyTurns: { min: 0, max: 8 },
  compactWithinSec: { min: 60, max: 3600 },
  ttlSec: { min: 300, max: 3600 },
  intakeWaitMs: { min: 500, max: 6000 },
  menuMaxIds: { min: 1, max: 3 },
  recoveryMuteTurns: { min: 1, max: 4 },
} as const;

/** Triage runs needed before the wait percentiles and shares mean anything. */
export const MIN_INTAKE_SAMPLE = 30;

/** Longest public origin the server keeps. */
export const PUBLIC_ORIGIN_MAX = 200;

export interface CoverageRow {
  id: CapabilityId;
  readiness: ReadinessState;
  tierGrants: Record<UserTier, boolean>;
  /** Ready (or degraded) and not on the exclude list: a card may be offered for it. */
  hintEligible: boolean;
  hints: number;
  followed: number;
  unmet: number;
}

/** Triage outcomes of the window; the percentiles are `null` while there is no wait on record. */
export interface IntakeStats {
  asked: number;
  hit: number;
  none: number;
  timeout: number;
  late: number;
  unparsed: number;
  noteRejected: number;
  p50WaitMs: number | null;
  p95WaitMs: number | null;
}

/** `GET /api/admin/agent/capability?days=7|30`. */
export interface CapabilitySnapshot {
  settings: CapabilitySettings;
  /** The origin inferred from the administrator's own request. */
  detectedOrigin: string | null;
  days: number;
  coverage: CoverageRow[];
  bySource: Record<CapabilitySource, number>;
  executors: {
    counts: Record<ExecutorClass, number>;
    unclassified: { name: string; count: number }[];
  };
  counters: { noExecutor: number; noOrigin: number; needInvalid: number; passFailed: number };
  warnings: CapabilityWarning[];
  intake: IntakeStats;
}

export type CapabilityWindow = 7 | 30;

/** Body of `POST /api/admin/agent/capability/dry-run`. */
export interface CapabilityDryRunRequest {
  text: string;
  toolNames: string[];
  tier: UserTier;
  locale: 'en' | 'zh-CN';
  /** Also ask the real fast model to triage the text (one fast-model call). */
  askFast?: boolean;
  /** The public model the gate-chain check explains; omitted = the server's own choice. */
  modelKey?: string;
  /** A real key whose owner the chain explains; omitted = a default member of the tier. */
  keyId?: string;
}

/** The fifteen gates between a request and a hint, in the order the server checks them. */
export const CHAIN_STEP_IDS = [
  'layer',
  'agent_enabled',
  'subject',
  'member_agent',
  'model_policy',
  'tier_grant',
  'member_reflection',
  'member_capability_hints',
  'capability_master',
  'origin',
  'fast_model',
  'breaker',
  'usable_capability',
  'executor',
  'menu',
] as const;
export type ChainStepId = (typeof CHAIN_STEP_IDS)[number];

export type ChainStepState = 'pass' | 'fail' | 'not_applicable';
export const CHAIN_STEP_STATES: readonly ChainStepState[] = ['pass', 'fail', 'not_applicable'];

export interface ChainStep {
  id: ChainStepId;
  state: ChainStepState;
  /** A stable code; the console maps it to a sentence and shows an unknown one as it is. */
  code: string;
}

export type IntakeKind = 'need' | 'none' | 'unparsed' | 'failed' | 'timeout';
export const INTAKE_KINDS: readonly IntakeKind[] = [
  'need',
  'none',
  'unparsed',
  'failed',
  'timeout',
];

/** What the real fast model made of the text (present only when `askFast` was sent). */
export interface DryRunIntake {
  kind: IntakeKind;
  needs: CapabilityId[];
  /** The sanitized note, or `null` when there is none or the safety rules dropped it. */
  note: string | null;
  noteRejected: boolean;
  latencyMs: number;
  /** The block that would carry this verdict, with a placeholder pass. */
  envelope: string | null;
}

export interface CapabilityDryRunResult {
  hits: { id: CapabilityId; rule: string }[];
  executor: ExecutorClass;
  usable: CapabilityId[];
  unmet: CapabilityId[];
  mode: DryRunMode;
  /** The block as it would be sent, with a placeholder pass; `null` when nothing is sent. */
  envelope: string | null;
  units: number;
  reasons: string[];
  chain: ChainStep[];
  /** What the arrival menu would do for this sentence (spec CG 4.7.5). */
  menu: { wouldShow: boolean; reason: string | null; ids: CapabilityId[] };
  intake?: DryRunIntake;
}

/** The text box limit of the dry run (the server rejects more). */
export const DRY_RUN_TEXT_MAX = 1000;
/** With `askFast` the server keeps the longer window triage reads (head and tail of a brief). */
export const DRY_RUN_ASK_FAST_TEXT_MAX = 4000;

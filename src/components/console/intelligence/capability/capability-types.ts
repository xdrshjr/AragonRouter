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

export type CapabilitySource = 'lexicon' | 'reflection' | 'gap' | 'sticky';
export const CAPABILITY_SOURCES: readonly CapabilitySource[] = [
  'lexicon',
  'reflection',
  'gap',
  'sticky',
];

export type CapabilityMode = 'card' | 'continue' | 'pointer';
export type DryRunMode = CapabilityMode | 'none';
export const DRY_RUN_MODES: readonly DryRunMode[] = ['card', 'continue', 'pointer', 'none'];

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

/** `agent_config.capability`: what the administrator edits. */
export interface CapabilitySettings {
  enabled: boolean;
  sources: { lexicon: boolean; reflection: boolean; gap: boolean };
  budgetUnits: number;
  maxCards: number;
  stickyTurns: number;
  compactWithinSec: number;
  pass: { enabled: boolean; ttlSec: number };
  /** Empty means "infer it from the request". */
  publicOrigin: string;
  exclude: CapabilityId[];
  studioPointer: boolean;
}

/** The server's defaults; the readers fall back to these for a missing or malformed field. */
export const DEFAULT_CAPABILITY_SETTINGS: CapabilitySettings = {
  enabled: false,
  sources: { lexicon: true, reflection: true, gap: true },
  budgetUnits: 2000,
  maxCards: 2,
  stickyTurns: 4,
  compactWithinSec: 600,
  pass: { enabled: true, ttlSec: 1200 },
  publicOrigin: '',
  exclude: [],
  studioPointer: true,
};

/** The ranges the server clamps to; the number boxes show and apply the same ones. */
export const CAPABILITY_BOUNDS = {
  budgetUnits: { min: 400, max: 4000 },
  maxCards: { min: 1, max: 3 },
  stickyTurns: { min: 0, max: 8 },
  compactWithinSec: { min: 60, max: 3600 },
  ttlSec: { min: 300, max: 3600 },
} as const;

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
}

export type CapabilityWindow = 7 | 30;

/** Body of `POST /api/admin/agent/capability/dry-run`. */
export interface CapabilityDryRunRequest {
  text: string;
  toolNames: string[];
  tier: UserTier;
  locale: 'en' | 'zh-CN';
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
}

/** The text box limit of the dry run (the server rejects more). */
export const DRY_RUN_TEXT_MAX = 1000;

/**
 * Console-side shapes of `/api/admin/agent/**` (spec 7.4). The server keeps its own copy in
 * `src/lib/agent/dto.ts`; this file is what the Intelligence panel is written against, and
 * `../api/intelligence-shapes.ts` turns every response into these before a component sees it.
 */

export type AgentFeature = 'reflection' | 'gene' | 'memory';
export const AGENT_FEATURES: readonly AgentFeature[] = ['reflection', 'gene', 'memory'];

export type AgentTier = 'basic' | 'standard' | 'premium';
export const AGENT_TIERS: readonly AgentTier[] = ['basic', 'standard', 'premium'];

export type LearningMode = 'off' | 'suggest' | 'auto';
export const LEARNING_MODES: readonly LearningMode[] = ['off', 'suggest', 'auto'];

export type FastTarget =
  | { kind: 'provider'; providerId: string; modelId: string }
  | { kind: 'route'; publicModelId: string };

export type FastFailure =
  | 'no_target'
  | 'breaker_open'
  | 'timeout'
  | 'upstream_error'
  | 'no_credential'
  | 'egress_unavailable'
  | 'bad_response'
  | 'aborted';

export type SkipReason =
  | 'layer_off'
  | 'master_off'
  | 'no_subject'
  | 'header_off'
  | 'admin_disabled_user'
  | 'user_off'
  | 'tier_denied'
  | 'model_not_enabled'
  | 'feature_user_off'
  | 'no_fast_model'
  | 'breaker_open'
  | 'quota_exhausted'
  | 'no_user_tail'
  | 'already_injected'
  | 'no_conversation'
  | 'plan_error'
  | 'not_onboarded'
  | 'inject_error';

export type RunKind = 'inject' | 'reflection' | 'learn' | 'command' | 'maintenance';
export const RUN_KINDS: readonly RunKind[] = [
  'inject',
  'reflection',
  'learn',
  'command',
  'maintenance',
];

export type RunStatus =
  | 'ok'
  | 'advice'
  | 'empty'
  | 'skipped'
  | 'failed'
  | 'dropped'
  | 'timeout'
  | 'invalid_output';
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

export interface BreakerInfo {
  state: 'closed' | 'open' | 'half_open';
  failures: number;
  openedAt: number | null;
  retryAt: number | null;
  lastFailure: FastFailure | null;
  maxConsecutiveFailures: number;
  cooldownSec: number;
}

/** `GET /api/admin/agent/config`: the clamped configuration plus the environment state. */
export interface AgentConfigView {
  enabled: boolean;
  defaults: Record<AgentFeature, boolean>;
  userDefaults: { geneLearning: LearningMode; memoryLearning: LearningMode };
  fast: { target: FastTarget | null; timeoutMs: number; preflightTimeoutMs: number };
  reflection: {
    mode: 'after' | 'preflight';
    everyTurns: number;
    contextTurns: number;
    maxChars: number;
    maxPerConversation: number;
    when: 'agentic' | 'always';
    focus: string;
    ttlSec: number;
  };
  gene: {
    retrieveTopK: number;
    bodyTopK: number;
    contextBudgetUnits: number;
    perUserCap: number;
    staleDays: number;
    probationDays: number;
  };
  memory: { perUserCap: number; contextBudgetUnits: number; explicitCommands: boolean };
  inject: { placement: 'tail' | 'system'; totalBudgetUnits: number };
  breaker: { maxConsecutiveFailures: number; cooldownSec: number };
  quotas: { fastCallsPerUserPerDay: number; learnPerUserPerDay: number };
  retention: { runsDays: number };
  /** False when the environment kill switch `AGENT_LAYER=off` is set. */
  layerOn: boolean;
  /** Live breaker state, when the server sends it. */
  breakerState: BreakerInfo | null;
}

/** Subset of the configuration a PATCH may carry (deep-merged on the server). */
export interface AgentConfigPatch {
  enabled?: boolean;
  defaults?: Partial<Record<AgentFeature, boolean>>;
  userDefaults?: Partial<AgentConfigView['userDefaults']>;
  fast?: { target?: FastTarget | null; timeoutMs?: number; preflightTimeoutMs?: number };
  reflection?: Partial<AgentConfigView['reflection']>;
  gene?: Partial<AgentConfigView['gene']>;
  memory?: Partial<AgentConfigView['memory']>;
  inject?: Partial<AgentConfigView['inject']>;
  breaker?: Partial<AgentConfigView['breaker']>;
  quotas?: Partial<AgentConfigView['quotas']>;
  retention?: Partial<AgentConfigView['retention']>;
}

export interface ModelRow {
  modelId: string;
  kind: 'model' | 'route';
  reflection: boolean;
  gene: boolean;
  memory: boolean;
  /** True when a policy row exists; false = following the instance defaults. */
  explicit: boolean;
  fastOverride: FastTarget | null;
  reflectionEvery: number | null;
  focus: string | null;
  note: string;
  orphan: boolean;
}

/** Body of `PUT /api/admin/agent/models`. */
export interface ModelPolicyInput {
  modelId: string;
  reflection?: boolean;
  gene?: boolean;
  memory?: boolean;
  fastOverride?: FastTarget | null;
  reflectionEvery?: number | null;
  focus?: string | null;
  note?: string;
  inherit?: true;
}

export interface FastProviderOption {
  id: string;
  name: string;
  protocol: 'anthropic' | 'openai';
  enabled: boolean;
  models: string[];
}

export interface FastRouteOption {
  publicModelId: string;
  displayName: string;
  enabled: boolean;
  targets: number;
}

export interface FastModelOptions {
  providers: FastProviderOption[];
  routes: FastRouteOption[];
  current: FastTarget | null;
}

export interface FastModelTestResult {
  ok: true;
  label: string;
  latencyMs: number;
  inputTokens: number | null;
  outputTokens: number | null;
  sample: string;
}

export interface StatsSeriesPoint {
  day: string;
  injected: number;
  reviews: number;
  advice: number;
  learnProposals: number;
  failures: number;
}

export interface AgentStats {
  series: StatsSeriesPoint[];
  totals: { injected: number; reviews: number; advice: number; learned: number; failures: number };
  tokens: { input: number; output: number };
  byModel: { modelId: string; count: number }[];
  bySkip: { reason: SkipReason; count: number }[];
  bySkipSince: number | null;
  droppedBookkeeping: number;
  enabledModels: { modelId: string; reflection: boolean; gene: boolean; memory: boolean }[];
}

export type TierMatrix = Record<AgentFeature, Record<AgentTier, boolean>>;

export interface AdminUserRow {
  userId: string;
  username: string;
  displayName: string | null;
  tier: AgentTier;
  genes: number;
  memories: number;
  inbox: number;
  lastRunAt: number | null;
  enabled: boolean;
  disabledByAdmin: boolean;
}

export interface AdminUserPrefs {
  enabled: boolean;
  reflection: boolean;
  geneUse: boolean;
  memoryUse: boolean;
  geneLearning: LearningMode | null;
  memoryLearning: LearningMode | null;
  explicitCommands: boolean;
  onboarded: boolean;
}

export interface UsageDay {
  day: string;
  kind: 'fast' | 'learn';
  calls: number;
  inputTokens: number;
  outputTokens: number;
}

export interface AdminUserDetail extends AdminUserRow {
  disabledReason: string | null;
  prefs: AdminUserPrefs;
  usage: UsageDay[];
}

export interface RevealedGene {
  id: string;
  name: string;
  type: string;
  status: string;
  body: string;
}

export interface RevealedMemory {
  id: string;
  title: string;
  load: string;
  status: string;
  body: string;
}

export interface AdminContent {
  genes: RevealedGene[];
  memories: RevealedMemory[];
}

export interface AdminRun {
  id: string;
  at: number;
  userId: string | null;
  username: string | null;
  kind: RunKind;
  status: RunStatus;
  reason: string | null;
  model: string | null;
  fastLabel: string | null;
  inputTokens: number | null;
  outputTokens: number | null;
  latencyMs: number | null;
}

export interface Page<T> {
  rows: T[];
  nextCursor: string | null;
}

/** The instance defaults, used by the readers when a field is missing or malformed. */
export const DEFAULT_CONFIG_VIEW: AgentConfigView = {
  enabled: false,
  defaults: { reflection: false, gene: false, memory: false },
  userDefaults: { geneLearning: 'suggest', memoryLearning: 'suggest' },
  fast: { target: null, timeoutMs: 20_000, preflightTimeoutMs: 2500 },
  reflection: {
    mode: 'after',
    everyTurns: 3,
    contextTurns: 3,
    maxChars: 600,
    maxPerConversation: 8,
    when: 'agentic',
    focus: '',
    ttlSec: 600,
  },
  gene: {
    retrieveTopK: 3,
    bodyTopK: 2,
    contextBudgetUnits: 1600,
    perUserCap: 300,
    staleDays: 90,
    probationDays: 7,
  },
  memory: { perUserCap: 500, contextBudgetUnits: 1200, explicitCommands: true },
  inject: { placement: 'tail', totalBudgetUnits: 3200 },
  breaker: { maxConsecutiveFailures: 5, cooldownSec: 300 },
  quotas: { fastCallsPerUserPerDay: 300, learnPerUserPerDay: 20 },
  retention: { runsDays: 30 },
  layerOn: true,
  breakerState: null,
};

/** Persist a partial configuration; `failureKey` names the action in the failure toast. */
export type SaveConfig = (
  patch: AgentConfigPatch,
  failureKey?: import('@/i18n/types').MessageKey,
) => Promise<AgentConfigView | null>;

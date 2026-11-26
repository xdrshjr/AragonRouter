/**
 * The wire contract of `/api/me/agent/**`, `/api/admin/agent/**` and `/api/v1/agent`
 * (spec section 7). Success is `{ data: ... }` (lists: `{ data: [...], nextCursor }`), failure is
 * `{ error: { message, code, details? } }`. Every timestamp is epoch milliseconds (number).
 *
 * The console keeps its own copies of these shapes (`components/console/api/*-shapes.ts`);
 * this file is the single source both sides are written against.
 */
import type { EffectComparison } from '@/lib/agent/effect/stats';
import type {
  AgentFeature,
  AgentRunKind,
  AgentRunStatus,
  AgentTier,
  FastFailure,
  FastTarget,
  GeneStatus,
  GeneType,
  LearnSignalKind,
  LearningMode,
  MemoryLoad,
  MemorySource,
  MemoryStatus,
  ScopeKind,
  SkipReason,
} from '@/lib/agent/types';

export interface GeneStatsDto {
  served: number;
  helped: number;
  misleading: number;
  reinforced: number;
  lastServedAt: number | null;
}

export interface GeneScopeDto {
  kind: ScopeKind;
  /** `api_keys.id` for a key scope. */
  keyId: string | null;
  /** Display name of that key, when it still exists. */
  keyName: string | null;
}

/** List row (no body) of `GET /api/me/agent/genes`. */
export interface GeneListItemDto {
  id: string;
  name: string;
  purpose: string;
  trigger: string;
  type: GeneType;
  status: GeneStatus;
  trust: 'human' | 'agent';
  pinned: boolean;
  tags: string[];
  revision: number;
  stats: GeneStatsDto;
  scope: GeneScopeDto;
  needsReview: boolean;
  /**
   * The skill this gene was promoted into, or `null` (spec E §4.5). It is what lets the console
   * say "already a skill" instead of offering the same button twice.
   */
  promotedSkillId: string | null;
  updatedAt: number;
}

/** Full gene of `GET /genes/:id`, `POST /genes`, `PATCH /genes/:id`. */
export interface GeneDto extends GeneListItemDto {
  body: string;
  probationUntil: number | null;
  why: string | null;
  signal: LearnSignalKind | null;
  createdAt: number;
}

export interface GeneRevisionDto {
  revision: number;
  name: string;
  purpose: string;
  trigger: string;
  body: string;
  actor: 'user' | 'learner' | 'maintenance';
  createdAt: number;
}

export interface MemoryDto {
  id: string;
  title: string;
  summary: string;
  summaryDerived: boolean;
  body: string;
  tags: string[];
  load: MemoryLoad;
  enabled: boolean;
  status: MemoryStatus;
  source: MemorySource;
  scope: GeneScopeDto;
  why: string | null;
  signal: LearnSignalKind | null;
  stats: { served: number; lastServedAt: number | null };
  createdAt: number;
  updatedAt: number;
}

export interface InboxItemDto {
  kind: 'gene' | 'memory';
  id: string;
  name: string;
  why: string | null;
  signal: LearnSignalKind | null;
  /** First 280 characters of the body. */
  preview: string;
  /** Gene type for genes; `null` for memories. */
  geneType: GeneType | null;
  createdAt: number;
}

export interface InboxDto {
  items: InboxItemDto[];
  total: number;
}

export interface AgentRunDto {
  id: string;
  at: number;
  kind: AgentRunKind;
  status: AgentRunStatus;
  reason: string | null;
  model: string | null;
  keyName: string | null;
  fastLabel: string | null;
  inputTokens: number | null;
  outputTokens: number | null;
  latencyMs: number | null;
  turn: number | null;
  /** Administrator lists only: whose activity this is. */
  userId?: string;
  username?: string | null;
  /** Ids, counts and codes only; a reflection row also carries `advice` (<= 600 chars). */
  detail: Record<string, unknown>;
  /** The member's rating of a reflection advice; `null` = unrated or not an advice row. */
  feedback: 'helpful' | 'noise' | null;
  /** Reflection advice only: did the model see it (`null` for every other row). */
  delivery: 'delivered' | 'waiting' | 'undelivered' | 'legacy' | null;
}

export interface EffectivePrefsDto {
  geneLearning: LearningMode;
  memoryLearning: LearningMode;
}

export interface PrefsDto {
  enabled: boolean;
  reflection: boolean;
  geneUse: boolean;
  memoryUse: boolean;
  /** `null` = inherit the instance default. */
  geneLearning: LearningMode | null;
  memoryLearning: LearningMode | null;
  explicitCommands: boolean;
  /** Remind the member's Agent about gateway capabilities (image, video, speech, stock media). */
  capabilityHints: boolean;
  /** The member's own skill switch (spec SK 5.3). */
  skillUse: boolean;
  /**
   * The member's own graph switch (spec GW §5). `true` reads as "has not refused", not as
   * "the feature is on": `agent_config.graph.enabled` is the gateway switch and the two are
   * ANDed. Without this field the console cannot show what the member actually chose.
   */
  graphUse: boolean;
  onboarded: boolean;
  disabledByAdmin: boolean;
  disabledReason: string | null;
  effective: EffectivePrefsDto;
  /** The model that reviews and learns, with the upstream it runs on; `null` = none configured. */
  fast: { label: string; providerName: string } | null;
  layerOn: boolean;
  /** The instance-level master switch (`agent_config.enabled`). */
  masterOn: boolean;
  /** Times an administrator revealed this user's content (newest first, at most 10). */
  reveals: { at: number }[];
}

export interface OverviewDto {
  counts: {
    genes: { published: number; candidate: number; archived: number };
    memories: { active: number; pending: number };
  };
  week: { injected: number; reviews: number; advice: number; learned: number };
  lastRuns: AgentRunDto[];
  inbox: number;
  layerOn: boolean;
  masterOn: boolean;
  /** Public model names for which at least one feature is on for this member. */
  enabledModels: string[];
  /** Some conversations get no reflection on purpose, to measure whether it helps. */
  reflectionControlGroup: boolean;
  /** `preflight` makes tool-result requests wait briefly for a review (preview cannot show it). */
  reflectionMode: 'after' | 'preflight';
}

export interface PreviewDto {
  plan: {
    features: Record<AgentFeature, boolean>;
    skipped: Partial<Record<AgentFeature | 'learning', SkipReason>>;
  };
  block: string | null;
  /** What the system read as the last user message (after stripping client envelopes). */
  lastUserText: string;
  manifest: {
    guidance: { id: string; title: string; always: boolean }[];
    genes: { id: string; name: string; score: number; tier: 1 | 2 }[];
    memories: { id: string; title: string; score: number; pinned: boolean }[];
    /** Capability awareness: what was placed (ids and form only; the pass is a placeholder). */
    capability: { ids: string[]; mode: 'card' | 'continue' | 'pointer' | 'reminder' | 'menu'; units: number } | null;
    /** Skill cards placed, with the form that fit - the text stays in `block` only. */
    skills: { id: string; slug: string; form: 'full' | 'compact'; units: number }[];
    units: number;
    budgetUnits: number;
  };
  degraded: {
    id: string;
    /** `graph` is the node whose segment the sub-pool could not hold (spec GW §2.5). */
    kind: 'gene' | 'memory' | 'guidance' | 'capability' | 'skill' | 'graph';
    reason: string;
  }[];
}

export interface ImportResultDto {
  created: number;
  skipped: number;
  errors: { index: number; code: string }[];
}

/* ---- client self-check -------------------------------------------------------------- */

export interface ClientAgentStatusDto {
  layer: 'on' | 'off';
  enabled: boolean;
  subject: boolean;
  user: {
    enabled: boolean;
    reflection: boolean;
    geneUse: boolean;
    memoryUse: boolean;
    geneLearning: LearningMode;
    memoryLearning: LearningMode;
  } | null;
  models: {
    id: string;
    reflection: boolean;
    /** `preflight`: a request may wait for a review; the response header then carries `wait=`. */
    reflectionMode: 'after' | 'preflight';
    gene: boolean;
    memory: boolean;
  }[];
  counts: { genes: number; memories: number; inbox: number };
  /** Capability awareness (spec CA 7.2): will this key's owner be reminded of gateway capabilities. */
  capability: {
    enabled: boolean;
    /** The owner's switches allow it on at least one model. */
    active: boolean;
    sources: { lexicon: boolean; reflection: boolean; gap: boolean };
    pass: boolean;
  };
}

/* ---- administrator ------------------------------------------------------------------ */

export interface BreakerDto {
  state: 'closed' | 'open' | 'half_open';
  failures: number;
  openedAt: number | null;
  retryAt: number | null;
  lastFailure: FastFailure | null;
  maxConsecutiveFailures: number;
  cooldownSec: number;
}

export interface AdminModelRowDto {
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
  /** `null` inherits the global placement. */
  placement: 'tail' | 'system' | null;
  note: string;
  /** A policy row whose model no longer exists in the catalog. */
  orphan: boolean;
}

export interface FastModelOptionsDto {
  providers: { id: string; name: string; protocol: 'anthropic' | 'openai'; enabled: boolean; models: string[] }[];
  routes: { publicModelId: string; displayName: string; enabled: boolean; targets: number }[];
  current: FastTarget | null;
}

export interface FastModelTestDto {
  ok: true;
  label: string;
  latencyMs: number;
  inputTokens: number | null;
  outputTokens: number | null;
  sample: string;
}

/** Injection-shape health: models that look refused by their upstream, and unlisted wrappers. */
export interface CompatDto {
  suspects: { modelId: string; accepted: number; rejected: number }[];
  unknownTags: { tag: string; count: number }[];
  /** Start of the observation window (epoch ms): both lists only cover the time since. */
  since: number;
}

/** Waits added by preflight reviews in the stats window (`null` percentiles: no data). */
export interface PreflightStatsDto {
  count: number;
  timeouts: number;
  p50Ms: number | null;
  p95Ms: number | null;
  since: number;
}

export interface AdminStatsDto {
  series: { day: string; injected: number; reviews: number; advice: number; learnProposals: number; failures: number }[];
  totals: { injected: number; reviews: number; advice: number; learned: number; failures: number };
  tokens: { input: number; output: number };
  byModel: { modelId: string; count: number }[];
  bySkip: { reason: SkipReason; count: number }[];
  /** Process start (epoch ms): `bySkip` only covers the time since. */
  bySkipSince: number;
  droppedBookkeeping: number;
  preflight: PreflightStatsDto;
  /** Reflection advice in the window by member rating. */
  advice: { helpful: number; noise: number; unrated: number };
  /** Public models with at least one feature on. */
  enabledModels: { modelId: string; reflection: boolean; gene: boolean; memory: boolean }[];
  compat: CompatDto;
}

/** `GET /api/admin/agent/effect`: reflection arm against the control group. */
export interface EffectDto {
  days: number;
  /** Public model id the numbers are limited to; `null` = every model. */
  model: string | null;
  comparison: EffectComparison;
  /** Fast-model tokens over the window (all models: usage has no model axis). */
  fastTokens: number;
  /** Tokens spent per avoided tool failure; `null` unless reflection was shown to help. */
  tokensPerAvoidedFailure: number | null;
  holdoutPercent: number;
  since: number;
}

export interface TierMatrixDto {
  matrix: Record<AgentFeature, Record<AgentTier, boolean>>;
}

export interface AdminUserRowDto {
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

export interface AdminUserDetailDto extends AdminUserRowDto {
  disabledReason: string | null;
  prefs: Omit<PrefsDto, 'reveals' | 'fast' | 'layerOn' | 'masterOn'>;
  usage: { day: string; kind: 'fast' | 'learn'; calls: number; inputTokens: number; outputTokens: number }[];
  /** This user's reflection advice over 30 days by their own rating. */
  advice: { helpful: number; noise: number; unrated: number };
}

export interface AdminContentDto {
  genes: GeneDto[];
  memories: MemoryDto[];
}

/**
 * Types of the member "RSI Evolution" page. These mirror the wire contract of
 * `/api/me/agent/**` (spec 7.3); the readers in `api/agent-shapes.ts` produce them.
 */

export type GeneType = 'knowledge' | 'skill';
export type GeneStatus = 'candidate' | 'published' | 'archived' | 'rejected';
export type GeneTrust = 'human' | 'agent';
export type ScopeKind = 'user' | 'key';
export type LearningMode = 'off' | 'suggest' | 'auto';
export type MemoryLoad = 'pinned' | 'auto' | 'manual';
export type MemorySource = 'user' | 'agent' | 'command' | 'import';
export type SignalKind =
  | 'user_correction'
  | 'explicit_preference'
  | 'recovery'
  | 'periodic'
  | 'import';
export type RunKind = 'inject' | 'reflection' | 'learn' | 'command' | 'maintenance';
export type RunStatus =
  | 'ok'
  | 'advice'
  | 'empty'
  | 'skipped'
  | 'failed'
  | 'dropped'
  | 'timeout'
  | 'invalid_output';
export type GeneFeedbackKind = 'helped' | 'misleading' | 'not_applicable' | 'outdated';
export type GeneTargetStatus = 'published' | 'rejected' | 'archived';
export type AgentFeature = 'reflection' | 'gene' | 'memory';

export const AGENT_TAB_IDS = [
  'overview',
  'genes',
  'memories',
  'inbox',
  'activity',
  'preview',
  'settings',
] as const;
export type AgentTab = (typeof AGENT_TAB_IDS)[number];

export interface GeneStatsDto {
  served: number;
  helped: number;
  misleading: number;
  reinforced: number;
  lastServedAt: number | null;
}

export interface ScopeDto {
  kind: ScopeKind;
  keyId: string | null;
  keyName: string | null;
}

export interface GeneListItem {
  id: string;
  name: string;
  purpose: string;
  trigger: string;
  type: GeneType;
  status: GeneStatus;
  trust: GeneTrust;
  pinned: boolean;
  tags: string[];
  revision: number;
  stats: GeneStatsDto;
  scope: ScopeDto;
  needsReview: boolean;
  /** The skill this gene became, or `null` (spec E §4.5): the console shows "already a skill". */
  promotedSkillId: string | null;
  updatedAt: number;
}

export interface Gene extends GeneListItem {
  body: string;
  probationUntil: number | null;
  why: string | null;
  signal: SignalKind | null;
  createdAt: number;
}

export interface GeneRevision {
  revision: number;
  name: string;
  purpose: string;
  trigger: string;
  body: string;
  actor: 'user' | 'learner' | 'maintenance';
  createdAt: number;
}

export interface Memory {
  id: string;
  title: string;
  summary: string;
  summaryDerived: boolean;
  body: string;
  tags: string[];
  load: MemoryLoad;
  enabled: boolean;
  status: 'active' | 'pending' | 'rejected';
  source: MemorySource;
  scope: ScopeDto;
  why: string | null;
  signal: SignalKind | null;
  updatedAt: number;
  createdAt: number;
}

export interface InboxItem {
  kind: 'gene' | 'memory';
  id: string;
  name: string;
  why: string | null;
  signal: SignalKind | null;
  preview: string;
  geneType: GeneType | null;
  createdAt: number;
}

export interface Inbox {
  items: InboxItem[];
  total: number;
}

/** A member's rating of one reflection advice. */
export type AdviceVerdict = 'helpful' | 'noise';

/** Did the model ever see a reflection advice (spec P3-8). */
export type AdviceDelivery = 'delivered' | 'waiting' | 'undelivered' | 'legacy';
export const ADVICE_DELIVERIES: readonly AdviceDelivery[] = [
  'delivered',
  'waiting',
  'undelivered',
  'legacy',
] as const;

export type { MemberGuidance, MemberGuidanceItem } from '@/components/console/intelligence/guidance-types';

export interface AgentRun {
  id: string;
  at: number;
  kind: RunKind;
  status: RunStatus;
  reason: string | null;
  model: string | null;
  keyName: string | null;
  fastLabel: string | null;
  inputTokens: number | null;
  outputTokens: number | null;
  latencyMs: number | null;
  turn: number | null;
  detail: Record<string, unknown>;
  /** The member's rating of this advice; `null` = unrated or not an advice row. */
  feedback: AdviceVerdict | null;
  /** Reflection advice only; `null` for every other row (and for a server that predates it). */
  delivery: AdviceDelivery | null;
}

export interface AgentPrefs {
  enabled: boolean;
  reflection: boolean;
  geneUse: boolean;
  memoryUse: boolean;
  /** Deliver this member's published skills with their requests (`agent_user_prefs.skill_use`). */
  skillUse: boolean;
  /**
   * Let the platform put this member's Agent inside a configured workflow
   * (`agent_user_prefs.graph_use`). `true` is "has not refused", not "the feature is on".
   */
  graphUse: boolean;
  geneLearning: LearningMode | null;
  memoryLearning: LearningMode | null;
  explicitCommands: boolean;
  /** Remind this member's Agent about gateway capabilities (image, video, speech, stock media). */
  capabilityHints: boolean;
  onboarded: boolean;
  disabledByAdmin: boolean;
  disabledReason: string | null;
  effective: { geneLearning: LearningMode; memoryLearning: LearningMode };
  fast: { label: string; providerName: string } | null;
  layerOn: boolean;
  masterOn: boolean;
  reveals: number[];
}

/** The subset of prefs a `PATCH /prefs` accepts. */
export interface PrefsPatch {
  enabled?: boolean;
  reflection?: boolean;
  geneUse?: boolean;
  memoryUse?: boolean;
  skillUse?: boolean;
  /** Let the platform put this member's Agent inside a configured workflow (spec GW §5). */
  graphUse?: boolean;
  geneLearning?: LearningMode | null;
  memoryLearning?: LearningMode | null;
  explicitCommands?: boolean;
  capabilityHints?: boolean;
  onboard?: boolean;
}

export interface AgentOverview {
  counts: {
    genes: { published: number; candidate: number; archived: number };
    memories: { active: number; pending: number };
  };
  week: { injected: number; reviews: number; advice: number; learned: number };
  lastRuns: AgentRun[];
  inbox: number;
  layerOn: boolean;
  masterOn: boolean;
  enabledModels: string[];
  reflectionMode: 'after' | 'preflight';
  /** Some conversations get no reflection on purpose, to measure whether it helps. */
  reflectionControlGroup: boolean;
}

export interface PreviewResult {
  plan: {
    features: Record<AgentFeature, boolean>;
    skipped: Record<string, string>;
  };
  block: string | null;
  lastUserText: string;
  manifest: {
    guidance: { id: string; title: string; always: boolean }[];
    genes: { id: string; name: string; score: number; tier: 1 | 2 }[];
    memories: { id: string; title: string; score: number; pinned: boolean }[];
    /** What capability awareness placed (ids and form only); `null` when nothing was. */
    capability: PreviewCapability | null;
    /** Skill cards placed: id, slug, the form that fit and its units. Never the text. */
    skills: { id: string; slug: string; form: 'full' | 'compact'; units: number }[];
    units: number;
    budgetUnits: number;
  };
  degraded: { id: string; kind: DegradedKind; reason: string }[];
}

export type CapabilityMode = 'card' | 'continue' | 'pointer' | 'reminder' | 'menu';
export const CAPABILITY_MODES: readonly CapabilityMode[] = [
  'card',
  'continue',
  'pointer',
  'reminder',
  'menu',
];

export interface PreviewCapability {
  ids: string[];
  mode: CapabilityMode;
  units: number;
}

export type DegradedKind = 'gene' | 'memory' | 'guidance' | 'capability';

export interface PreviewMessage {
  role: 'user' | 'assistant';
  text: string;
}

export interface PreviewRequest {
  model: string;
  message: string;
  conversation?: PreviewMessage[];
  /** Tool names the simulated client reports; the router offers a card only to a shell client. */
  toolNames?: string[];
}

export interface ImportResult {
  created: number;
  skipped: number;
  errors: { index: number; code: string }[];
}

export interface Page<T> {
  data: T[];
  nextCursor: string | null;
}

/** Input of `POST /genes` and the editable part of `PATCH /genes/:id`. */
export interface GeneInput {
  type: GeneType;
  name: string;
  purpose: string;
  trigger: string;
  body: string;
  tags: string[];
  scope: { kind: ScopeKind; keyId?: string };
  pinned: boolean;
}

export interface MemoryInput {
  title: string;
  summary: string;
  body: string;
  tags: string[];
  load: MemoryLoad;
  enabled: boolean;
  scope: { kind: ScopeKind; keyId?: string };
}

export type EraseScope = 'all' | 'genes' | 'memories' | 'runs';
export type TransferFormat = 'json' | 'markdown';

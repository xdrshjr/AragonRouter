import type { CapabilityId, MediaFailureCode } from '@/lib/media/types';
import type { Protocol, UserTier } from '@/lib/types';

/** The three augmentations an administrator can switch on per public model. */
export type AgentFeature = 'reflection' | 'gene' | 'memory';
export const AGENT_FEATURES: readonly AgentFeature[] = ['reflection', 'gene', 'memory'] as const;

export type LearningMode = 'off' | 'suggest' | 'auto';
export const LEARNING_MODES: readonly LearningMode[] = ['off', 'suggest', 'auto'] as const;

export type AgentTier = UserTier;

/** Stable veto codes (spec appendix C): renaming one is a breaking change. */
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
  | 'inject_error'
  | 'inject_rejected'
  | 'preflight_busy'
  | 'preflight_slow'
  | 'preflight_aborted'
  | 'reflection_holdout'
  | 'capability_header_off'
  | 'capability_unmet'
  | 'capability_no_executor'
  | 'capability_no_origin'
  | 'capability_pass_failed'
  | 'capability_need_invalid'
  | 'intake_timeout'
  | 'intake_late'
  | 'intake_unparsed'
  | 'intake_busy'
  | 'intake_cooling'
  | 'intake_dedup'
  | 'intake_secret_skip'
  | 'intake_note_rejected'
  | 'intake_stale'
  /* ---- round 3 (spec CG 6.2): capability call closure, memory counters only ---- */
  | 'capability_menu_off'
  | 'capability_menu_superseded'
  | 'capability_menu_no_arrival'
  | 'capability_menu_dedup'
  | 'capability_menu_empty'
  | 'capability_failure_recover'
  | 'capability_failure_escalate'
  | 'capability_failure_wait'
  | 'capability_failure_retry'
  | 'capability_failure_terminal'
  | 'capability_failure_silent'
  | 'capability_usage_trace'
  | 'capability_usage_trace_error'
  /* ---- platform skill library (spec SK 7.6) ---- */
  | 'skill_header_off'
  | 'skill_error'
  | 'skill_user_off'
  | 'skill_master_off'
  /* ---- graph workflows (spec GW 2.4): gates, then the two failure outcomes ---- */
  | 'graph_master_off'
  | 'graph_user_off'
  | 'graph_header_off'
  | 'graph_error'
  | 'graph_trigger_miss'
  | 'graph_no_fast_model'
  | 'graph_trigger_error'
  | 'graph_stale'
  | 'graph_budget';

/**
 * The four `skill_*` skip reasons, in the order the skill gates run (spec R2 §4.4).
 *
 * Mirrored into the skill statistics page so "why did no card ride along" has an answer.
 * Declared here, next to `SkipReason`, and not in `skips.ts`: that module writes the
 * activity rows, and pulling it into a read path would only add an edge.
 */
export const SKILL_SKIP_REASONS: readonly SkipReason[] = [
  'skill_master_off',
  'skill_user_off',
  'skill_header_off',
  'skill_error',
] as const;

/**
 * The graph skip reasons, in the order the gates run (spec GW 2.4, mirroring
 * {@link SKILL_SKIP_REASONS}): the four gate words answer "why did no graph ride along", and
 * the five outcome words answer "it was nominated, then what happened".
 *
 * Declared here, next to `SkipReason`, for the same reason the skill list is: the statistics
 * page reads it, and `skips.ts` is the writer - pulling the writer into a read path would only
 * add an edge.
 */
export const GRAPH_SKIP_REASONS: readonly SkipReason[] = [
  'graph_master_off',
  'graph_user_off',
  'graph_header_off',
  'graph_error',
  'graph_trigger_miss',
  'graph_no_fast_model',
  'graph_trigger_error',
  'graph_stale',
  'graph_budget',
] as const;

/** Reasons that are written to the activity stream (everything else is only counted). */
export const PERSISTED_SKIP_REASONS: readonly SkipReason[] = [
  'breaker_open',
  'quota_exhausted',
  'no_user_tail',
  'plan_error',
  'inject_error',
  'inject_rejected',
] as const;

export type FastFailure =
  | 'no_target'
  | 'breaker_open'
  | 'timeout'
  | 'upstream_error'
  | 'no_credential'
  | 'egress_unavailable'
  | 'bad_response'
  | 'aborted';

export type FastTarget =
  | { kind: 'provider'; providerId: string; modelId: string }
  | { kind: 'route'; publicModelId: string };

export interface ResolvedFastTarget {
  target: FastTarget;
  /** Display label: never carries credential information. */
  label: string;
  protocol: Protocol;
}

export interface ReflectionSettings {
  mode: 'after' | 'preflight';
  everyTurns: number;
  contextTurns: number;
  maxChars: number;
  maxPerConversation: number;
  when: 'agentic' | 'always';
  focus: string;
  ttlSec: number;
}

/** Where the envelope goes: after the last user turn's content, or into the system prompt. */
export type Placement = 'tail' | 'system';

export interface AgentPlan {
  userId: string;
  keyId: string;
  modelKey: string;
  isAdmin: boolean;
  /** The member's tier; organization guidance is filtered by it (spec P3-5.4). */
  tier: AgentTier;
  /** Organization guidance rides along on this request (`config.guidance.enabled`). */
  guidance: boolean;
  features: Record<AgentFeature, boolean>;
  /**
   * Capability awareness rides along (spec CA 5.3): the reflection *feature* is allowed for this
   * member and model and `config.capability.enabled` is on. It does not need the fast model.
   */
  capability: boolean;
  /**
   * Skill cards ride along (spec SK 5.3): `skill.enabled` is on, the request did not send
   * `x-aragon-skills: off`, and the member did not switch their own skills off. It never
   * needs the fast model, reflection or the breaker.
   */
  skill: boolean;
  /**
   * Graph workflows ride along (spec GW §2.4): `graph.enabled` is on, the request did not send
   * `x-aragon-graph: off`, the member did not switch their own workflows off, and there is at
   * least one candidate slot. It never needs the fast model - a nomination without a judgement
   * still parks the candidate for the next reflection beat.
   */
  graph: boolean;
  learning: { gene: LearningMode; memory: LearningMode };
  fast: ResolvedFastTarget | null;
  reflection: ReflectionSettings;
  placement: Placement;
  skipped: Partial<Record<AgentFeature | 'learning' | 'graph', SkipReason>>;
}

/* ---- neutral conversation (digest/messages.ts parses into these) ------------------- */

export interface ToolCallSketch {
  id: string | null;
  name: string;
  arg: string;
  /**
   * Capabilities this call reached, found on the untruncated input at parse time (spec CA2
   * 15.4.3): `arg` is clipped to 120 characters, so a command that puts a 168-character pass
   * before the URL would otherwise never show its endpoint.
   */
  media?: CapabilityId[];
}

export interface ToolResultSketch {
  id: string | null;
  isError: boolean;
  preview: string;
  /**
   * The media error code found on the untruncated result text at parse time (spec CG 4.4):
   * `preview` keeps only the first 160 characters, and the code sits *after* `message` in
   * `{ error: { message, code } }`, so it would otherwise be invisible.
   */
  mediaCode?: MediaFailureCode;
  /**
   * The gateway's `retryable` verdict, read from the same untruncated text (spec CG 4.7). It sits
   * *after* the code in `{ message, code, ...extra }`, so it is the field the 160-character preview
   * loses first; reading it from the preview is what silently turns a free retry into a wait.
   */
  mediaRetryable?: boolean;
  /**
   * The capability a job body names about itself (`"capability":"ai_video"`), read from the same
   * untruncated text: a polling result prints `/media/jobs/`, which every asynchronous capability
   * shares, so the path alone cannot attribute it (spec CG 4.7).
   */
  mediaCapability?: CapabilityId;
}

export interface NeutralMessage {
  role: 'user' | 'assistant' | 'tool' | 'system';
  text: string;
  toolCalls: ToolCallSketch[];
  toolResults: ToolResultSketch[];
}

export type TailKind = 'user_text' | 'tool_result' | 'assistant' | 'empty';

export interface NeutralConversation {
  protocol: Protocol;
  messages: NeutralMessage[];
  goal: string;
  lastUserText: string;
  lastUserBlock: string;
  /**
   * The new task as typed: head and tail of the last user block (spec CA2 15.4.3). Only set when
   * the tail is user text; read it through `taskTextOf` so a hand-written fixture still works.
   */
  taskText?: string;
  tailKind: TailKind;
  hasTools: boolean;
  /** Names of the tools the client declared plus the ones it already called (spec CA 5.2). */
  toolNames: string[];
  assistantTurns: number;
}

export interface TurnFrameTool {
  name: string;
  arg: string;
  isError: boolean;
  pending: boolean;
}

export interface TurnFrame {
  index: number;
  textTail: string;
  tools: TurnFrameTool[];
}

/** What the tap learned about one finished (or abandoned) response. */
export interface TurnOutcome {
  complete: boolean;
  aborted: boolean;
  status: number;
  textTail: string;
  toolCalls: ToolCallSketch[];
  stopReason: string | null;
}

/* ---- genes and memories ----------------------------------------------------------- */

export type GeneType = 'knowledge' | 'skill';
export type GeneStatus = 'candidate' | 'published' | 'archived' | 'rejected';
export type GeneTrust = 'human' | 'agent';
export type ScopeKind = 'user' | 'key';
export type LearnSignalKind =
  | 'user_correction'
  | 'explicit_preference'
  | 'recovery'
  | 'periodic'
  | 'import';

export interface GeneStats {
  served: number;
  helped: number;
  misleading: number;
  reinforced: number;
  lastServedAt: number | null;
}

export interface Gene {
  id: string;
  userId: string;
  scopeKind: ScopeKind;
  scopeKey: string | null;
  type: GeneType;
  status: GeneStatus;
  trust: GeneTrust;
  pinned: boolean;
  name: string;
  purpose: string;
  trigger: string;
  body: string;
  tags: string[];
  revision: number;
  fingerprint: string;
  stats: GeneStats;
  needsReview: boolean;
  probationUntil: number | null;
  why: string | null;
  signal: LearnSignalKind | null;
  createdAt: number;
  updatedAt: number;
  archivedAt: number | null;
  /** The skill this gene was promoted into, or `null` (spec E §4.5: a one-way snapshot). */
  promotedSkillId: string | null;
}

export type MemoryLoad = 'pinned' | 'auto' | 'manual';
export type MemoryStatus = 'active' | 'pending' | 'rejected';
export type MemorySource = 'user' | 'agent' | 'command' | 'import';

export interface MemoryNote {
  id: string;
  userId: string;
  scopeKind: ScopeKind;
  scopeKey: string | null;
  title: string;
  summary: string;
  summaryDerived: boolean;
  body: string;
  tags: string[];
  load: MemoryLoad;
  enabled: boolean;
  status: MemoryStatus;
  source: MemorySource;
  fingerprint: string;
  stats: { served: number; lastServedAt: number | null };
  why: string | null;
  signal: LearnSignalKind | null;
  createdAt: number;
  updatedAt: number;
}

export type AgentRunKind = 'inject' | 'reflection' | 'learn' | 'command' | 'maintenance';
export type AgentRunStatus =
  | 'ok'
  | 'advice'
  | 'empty'
  | 'skipped'
  | 'failed'
  | 'dropped'
  | 'timeout'
  | 'invalid_output';

export type AgentAuditAction =
  | 'config_update'
  | 'model_policy_update'
  | 'tier_update'
  | 'content_reveal'
  | 'user_disable'
  | 'user_enable'
  | 'user_purge'
  | 'user_erase'
  | 'breaker_reset'
  | 'probe'
  | 'guidance_create'
  | 'guidance_update'
  | 'guidance_delete'
  | 'guidance_import'
  /**
   * C-TRACE: an administrator opened the stored text of one request.
   *
   * A distinct action rather than a reuse of `content_reveal`: that one counts reveals of a
   * member's gene / memory bodies, and folding trace views into it would corrupt the existing
   * "last reveal" reading (spec §9.3).
   */
  | 'trace_reveal'
  /** C-TRACE: an administrator erased a trace on compliance grounds (spec §9.4). */
  | 'trace_erase';

export type { CapabilityId } from '@/lib/media/types';
export type { Protocol };

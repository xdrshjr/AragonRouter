import { readSetting, writeSetting } from '@/lib/settings';
import { CAPABILITY_LIMITS } from '@/lib/agent/limits';
import { CAPABILITY_IDS, isCapabilityId, type CapabilityId } from '@/lib/media/types';
import {
  AGENT_FEATURES,
  LEARNING_MODES,
  type AgentFeature,
  type FastTarget,
  type LearningMode,
} from '@/lib/agent/types';

/** `settings` key that stores the JSON blob. */
export const AGENT_CONFIG_KEY = 'agent_config';
const CACHE_MS = 2000;

/**
 * Platform skill library (spec SK 5.6): off by default, so an upgrade changes nothing.
 * `budgetUnits` is the card sub-pool, `retrieveTopK` the hard card ceiling, `bodyMaxUnits`
 * the size above which a card is demoted from `full` to `compact`, and `autoFlag` (spec E
 * §4.2.6) whether enough `misleading` verdicts may put a skill into "needs review".
 */
export interface SkillConfig {
  enabled: boolean;
  budgetUnits: number;
  retrieveTopK: number;
  bodyMaxUnits: number;
  autoFlag: boolean;
}

/**
 * Graph workflows (spec GW §2.5, §2.4, §2.7): off by default, so an upgrade changes nothing.
 *
 * `budgetUnits` is the graph sub-pool and is reverse-engineered from the worst case - pure
 * Chinese costs two units per character, so 1600 units is about 800 characters of Chinese,
 * which is what one node header plus goal/do/done-when/then actually needs. `triggerTopK` is
 * the nomination ceiling, `triggerImmediateScore` the score below which no model is called at
 * all (the deferred path), `maxTurnsPerRun` the hard stop against a run that never ends, and
 * `revisionKeep` how many versions the history keeps.
 */
export interface GraphConfig {
  enabled: boolean;
  budgetUnits: number;
  triggerTopK: number;
  triggerImmediateScore: number;
  maxTurnsPerRun: number;
  revisionKeep: number;
}

/** Capability awareness (spec CA 7.5): off by default, so an upgrade changes nothing. */
export interface CapabilityConfig {
  enabled: boolean;
  sources: { lexicon: boolean; reflection: boolean; gap: boolean; intake: boolean };
  budgetUnits: number;
  maxCards: number;
  stickyTurns: number;
  compactWithinSec: number;
  pass: { enabled: boolean; ttlSec: number };
  /** Public origin printed in the cards; empty means "infer it from the request". */
  publicOrigin: string;
  exclude: CapabilityId[];
  studioPointer: boolean;
  /** Task-intake triage (spec CA2 15.6.1). `enabled` and `followThrough` are independent switches. */
  intake: IntakeConfig;
  /** The deterministic arrival menu (spec CG 4.3): background knowledge, never a pass. */
  menu: MenuConfig;
  /** The failure closure (spec CG 4.5): answer a failed media call with the smallest useful block. */
  failureRecovery: FailureRecoveryConfig;
}

export interface MenuConfig {
  enabled: boolean;
  /** How many capabilities one menu names (1..`menuMaxIdsCeiling`), independent of `maxCards`. */
  maxIds: number;
  /** Arrival threshold for CJK text; lower than the triage's, so "画只猫" counts as a task. */
  minCjkChars: number;
  minChars: number;
}

export interface FailureRecoveryConfig {
  enabled: boolean;
  /** Silent turns a `wait` action buys (1..4). */
  muteTurns: number;
  /** Allow the one parameter-level escalation block per task. */
  escalate: boolean;
}

export interface IntakeConfig {
  /** Ask the fast model about a new task, in the request that carries it. */
  enabled: boolean;
  /** How long a lexicon-blind first request may wait for the answer (clamped to the fast timeout). */
  waitMs: number;
  /** A request the lexicon already matched does not wait: the answer arrives with the next one. */
  detachOnLexiconHit: boolean;
  /** Re-send a compact card on later requests until the Agent has called the capability. */
  followThrough: boolean;
}

export interface AgentConfig {
  version: 1;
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
    /** Percent of conversations that get no reflection, kept as a measuring control (0 = off). */
    holdoutPercent: number;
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
  /** Organization guidance (spec P3-5.3): off by default, so upgrading changes nothing. */
  guidance: { enabled: boolean; budgetUnits: number; retrieveTopK: number };
  capability: CapabilityConfig;
  skill: SkillConfig;
  /** Graph workflows (spec GW): off by default, like every other augmentation. */
  graph: GraphConfig;
  breaker: { maxConsecutiveFailures: number; cooldownSec: number };
  quotas: { fastCallsPerUserPerDay: number; learnPerUserPerDay: number };
  retention: { runsDays: number };
}

export const DEFAULT_AGENT_CONFIG: AgentConfig = {
  version: 1,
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
    holdoutPercent: 0,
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
  guidance: { enabled: false, budgetUnits: 800, retrieveTopK: 2 },
  capability: {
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
    failureRecovery: { enabled: true, muteTurns: CAPABILITY_LIMITS.waitMuteTurns, escalate: true },
  },
  skill: { enabled: false, budgetUnits: 900, retrieveTopK: 2, bodyMaxUnits: 1400, autoFlag: false },
  graph: {
    enabled: false,
    budgetUnits: 1600,
    triggerTopK: 3,
    triggerImmediateScore: 55,
    maxTurnsPerRun: 40,
    revisionKeep: 20,
  },
  breaker: { maxConsecutiveFailures: 5, cooldownSec: 300 },
  quotas: { fastCallsPerUserPerDay: 300, learnPerUserPerDay: 20 },
  retention: { runsDays: 30 },
};

type Rec = Record<string, unknown>;

function rec(value: unknown): Rec {
  return typeof value === 'object' && value !== null && !Array.isArray(value) ? (value as Rec) : {};
}

function int(value: unknown, fallback: number, min: number, max: number): number {
  if (typeof value !== 'number' || !Number.isFinite(value)) return fallback;
  return Math.min(max, Math.max(min, Math.round(value)));
}

function bool(value: unknown, fallback: boolean): boolean {
  return typeof value === 'boolean' ? value : fallback;
}

function pick<T extends string>(value: unknown, allowed: readonly T[], fallback: T): T {
  return typeof value === 'string' && (allowed as readonly string[]).includes(value)
    ? (value as T)
    : fallback;
}

/** Validate a fast target from untrusted JSON; `null` for anything malformed. */
export function clampFastTarget(value: unknown): FastTarget | null {
  const raw = rec(value);
  if (raw.kind === 'provider') {
    const providerId = typeof raw.providerId === 'string' ? raw.providerId.trim() : '';
    const modelId = typeof raw.modelId === 'string' ? raw.modelId.trim() : '';
    if (!providerId || !modelId || providerId.length > 80 || modelId.length > 200) return null;
    return { kind: 'provider', providerId, modelId };
  }
  if (raw.kind === 'route') {
    const publicModelId = typeof raw.publicModelId === 'string' ? raw.publicModelId.trim() : '';
    if (!publicModelId || publicModelId.length > 200) return null;
    return { kind: 'route', publicModelId };
  }
  return null;
}

function clampDefaults(raw: Rec, base: AgentConfig['defaults']): AgentConfig['defaults'] {
  const out = { ...base };
  for (const feature of AGENT_FEATURES) out[feature] = bool(raw[feature], base[feature]);
  return out;
}

function clampReflection(raw: Rec, d: AgentConfig['reflection']): AgentConfig['reflection'] {
  const focus = typeof raw.focus === 'string' ? raw.focus.slice(0, 500) : d.focus;
  return {
    mode: pick(raw.mode, ['after', 'preflight'] as const, d.mode),
    everyTurns: int(raw.everyTurns, d.everyTurns, 1, 20),
    contextTurns: int(raw.contextTurns, d.contextTurns, 1, 8),
    maxChars: int(raw.maxChars, d.maxChars, 100, 1500),
    maxPerConversation: int(raw.maxPerConversation, d.maxPerConversation, 1, 50),
    when: pick(raw.when, ['agentic', 'always'] as const, d.when),
    focus,
    ttlSec: int(raw.ttlSec, d.ttlSec, 60, 3600),
    holdoutPercent: int(raw.holdoutPercent, d.holdoutPercent, 0, 50),
  };
}

function clampGene(raw: Rec, d: AgentConfig['gene']): AgentConfig['gene'] {
  return {
    retrieveTopK: int(raw.retrieveTopK, d.retrieveTopK, 1, 6),
    bodyTopK: int(raw.bodyTopK, d.bodyTopK, 0, 3),
    contextBudgetUnits: int(raw.contextBudgetUnits, d.contextBudgetUnits, 200, 4000),
    perUserCap: int(raw.perUserCap, d.perUserCap, 30, 2000),
    staleDays: int(raw.staleDays, d.staleDays, 14, 365),
    probationDays: int(raw.probationDays, d.probationDays, 0, 30),
  };
}

function clampGuidance(raw: Rec, d: AgentConfig['guidance']): AgentConfig['guidance'] {
  return {
    enabled: bool(raw.enabled, d.enabled),
    budgetUnits: int(raw.budgetUnits, d.budgetUnits, 0, 2000),
    retrieveTopK: int(raw.retrieveTopK, d.retrieveTopK, 0, 5),
  };
}

function clampSkill(raw: Rec, d: SkillConfig): SkillConfig {
  return {
    enabled: bool(raw.enabled, d.enabled),
    budgetUnits: int(raw.budgetUnits, d.budgetUnits, 0, 2000),
    retrieveTopK: int(raw.retrieveTopK, d.retrieveTopK, 0, 5),
    bodyMaxUnits: int(raw.bodyMaxUnits, d.bodyMaxUnits, 200, 2000),
    // Default off, so an upgrade behaves byte for byte as before (spec E §4.2.6).
    autoFlag: bool(raw.autoFlag, d.autoFlag),
  };
}

function clampGraph(raw: Rec, d: GraphConfig): GraphConfig {
  return {
    enabled: bool(raw.enabled, d.enabled),
    // Bounds mirror GRAPH_LIMITS: 0 disables the segment, 2400 is one node's declared ceiling.
    budgetUnits: int(raw.budgetUnits, d.budgetUnits, 0, 2400),
    triggerTopK: int(raw.triggerTopK, d.triggerTopK, 0, 5),
    triggerImmediateScore: int(raw.triggerImmediateScore, d.triggerImmediateScore, 0, 101),
    maxTurnsPerRun: int(raw.maxTurnsPerRun, d.maxTurnsPerRun, 3, 100),
    revisionKeep: int(raw.revisionKeep, d.revisionKeep, 5, 50),
  };
}

const PUBLIC_ORIGIN_MAX = 200;

/** Empty, or an `http(s)://host[:port]` origin without path, query or credentials. */
function clampPublicOrigin(value: unknown, fallback: string): string {
  if (typeof value !== 'string') return fallback;
  const trimmed = value.trim();
  if (trimmed.length === 0) return '';
  if (trimmed.length > PUBLIC_ORIGIN_MAX) return fallback;
  try {
    const url = new URL(trimmed);
    const isHttp = url.protocol === 'http:' || url.protocol === 'https:';
    const isBare = url.pathname === '/' && !url.search && !url.hash && !url.username && !url.password;
    return isHttp && isBare ? url.origin : fallback;
  } catch {
    return fallback;
  }
}

function clampExclude(value: unknown, fallback: CapabilityId[]): CapabilityId[] {
  if (!Array.isArray(value)) return fallback;
  const wanted = new Set(value.filter(isCapabilityId));
  return CAPABILITY_IDS.filter((id) => wanted.has(id));
}

function clampCapability(raw: Rec, d: CapabilityConfig): CapabilityConfig {
  const sources = rec(raw.sources);
  const pass = rec(raw.pass);
  return {
    enabled: bool(raw.enabled, d.enabled),
    sources: {
      lexicon: bool(sources.lexicon, d.sources.lexicon),
      reflection: bool(sources.reflection, d.sources.reflection),
      gap: bool(sources.gap, d.sources.gap),
      intake: bool(sources.intake, d.sources.intake),
    },
    budgetUnits: int(raw.budgetUnits, d.budgetUnits, 400, 4000),
    maxCards: int(raw.maxCards, d.maxCards, 1, CAPABILITY_LIMITS.maxCardsCeiling),
    stickyTurns: int(raw.stickyTurns, d.stickyTurns, 0, 8),
    compactWithinSec: int(raw.compactWithinSec, d.compactWithinSec, 60, 3600),
    pass: { enabled: bool(pass.enabled, d.pass.enabled), ttlSec: int(pass.ttlSec, d.pass.ttlSec, 300, 3600) },
    publicOrigin: clampPublicOrigin(raw.publicOrigin, d.publicOrigin),
    exclude: clampExclude(raw.exclude, d.exclude),
    studioPointer: bool(raw.studioPointer, d.studioPointer),
    intake: clampIntake(rec(raw.intake), d.intake),
    menu: clampMenu(rec(raw.menu), d.menu),
    failureRecovery: clampFailureRecovery(rec(raw.failureRecovery), d.failureRecovery),
  };
}

function clampMenu(raw: Rec, d: MenuConfig): MenuConfig {
  return {
    enabled: bool(raw.enabled, d.enabled),
    maxIds: int(raw.maxIds, d.maxIds, 1, CAPABILITY_LIMITS.menuMaxIdsCeiling),
    minCjkChars: int(raw.minCjkChars, d.minCjkChars, 2, 8),
    minChars: int(raw.minChars, d.minChars, 6, 40),
  };
}

function clampFailureRecovery(raw: Rec, d: FailureRecoveryConfig): FailureRecoveryConfig {
  return {
    enabled: bool(raw.enabled, d.enabled),
    muteTurns: int(raw.muteTurns, d.muteTurns, 1, 4),
    escalate: bool(raw.escalate, d.escalate),
  };
}

function clampIntake(raw: Rec, d: IntakeConfig): IntakeConfig {
  return {
    enabled: bool(raw.enabled, d.enabled),
    waitMs: int(raw.waitMs, d.waitMs, 500, 6000),
    detachOnLexiconHit: bool(raw.detachOnLexiconHit, d.detachOnLexiconHit),
    followThrough: bool(raw.followThrough, d.followThrough),
  };
}

/**
 * The single read/write gate of the configuration (spec 8.3): illegal values fall back to the
 * default, out-of-range values to the nearest bound, unknown keys are dropped, nothing throws.
 * A missing key is the default, so an upgrade needs no migration.
 */
export function clampAgentConfig(input: unknown, base: AgentConfig = DEFAULT_AGENT_CONFIG): AgentConfig {
  const config = clampAgentConfigFields(input, base);
  const { intake } = config.capability;
  // The wait is a bound on the fast call: it can never be longer than the call itself.
  if (intake.waitMs <= config.fast.timeoutMs) return config;
  return { ...config, capability: { ...config.capability, intake: { ...intake, waitMs: config.fast.timeoutMs } } };
}

function clampAgentConfigFields(input: unknown, base: AgentConfig): AgentConfig {
  const raw = rec(input);
  const fast = rec(raw.fast);
  const memory = rec(raw.memory);
  const inject = rec(raw.inject);
  const breaker = rec(raw.breaker);
  const quotas = rec(raw.quotas);
  const userDefaults = rec(raw.userDefaults);
  return {
    version: 1,
    enabled: bool(raw.enabled, base.enabled),
    defaults: clampDefaults(rec(raw.defaults), base.defaults),
    userDefaults: {
      geneLearning: pick(userDefaults.geneLearning, LEARNING_MODES, base.userDefaults.geneLearning),
      memoryLearning: pick(userDefaults.memoryLearning, LEARNING_MODES, base.userDefaults.memoryLearning),
    },
    fast: {
      target: 'target' in fast ? clampFastTarget(fast.target) : base.fast.target,
      timeoutMs: int(fast.timeoutMs, base.fast.timeoutMs, 2000, 60_000),
      preflightTimeoutMs: int(fast.preflightTimeoutMs, base.fast.preflightTimeoutMs, 500, 8000),
    },
    reflection: clampReflection(rec(raw.reflection), base.reflection),
    gene: clampGene(rec(raw.gene), base.gene),
    memory: {
      perUserCap: int(memory.perUserCap, base.memory.perUserCap, 50, 5000),
      contextBudgetUnits: int(memory.contextBudgetUnits, base.memory.contextBudgetUnits, 200, 3000),
      explicitCommands: bool(memory.explicitCommands, base.memory.explicitCommands),
    },
    inject: {
      placement: pick(inject.placement, ['tail', 'system'] as const, base.inject.placement),
      totalBudgetUnits: int(inject.totalBudgetUnits, base.inject.totalBudgetUnits, 500, 8000),
    },
    guidance: clampGuidance(rec(raw.guidance), base.guidance),
    capability: clampCapability(rec(raw.capability), base.capability),
    skill: clampSkill(rec(raw.skill), base.skill),
    graph: clampGraph(rec(raw.graph), base.graph),
    breaker: {
      maxConsecutiveFailures: int(breaker.maxConsecutiveFailures, base.breaker.maxConsecutiveFailures, 2, 20),
      cooldownSec: int(breaker.cooldownSec, base.breaker.cooldownSec, 30, 3600),
    },
    quotas: {
      fastCallsPerUserPerDay: int(quotas.fastCallsPerUserPerDay, base.quotas.fastCallsPerUserPerDay, 0, 10_000),
      learnPerUserPerDay: int(quotas.learnPerUserPerDay, base.quotas.learnPerUserPerDay, 0, 1000),
    },
    retention: { runsDays: int(rec(raw.retention).runsDays, base.retention.runsDays, 7, 365) },
  };
}

/** Deep-merge a partial patch onto `base` and clamp the result (PATCH semantics). */
export function mergeAgentConfig(base: AgentConfig, patch: unknown): AgentConfig {
  return clampAgentConfig(deepMerge(base as unknown as Rec, rec(patch)), base);
}

function deepMerge(base: Rec, patch: Rec): Rec {
  const out: Rec = { ...base };
  for (const [key, value] of Object.entries(patch)) {
    const current = out[key];
    const bothObjects =
      typeof value === 'object' && value !== null && !Array.isArray(value) &&
      typeof current === 'object' && current !== null && !Array.isArray(current);
    out[key] = bothObjects ? deepMerge(current as Rec, value as Rec) : value;
  }
  return out;
}

let cache: { at: number; value: AgentConfig } | null = null;

/** Parse the stored JSON; a corrupt blob reads as the defaults. */
function readStored(): AgentConfig {
  const raw = readSetting(AGENT_CONFIG_KEY);
  if (!raw) return DEFAULT_AGENT_CONFIG;
  try {
    return clampAgentConfig(JSON.parse(raw));
  } catch {
    return DEFAULT_AGENT_CONFIG;
  }
}

/** Cached (2 s) configuration read for the hot path. */
export function loadAgentConfig(now: number = Date.now()): AgentConfig {
  if (cache && now - cache.at < CACHE_MS) return cache.value;
  const value = readStored();
  cache = { at: now, value };
  return value;
}

export function invalidateAgentConfigCache(): void {
  cache = null;
}

/** Persist a configuration (always clamped) and drop the cache. */
export function saveAgentConfig(config: AgentConfig): AgentConfig {
  const clean = clampAgentConfig(config);
  writeSetting(AGENT_CONFIG_KEY, JSON.stringify(clean));
  invalidateAgentConfigCache();
  return clean;
}

/** True when nothing was ever stored: drives the admin onboarding checklist. */
export function isAgentConfigPristine(): boolean {
  return readSetting(AGENT_CONFIG_KEY) === null;
}

import {
  AGENT_FEATURES,
  AGENT_TIERS,
  DEFAULT_CONFIG_VIEW,
  LEARNING_MODES,
  type AdviceTally,
  type AgentConfigView,
  type AgentFeature,
  type AgentStats,
  type AgentTier,
  type BreakerInfo,
  type FastFailure,
  type FastModelOptions,
  type FastModelTestResult,
  type FastTarget,
  type ModelRow,
  type Placement,
  type ProbeRecommendation,
  type ProbeReport,
  type ProbeShapeResult,
  type ProbeVerdict,
  type SkipReason,
  type TierMatrix,
} from '@/components/console/intelligence/intelligence-types';
import {
  CAPABILITY_IDS,
  DEFAULT_CAPABILITY_SETTINGS,
  type CapabilitySettings,
} from '@/components/console/intelligence/capability/capability-types';
import { dataOf, listOf, objectOf } from './airports-shapes';
import {
  protocolShapeError,
  readCount,
  readIdentifier,
  readOptionalCount,
  readOptionalText,
} from './shapes';

/**
 * Wire readers of the Intelligence console. Anything addressable (an id, a model name) that is
 * missing is a protocol fault; everything presentational falls back to a safe default, so one
 * odd field blanks one cell instead of the page.
 */

type Rec = Record<string, unknown>;

export function rec(value: unknown): Rec {
  return value !== null && typeof value === 'object' && !Array.isArray(value) ? (value as Rec) : {};
}

export function num(value: unknown, fallback: number): number {
  return typeof value === 'number' && Number.isFinite(value) ? value : fallback;
}

export function bool(value: unknown, fallback: boolean): boolean {
  return typeof value === 'boolean' ? value : fallback;
}

export function oneOf<T extends string>(value: unknown, allowed: readonly T[], fallback: T): T {
  return typeof value === 'string' && (allowed as readonly string[]).includes(value)
    ? (value as T)
    : fallback;
}

export function text(value: unknown, fallback = ''): string {
  return typeof value === 'string' ? value : fallback;
}

/** A fast target, or `null` for anything that is not one. */
export function readFastTarget(value: unknown): FastTarget | null {
  const raw = rec(value);
  if (raw.kind === 'provider' && typeof raw.providerId === 'string' && typeof raw.modelId === 'string') {
    return { kind: 'provider', providerId: raw.providerId, modelId: raw.modelId };
  }
  if (raw.kind === 'route' && typeof raw.publicModelId === 'string') {
    return { kind: 'route', publicModelId: raw.publicModelId };
  }
  return null;
}

const FAST_FAILURES: readonly FastFailure[] = [
  'no_target',
  'breaker_open',
  'timeout',
  'upstream_error',
  'no_credential',
  'egress_unavailable',
  'bad_response',
  'aborted',
];

export function readFastFailure(value: unknown): FastFailure | null {
  return typeof value === 'string' && (FAST_FAILURES as readonly string[]).includes(value)
    ? (value as FastFailure)
    : null;
}

export function normalizeBreaker(raw: unknown): BreakerInfo {
  const r = rec(raw);
  const fallback = DEFAULT_CONFIG_VIEW.breaker;
  return {
    state: oneOf(r.state, ['closed', 'open', 'half_open'] as const, 'closed'),
    failures: readCount(r.failures),
    openedAt: readOptionalCount(r.openedAt),
    retryAt: readOptionalCount(r.retryAt),
    lastFailure: readFastFailure(r.lastFailure),
    maxConsecutiveFailures: num(r.maxConsecutiveFailures, fallback.maxConsecutiveFailures),
    cooldownSec: num(r.cooldownSec, fallback.cooldownSec),
  };
}

function readDefaults(raw: unknown, base: Record<AgentFeature, boolean>): Record<AgentFeature, boolean> {
  const r = rec(raw);
  return {
    reflection: bool(r.reflection, base.reflection),
    gene: bool(r.gene, base.gene),
    memory: bool(r.memory, base.memory),
  };
}

/** The capability-awareness settings; anything missing or malformed reads as the default. */
export function normalizeCapabilitySettings(raw: unknown): CapabilitySettings {
  const r = rec(raw);
  const d = DEFAULT_CAPABILITY_SETTINGS;
  const sources = rec(r.sources);
  const pass = rec(r.pass);
  const intake = rec(r.intake);
  const menu = rec(r.menu);
  const recovery = rec(r.failureRecovery);
  const exclude = Array.isArray(r.exclude) ? r.exclude : [];
  return {
    enabled: bool(r.enabled, d.enabled),
    sources: {
      lexicon: bool(sources.lexicon, d.sources.lexicon),
      reflection: bool(sources.reflection, d.sources.reflection),
      gap: bool(sources.gap, d.sources.gap),
      intake: bool(sources.intake, d.sources.intake),
    },
    budgetUnits: num(r.budgetUnits, d.budgetUnits),
    maxCards: num(r.maxCards, d.maxCards),
    stickyTurns: num(r.stickyTurns, d.stickyTurns),
    compactWithinSec: num(r.compactWithinSec, d.compactWithinSec),
    pass: { enabled: bool(pass.enabled, d.pass.enabled), ttlSec: num(pass.ttlSec, d.pass.ttlSec) },
    publicOrigin: text(r.publicOrigin, d.publicOrigin),
    exclude: CAPABILITY_IDS.filter((id) => exclude.includes(id)),
    studioPointer: bool(r.studioPointer, d.studioPointer),
    intake: {
      enabled: bool(intake.enabled, d.intake.enabled),
      waitMs: num(intake.waitMs, d.intake.waitMs),
      detachOnLexiconHit: bool(intake.detachOnLexiconHit, d.intake.detachOnLexiconHit),
      followThrough: bool(intake.followThrough, d.intake.followThrough),
    },
    menu: {
      enabled: bool(menu.enabled, d.menu.enabled),
      maxIds: num(menu.maxIds, d.menu.maxIds),
      minCjkChars: num(menu.minCjkChars, d.menu.minCjkChars),
      minChars: num(menu.minChars, d.menu.minChars),
    },
    failureRecovery: {
      enabled: bool(recovery.enabled, d.failureRecovery.enabled),
      muteTurns: num(recovery.muteTurns, d.failureRecovery.muteTurns),
      escalate: bool(recovery.escalate, d.failureRecovery.escalate),
    },
  };
}

/** `GET/PATCH /config`: the clamped configuration, with defaults for anything missing. */
export function normalizeConfig(raw: unknown): AgentConfigView {
  const r = objectOf(raw, 'agent config');
  const d = DEFAULT_CONFIG_VIEW;
  const fast = rec(r.fast);
  const reflection = rec(r.reflection);
  const gene = rec(r.gene);
  const memory = rec(r.memory);
  const inject = rec(r.inject);
  const guidance = rec(r.guidance);
  const breaker = rec(r.breaker);
  const quotas = rec(r.quotas);
  const userDefaults = rec(r.userDefaults);
  const live = r.breaker !== undefined && 'state' in breaker ? normalizeBreaker(breaker) : null;
  return {
    enabled: bool(r.enabled, d.enabled),
    defaults: readDefaults(r.defaults, d.defaults),
    userDefaults: {
      geneLearning: oneOf(userDefaults.geneLearning, LEARNING_MODES, d.userDefaults.geneLearning),
      memoryLearning: oneOf(userDefaults.memoryLearning, LEARNING_MODES, d.userDefaults.memoryLearning),
    },
    fast: {
      target: readFastTarget(fast.target),
      timeoutMs: num(fast.timeoutMs, d.fast.timeoutMs),
      preflightTimeoutMs: num(fast.preflightTimeoutMs, d.fast.preflightTimeoutMs),
    },
    reflection: {
      mode: oneOf(reflection.mode, ['after', 'preflight'] as const, d.reflection.mode),
      everyTurns: num(reflection.everyTurns, d.reflection.everyTurns),
      contextTurns: num(reflection.contextTurns, d.reflection.contextTurns),
      maxChars: num(reflection.maxChars, d.reflection.maxChars),
      maxPerConversation: num(reflection.maxPerConversation, d.reflection.maxPerConversation),
      when: oneOf(reflection.when, ['agentic', 'always'] as const, d.reflection.when),
      focus: text(reflection.focus),
      ttlSec: num(reflection.ttlSec, d.reflection.ttlSec),
    holdoutPercent: num(reflection.holdoutPercent, d.reflection.holdoutPercent),
    },
    gene: {
      retrieveTopK: num(gene.retrieveTopK, d.gene.retrieveTopK),
      bodyTopK: num(gene.bodyTopK, d.gene.bodyTopK),
      contextBudgetUnits: num(gene.contextBudgetUnits, d.gene.contextBudgetUnits),
      perUserCap: num(gene.perUserCap, d.gene.perUserCap),
      staleDays: num(gene.staleDays, d.gene.staleDays),
      probationDays: num(gene.probationDays, d.gene.probationDays),
    },
    memory: {
      perUserCap: num(memory.perUserCap, d.memory.perUserCap),
      contextBudgetUnits: num(memory.contextBudgetUnits, d.memory.contextBudgetUnits),
      explicitCommands: bool(memory.explicitCommands, d.memory.explicitCommands),
    },
    inject: {
      placement: oneOf(inject.placement, ['tail', 'system'] as const, d.inject.placement),
      totalBudgetUnits: num(inject.totalBudgetUnits, d.inject.totalBudgetUnits),
    },
    guidance: {
      enabled: bool(guidance.enabled, d.guidance.enabled),
      budgetUnits: num(guidance.budgetUnits, d.guidance.budgetUnits),
      retrieveTopK: num(guidance.retrieveTopK, d.guidance.retrieveTopK),
    },
    capability: normalizeCapabilitySettings(r.capability),
    breaker: {
      maxConsecutiveFailures: num(breaker.maxConsecutiveFailures, d.breaker.maxConsecutiveFailures),
      cooldownSec: num(breaker.cooldownSec, d.breaker.cooldownSec),
    },
    quotas: {
      fastCallsPerUserPerDay: num(quotas.fastCallsPerUserPerDay, d.quotas.fastCallsPerUserPerDay),
      learnPerUserPerDay: num(quotas.learnPerUserPerDay, d.quotas.learnPerUserPerDay),
    },
    retention: { runsDays: num(rec(r.retention).runsDays, d.retention.runsDays) },
    layerOn: bool(r.layerOn, true),
    breakerState: live,
  };
}

export function readPlacement(value: unknown): Placement | null {
  return value === 'tail' || value === 'system' ? value : null;
}

export function normalizeModelRow(raw: unknown): ModelRow {
  const r = objectOf(raw, 'agent model');
  return {
    modelId: readIdentifier(r.modelId, 'agent model'),
    kind: r.kind === 'route' ? 'route' : 'model',
    reflection: bool(r.reflection, false),
    gene: bool(r.gene, false),
    memory: bool(r.memory, false),
    explicit: bool(r.explicit, false),
    fastOverride: readFastTarget(r.fastOverride),
    reflectionEvery: readOptionalCount(r.reflectionEvery),
    focus: readOptionalText(r.focus),
    placement: readPlacement(r.placement),
    note: text(r.note),
    orphan: bool(r.orphan, false),
  };
}

export function readModelRows(payload: unknown): ModelRow[] {
  return listOf(payload, 'agent models').rows.map(normalizeModelRow);
}

export function normalizeFastOptions(raw: unknown): FastModelOptions {
  const r = objectOf(raw, 'fast model options');
  const providers = Array.isArray(r.providers) ? r.providers : [];
  const routes = Array.isArray(r.routes) ? r.routes : [];
  return {
    providers: providers.map((item) => {
      const p = objectOf(item, 'fast provider');
      return {
        id: readIdentifier(p.id, 'fast provider'),
        name: text(p.name, text(p.id)),
        protocol: p.protocol === 'openai' ? ('openai' as const) : ('anthropic' as const),
        enabled: bool(p.enabled, true),
        models: Array.isArray(p.models)
          ? p.models.filter((m): m is string => typeof m === 'string')
          : [],
      };
    }),
    routes: routes.map((item) => {
      const p = objectOf(item, 'fast route');
      const id = readIdentifier(p.publicModelId, 'fast route');
      return {
        publicModelId: id,
        displayName: text(p.displayName, id),
        enabled: bool(p.enabled, true),
        targets: readCount(p.targets),
      };
    }),
    current: readFastTarget(r.current),
  };
}

export function normalizeFastTest(raw: unknown): FastModelTestResult {
  const r = objectOf(raw, 'fast model test');
  return {
    ok: true,
    label: text(r.label),
    latencyMs: readCount(r.latencyMs),
    inputTokens: readOptionalCount(r.inputTokens),
    outputTokens: readOptionalCount(r.outputTokens),
    sample: text(r.sample),
  };
}

const SKIP_REASONS: readonly SkipReason[] = [
  'preflight_busy', 'preflight_slow', 'preflight_aborted', 'reflection_holdout',
  'layer_off', 'master_off', 'no_subject', 'header_off', 'admin_disabled_user', 'user_off',
  'inject_rejected', 'tier_denied', 'model_not_enabled', 'feature_user_off', 'no_fast_model', 'breaker_open',
  'quota_exhausted', 'no_user_tail', 'already_injected', 'no_conversation', 'plan_error',
  'not_onboarded', 'inject_error',
];

export function readAdviceTally(raw: unknown): AdviceTally {
  const r = rec(raw);
  return { helpful: readCount(r.helpful), noise: readCount(r.noise), unrated: readCount(r.unrated) };
}

function normalizeCompat(raw: unknown): AgentStats['compat'] {
  const r = rec(raw);
  const list = (value: unknown): Rec[] => (Array.isArray(value) ? value.map(rec) : []);
  return {
    suspects: list(r.suspects)
      .filter((p) => typeof p.modelId === 'string' && p.modelId.length > 0)
      .map((p) => ({
        modelId: text(p.modelId),
        accepted: readCount(p.accepted),
        rejected: readCount(p.rejected),
      })),
    unknownTags: list(r.unknownTags)
      .filter((p) => typeof p.tag === 'string' && p.tag.length > 0)
      .map((p) => ({ tag: text(p.tag), count: readCount(p.count) })),
    since: readOptionalCount(r.since),
  };
}

export function normalizeStats(raw: unknown): AgentStats {
  const r = objectOf(raw, 'agent stats');
  const totals = rec(r.totals);
  const tokens = rec(r.tokens);
  const list = (value: unknown): unknown[] => (Array.isArray(value) ? value : []);
  return {
    series: list(r.series).map((item) => {
      const p = rec(item);
      return {
        day: text(p.day),
        injected: readCount(p.injected),
        reviews: readCount(p.reviews),
        advice: readCount(p.advice),
        learnProposals: readCount(p.learnProposals),
        failures: readCount(p.failures),
      };
    }),
    totals: {
      injected: readCount(totals.injected),
      reviews: readCount(totals.reviews),
      advice: readCount(totals.advice),
      learned: readCount(totals.learned),
      failures: readCount(totals.failures),
    },
    tokens: { input: readCount(tokens.input), output: readCount(tokens.output) },
    byModel: list(r.byModel).map((item) => {
      const p = rec(item);
      return { modelId: text(p.modelId), count: readCount(p.count) };
    }),
    bySkip: list(r.bySkip)
      .map((item) => rec(item))
      .filter((p) => (SKIP_REASONS as readonly string[]).includes(String(p.reason)))
      .map((p) => ({ reason: p.reason as SkipReason, count: readCount(p.count) })),
    bySkipSince: readOptionalCount(r.bySkipSince),
    preflight: {
      count: readCount(rec(r.preflight).count),
      timeouts: readCount(rec(r.preflight).timeouts),
      p50Ms: readOptionalCount(rec(r.preflight).p50Ms),
      p95Ms: readOptionalCount(rec(r.preflight).p95Ms),
    },
    droppedBookkeeping: readCount(r.droppedBookkeeping),
    compat: normalizeCompat(r.compat),
    advice: readAdviceTally(r.advice),
    enabledModels: list(r.enabledModels).map((item) => {
      const p = rec(item);
      return {
        modelId: text(p.modelId),
        reflection: bool(p.reflection, false),
        gene: bool(p.gene, false),
        memory: bool(p.memory, false),
      };
    }),
  };
}

const VERDICTS: readonly ProbeVerdict[] = ['accepted', 'rejected', 'inconclusive'];

function readShapeResult(raw: unknown): ProbeShapeResult {
  const r = rec(raw);
  return {
    verdict: oneOf(r.verdict, VERDICTS, 'inconclusive'),
    status: readOptionalCount(r.status),
    excerpt: text(r.excerpt),
    latencyMs: readCount(r.latencyMs),
  };
}

function readRecommendation(value: unknown): ProbeRecommendation {
  return value === 'tail' || value === 'system' || value === 'none' ? value : null;
}

export function normalizeProbeReport(raw: unknown): ProbeReport {
  const r = objectOf(raw, 'probe report');
  const targets = Array.isArray(r.targets) ? r.targets : [];
  return {
    modelId: readIdentifier(r.modelId, 'probe report'),
    at: readCount(r.at),
    skipped: readCount(r.skipped),
    recommendation: readRecommendation(r.recommendation),
    targets: targets.map((item) => {
      const p = rec(item);
      const shapes = rec(p.shapes);
      return {
        label: text(p.label),
        protocol: p.protocol === 'openai' ? ('openai' as const) : ('anthropic' as const),
        shapes: {
          tail_after_tool: readShapeResult(shapes.tail_after_tool),
          system: shapes.system ? readShapeResult(shapes.system) : null,
        },
        recommendation: readRecommendation(p.recommendation),
      };
    }),
  };
}

/** `GET/PUT /tiers`: a matrix where a missing cell reads as allowed. */
export function normalizeTierMatrix(raw: unknown): TierMatrix {
  const r = objectOf(raw, 'tier matrix');
  const matrix = rec(r.matrix);
  const out = {} as TierMatrix;
  for (const feature of AGENT_FEATURES) {
    const row = rec(matrix[feature]);
    out[feature] = {} as Record<AgentTier, boolean>;
    for (const tier of AGENT_TIERS) out[feature][tier] = bool(row[tier], true);
  }
  return out;
}

export function readList<T>(
  payload: unknown,
  what: string,
  map: (raw: unknown) => T,
): { rows: T[]; nextCursor: string | null } {
  const { rows, nextCursor } = listOf(payload, what);
  return { rows: rows.map(map), nextCursor };
}

/** The matrix and the breaker answers wrap one object in `{data}`. */
export function readData(payload: unknown, what: string): unknown {
  const data = dataOf(payload, what);
  if (data === null || typeof data !== 'object') throw protocolShapeError(what);
  return data;
}

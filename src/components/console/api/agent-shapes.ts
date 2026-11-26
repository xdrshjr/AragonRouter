import {
  ADVICE_DELIVERIES,
  CAPABILITY_MODES,
  type AdviceDelivery,
  type DegradedKind,
  type PreviewCapability,
  type AgentFeature,
  type AgentOverview,
  type AgentPrefs,
  type AgentRun,
  type Gene,
  type GeneListItem,
  type GeneRevision,
  type GeneStatsDto,
  type ImportResult,
  type Inbox,
  type InboxItem,
  type LearningMode,
  type Memory,
  type PreviewResult,
  type RunKind,
  type RunStatus,
  type ScopeDto,
  type SignalKind,
} from '@/components/console/agent/agent-types';
import { readIdentifier } from './shapes';

/**
 * Defensive readers for `/api/me/agent/**` payloads (spec 7.3).
 *
 * An id that is missing makes a row nobody can open, so it is a protocol fault; every other
 * field degrades to a harmless default, so a server that adds or drops a field never blanks
 * the page.
 */

type Rec = Record<string, unknown>;

function rec(value: unknown): Rec {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
    ? (value as Rec)
    : {};
}

function text(value: unknown, fallback = ''): string {
  return typeof value === 'string' ? value : fallback;
}

function textOrNull(value: unknown): string | null {
  return typeof value === 'string' && value.length > 0 ? value : null;
}

function num(value: unknown, fallback = 0): number {
  return typeof value === 'number' && Number.isFinite(value) ? value : fallback;
}

function numOrNull(value: unknown): number | null {
  return typeof value === 'number' && Number.isFinite(value) ? value : null;
}

function bool(value: unknown, fallback = false): boolean {
  return typeof value === 'boolean' ? value : fallback;
}

function strings(value: unknown): string[] {
  return Array.isArray(value) ? value.filter((entry): entry is string => typeof entry === 'string') : [];
}

function oneOf<T extends string>(value: unknown, allowed: readonly T[], fallback: T): T {
  return typeof value === 'string' && (allowed as readonly string[]).includes(value)
    ? (value as T)
    : fallback;
}

/** The delivery state of an advice row; anything unknown reads as "not an advice row". */
function deliveryOf(value: unknown): AdviceDelivery | null {
  return typeof value === 'string' && (ADVICE_DELIVERIES as readonly string[]).includes(value)
    ? (value as AdviceDelivery)
    : null;
}

function degradedKind(value: unknown): DegradedKind {
  if (value === 'memory' || value === 'guidance' || value === 'capability') return value;
  return 'gene';
}

const SIGNALS = [
  'user_correction',
  'explicit_preference',
  'recovery',
  'periodic',
  'import',
] as const;
const RUN_KINDS = ['inject', 'reflection', 'learn', 'command', 'maintenance'] as const;
const RUN_STATUSES = [
  'ok',
  'advice',
  'empty',
  'skipped',
  'failed',
  'dropped',
  'timeout',
  'invalid_output',
] as const;
const LEARNING = ['off', 'suggest', 'auto'] as const;
const GENE_STATUSES = ['candidate', 'published', 'archived', 'rejected'] as const;

function signalOrNull(value: unknown): SignalKind | null {
  return typeof value === 'string' && (SIGNALS as readonly string[]).includes(value)
    ? (value as SignalKind)
    : null;
}

function learningOrNull(value: unknown): LearningMode | null {
  return typeof value === 'string' && (LEARNING as readonly string[]).includes(value)
    ? (value as LearningMode)
    : null;
}

function readScope(value: unknown): ScopeDto {
  const raw = rec(value);
  return {
    kind: raw.kind === 'key' ? 'key' : 'user',
    keyId: textOrNull(raw.keyId),
    keyName: textOrNull(raw.keyName),
  };
}

function readStats(value: unknown): GeneStatsDto {
  const raw = rec(value);
  return {
    served: num(raw.served),
    helped: num(raw.helped),
    misleading: num(raw.misleading),
    reinforced: num(raw.reinforced),
    lastServedAt: numOrNull(raw.lastServedAt),
  };
}

/** One row of `GET /genes` (no body). */
export function normalizeGeneListItem(value: unknown): GeneListItem {
  const raw = rec(value);
  return {
    id: readIdentifier(raw.id, 'gene'),
    name: text(raw.name),
    purpose: text(raw.purpose),
    trigger: text(raw.trigger),
    type: raw.type === 'skill' ? 'skill' : 'knowledge',
    status: oneOf(raw.status, GENE_STATUSES, 'published'),
    trust: raw.trust === 'agent' ? 'agent' : 'human',
    pinned: bool(raw.pinned),
    tags: strings(raw.tags),
    revision: num(raw.revision, 1),
    stats: readStats(raw.stats),
    scope: readScope(raw.scope),
    needsReview: bool(raw.needsReview),
    // An older server does not send it; `null` then means "nobody can tell", which reads as
    // "not promoted yet" and simply keeps the button available.
    promotedSkillId: textOrNull(raw.promotedSkillId),
    updatedAt: num(raw.updatedAt),
  };
}

/** The full gene of `GET/POST/PATCH /genes/:id`. */
export function normalizeGene(value: unknown): Gene {
  const raw = rec(value);
  return {
    ...normalizeGeneListItem(value),
    body: text(raw.body),
    probationUntil: numOrNull(raw.probationUntil),
    why: textOrNull(raw.why),
    signal: signalOrNull(raw.signal),
    createdAt: num(raw.createdAt),
  };
}

export function normalizeRevision(value: unknown): GeneRevision {
  const raw = rec(value);
  return {
    revision: num(raw.revision, 1),
    name: text(raw.name),
    purpose: text(raw.purpose),
    trigger: text(raw.trigger),
    body: text(raw.body),
    actor: oneOf(raw.actor, ['user', 'learner', 'maintenance'] as const, 'user'),
    createdAt: num(raw.createdAt),
  };
}

export function normalizeMemory(value: unknown): Memory {
  const raw = rec(value);
  return {
    id: readIdentifier(raw.id, 'memory'),
    title: text(raw.title),
    summary: text(raw.summary),
    summaryDerived: bool(raw.summaryDerived),
    body: text(raw.body),
    tags: strings(raw.tags),
    load: oneOf(raw.load, ['pinned', 'auto', 'manual'] as const, 'auto'),
    enabled: bool(raw.enabled, true),
    status: oneOf(raw.status, ['active', 'pending', 'rejected'] as const, 'active'),
    source: oneOf(raw.source, ['user', 'agent', 'command', 'import'] as const, 'user'),
    scope: readScope(raw.scope),
    why: textOrNull(raw.why),
    signal: signalOrNull(raw.signal),
    updatedAt: num(raw.updatedAt),
    createdAt: num(raw.createdAt),
  };
}

function normalizeInboxItem(value: unknown): InboxItem {
  const raw = rec(value);
  return {
    kind: raw.kind === 'memory' ? 'memory' : 'gene',
    id: readIdentifier(raw.id, 'inbox item'),
    name: text(raw.name),
    why: textOrNull(raw.why),
    signal: signalOrNull(raw.signal),
    preview: text(raw.preview),
    geneType: raw.geneType === 'skill' ? 'skill' : raw.geneType === 'knowledge' ? 'knowledge' : null,
    createdAt: num(raw.createdAt),
  };
}

export function normalizeInbox(value: unknown): Inbox {
  const raw = rec(value);
  const items = Array.isArray(raw.items) ? raw.items.map(normalizeInboxItem) : [];
  return { items, total: num(raw.total, items.length) };
}

export function normalizeRun(value: unknown): AgentRun {
  const raw = rec(value);
  return {
    id: readIdentifier(raw.id, 'activity row'),
    at: num(raw.at),
    kind: oneOf<RunKind>(raw.kind, RUN_KINDS, 'inject'),
    status: oneOf<RunStatus>(raw.status, RUN_STATUSES, 'ok'),
    reason: textOrNull(raw.reason),
    model: textOrNull(raw.model),
    keyName: textOrNull(raw.keyName),
    fastLabel: textOrNull(raw.fastLabel),
    inputTokens: numOrNull(raw.inputTokens),
    outputTokens: numOrNull(raw.outputTokens),
    latencyMs: numOrNull(raw.latencyMs),
    turn: numOrNull(raw.turn),
    detail: rec(raw.detail),
    feedback: raw.feedback === 'helpful' || raw.feedback === 'noise' ? raw.feedback : null,
    delivery: deliveryOf(raw.delivery),
  };
}

export function normalizePrefs(value: unknown): AgentPrefs {
  const raw = rec(value);
  const effective = rec(raw.effective);
  const fast = rec(raw.fast);
  const reveals = Array.isArray(raw.reveals) ? raw.reveals : [];
  return {
    enabled: bool(raw.enabled, true),
    reflection: bool(raw.reflection, true),
    geneUse: bool(raw.geneUse, true),
    memoryUse: bool(raw.memoryUse, true),
    skillUse: bool(raw.skillUse, true),
    graphUse: bool(raw.graphUse, true),
    geneLearning: learningOrNull(raw.geneLearning),
    memoryLearning: learningOrNull(raw.memoryLearning),
    explicitCommands: bool(raw.explicitCommands, true),
    capabilityHints: bool(raw.capabilityHints, true),
    onboarded: bool(raw.onboarded),
    disabledByAdmin: bool(raw.disabledByAdmin),
    disabledReason: textOrNull(raw.disabledReason),
    effective: {
      geneLearning: learningOrNull(effective.geneLearning) ?? 'off',
      memoryLearning: learningOrNull(effective.memoryLearning) ?? 'off',
    },
    fast:
      typeof fast.label === 'string' && fast.label.length > 0
        ? { label: fast.label, providerName: text(fast.providerName) }
        : null,
    layerOn: bool(raw.layerOn, true),
    masterOn: bool(raw.masterOn, true),
    reveals: reveals.flatMap((entry) => {
      const at = typeof entry === 'number' ? entry : numOrNull(rec(entry).at);
      return at === null ? [] : [at];
    }),
  };
}

export function normalizeOverview(value: unknown): AgentOverview {
  const raw = rec(value);
  const counts = rec(raw.counts);
  const genes = rec(counts.genes);
  const memories = rec(counts.memories);
  const week = rec(raw.week);
  return {
    counts: {
      genes: {
        published: num(genes.published),
        candidate: num(genes.candidate),
        archived: num(genes.archived),
      },
      memories: { active: num(memories.active), pending: num(memories.pending) },
    },
    week: {
      injected: num(week.injected),
      reviews: num(week.reviews),
      advice: num(week.advice),
      learned: num(week.learned),
    },
    lastRuns: Array.isArray(raw.lastRuns) ? raw.lastRuns.map(normalizeRun) : [],
    inbox: num(raw.inbox),
    layerOn: bool(raw.layerOn, true),
    masterOn: bool(raw.masterOn, true),
    enabledModels: strings(raw.enabledModels),
    reflectionMode: raw.reflectionMode === 'preflight' ? 'preflight' : 'after',
    reflectionControlGroup: bool(raw.reflectionControlGroup, false),
  };
}

/** What capability awareness placed in a preview; anything malformed reads as "nothing". */
export function previewCapability(value: unknown): PreviewCapability | null {
  const raw = rec(value);
  const mode = CAPABILITY_MODES.find((entry) => entry === raw.mode);
  if (mode === undefined) return null;
  return { ids: strings(raw.ids), mode, units: num(raw.units) };
}

export function normalizePreview(value: unknown): PreviewResult {
  const raw = rec(value);
  const plan = rec(raw.plan);
  const features = rec(plan.features);
  const skippedRaw = rec(plan.skipped);
  const manifest = rec(raw.manifest);
  const skipped: Record<string, string> = {};
  for (const [key, reason] of Object.entries(skippedRaw)) {
    if (typeof reason === 'string') skipped[key] = reason;
  }
  const featureFlag = (name: AgentFeature): boolean => bool(features[name]);
  return {
    plan: {
      features: {
        reflection: featureFlag('reflection'),
        gene: featureFlag('gene'),
        memory: featureFlag('memory'),
      },
      skipped,
    },
    block: textOrNull(raw.block),
    lastUserText: text(raw.lastUserText),
    manifest: {
      guidance: (Array.isArray(manifest.guidance) ? manifest.guidance : []).map((entry) => {
        const item = rec(entry);
        return { id: text(item.id), title: text(item.title), always: bool(item.always) };
      }),
      genes: (Array.isArray(manifest.genes) ? manifest.genes : []).map((entry) => {
        const item = rec(entry);
        return {
          id: text(item.id),
          name: text(item.name),
          score: num(item.score),
          tier: item.tier === 2 ? (2 as const) : (1 as const),
        };
      }),
      memories: (Array.isArray(manifest.memories) ? manifest.memories : []).map((entry) => {
        const item = rec(entry);
        return {
          id: text(item.id),
          title: text(item.title, text(item.name)),
          score: num(item.score),
          pinned: bool(item.pinned),
        };
      }),
      capability: previewCapability(manifest.capability),
      skills: (Array.isArray(manifest.skills) ? manifest.skills : []).map((entry) => {
        const item = rec(entry);
        return {
          id: text(item.id),
          slug: text(item.slug, text(item.id)),
          form: item.form === 'full' ? ('full' as const) : ('compact' as const),
          units: num(item.units),
        };
      }),
      units: num(manifest.units),
      budgetUnits: num(manifest.budgetUnits),
    },
    degraded: (Array.isArray(raw.degraded) ? raw.degraded : []).map((entry) => {
      const item = rec(entry);
      return {
        id: text(item.id),
        kind: degradedKind(item.kind),
        reason: text(item.reason),
      };
    }),
  };
}

export function normalizeImportResult(value: unknown): ImportResult {
  const raw = rec(value);
  return {
    created: num(raw.created),
    skipped: num(raw.skipped),
    errors: (Array.isArray(raw.errors) ? raw.errors : []).map((entry) => {
      const item = rec(entry);
      return { index: num(item.index), code: text(item.code, 'unknown') };
    }),
  };
}

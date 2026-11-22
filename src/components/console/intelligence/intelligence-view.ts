import {
  MIN_RATED_ADVICE,
  type AdviceTally,
  type AgentConfigPatch,
  type AgentConfigView,
  type AgentFeature,
  type AgentStats,
  type BreakerInfo,
  type FastModelOptions,
  type FastTarget,
  type ModelRow,
} from '@/components/console/intelligence/intelligence-types';

/** Pure helpers of the Intelligence panel: filtering, optimistic edits, clamps and geometry. */

export const TAB_IDS = [
  'overview',
  'models',
  'fastModel',
  'tiers',
  'guidance',
  'capability',
  'users',
  'activity',
  'advanced',
] as const;
export type TabId = (typeof TAB_IDS)[number];

/** The URL spelling of each tab (`?tab=fast-model`), kept apart from the i18n-key spelling. */
const TAB_SLUGS: Readonly<Record<TabId, string>> = {
  overview: 'overview',
  models: 'models',
  fastModel: 'fast-model',
  tiers: 'tiers',
  guidance: 'guidance',
  capability: 'capability',
  users: 'users',
  activity: 'activity',
  advanced: 'advanced',
};

/** The tab a `?tab=` query names; anything unknown opens the overview. */
export function readTabFromSearch(search: string): TabId {
  const slug = new URLSearchParams(search).get('tab');
  const found = TAB_IDS.find((id) => TAB_SLUGS[id] === slug);
  return found ?? 'overview';
}

/** The query string that selects a tab (empty for the default tab). */
export function tabSearch(tab: TabId): string {
  return tab === 'overview' ? '' : `?tab=${TAB_SLUGS[tab]}`;
}

/* ---- model rows ---- */

export type ModelState = 'on' | 'off' | 'unset';
export type ModelKind = 'all' | 'model' | 'route';
export type ModelStateFilter = 'all' | ModelState;

/** `unset` rows follow the instance defaults; the others have an explicit policy row. */
export function modelState(row: ModelRow): ModelState {
  if (!row.explicit) return 'unset';
  return row.reflection || row.gene || row.memory ? 'on' : 'off';
}

export interface ModelFilter {
  query: string;
  state: ModelStateFilter;
  kind: ModelKind;
}

export function filterModelRows(rows: readonly ModelRow[], filter: ModelFilter): ModelRow[] {
  const needle = filter.query.trim().toLowerCase();
  return rows.filter((row) => {
    if (needle && !row.modelId.toLowerCase().includes(needle)) return false;
    if (filter.kind !== 'all' && row.kind !== filter.kind) return false;
    return filter.state === 'all' || modelState(row) === filter.state;
  });
}

/** The row with one switch flipped; the other rows keep their identity (cheap re-render). */
export function withFeature(
  rows: readonly ModelRow[],
  modelId: string,
  feature: AgentFeature,
  value: boolean,
): ModelRow[] {
  return rows.map((row) =>
    row.modelId === modelId ? { ...row, [feature]: value, explicit: true } : row,
  );
}

export type ModelPreset = 'off' | 'light' | 'full';

export const PRESET_SWITCHES: Readonly<Record<ModelPreset, Record<AgentFeature, boolean>>> = {
  off: { reflection: false, gene: false, memory: false },
  light: { reflection: false, gene: true, memory: true },
  full: { reflection: true, gene: true, memory: true },
};

export function withPreset(
  rows: readonly ModelRow[],
  modelIds: ReadonlySet<string>,
  preset: ModelPreset,
): ModelRow[] {
  const switches = PRESET_SWITCHES[preset];
  return rows.map((row) =>
    modelIds.has(row.modelId) ? { ...row, ...switches, explicit: true } : row,
  );
}

/** Put back the rows a failed optimistic write touched, leaving unrelated edits alone. */
export function restoreRows(
  current: readonly ModelRow[],
  before: readonly ModelRow[],
  modelIds: ReadonlySet<string>,
): ModelRow[] {
  const originals = new Map(before.map((row) => [row.modelId, row]));
  return current.map((row) => (modelIds.has(row.modelId) ? (originals.get(row.modelId) ?? row) : row));
}

/** True when reflection is on for some row although no fast model is configured. */
export function needsFastModelHint(row: ModelRow, hasFastModel: boolean): boolean {
  return row.reflection && !hasFastModel;
}

/** Selection helpers: toggling one id, or all visible ids. */
export function toggleId(selected: ReadonlySet<string>, id: string): Set<string> {
  const next = new Set(selected);
  if (next.has(id)) next.delete(id);
  else next.add(id);
  return next;
}

export function toggleAll(
  selected: ReadonlySet<string>,
  visible: readonly ModelRow[],
): Set<string> {
  const allSelected = visible.length > 0 && visible.every((row) => selected.has(row.modelId));
  return allSelected ? new Set() : new Set(visible.map((row) => row.modelId));
}

/* ---- fast model ---- */

export function describeTarget(target: FastTarget | null, options: FastModelOptions | null): string | null {
  if (!target) return null;
  if (target.kind === 'route') return target.publicModelId;
  const provider = options?.providers.find((item) => item.id === target.providerId);
  return `${provider?.name ?? target.providerId} / ${target.modelId}`;
}

/** True when the target names something that can be saved. */
export function isCompleteTarget(target: FastTarget | null): target is FastTarget {
  if (!target) return false;
  if (target.kind === 'route') return target.publicModelId.trim().length > 0;
  return target.providerId.trim().length > 0 && target.modelId.trim().length > 0;
}

export function sameTarget(a: FastTarget | null, b: FastTarget | null): boolean {
  if (a === null || b === null) return a === b;
  if (a.kind !== b.kind) return false;
  if (a.kind === 'route' && b.kind === 'route') return a.publicModelId === b.publicModelId;
  return (
    a.kind === 'provider' &&
    b.kind === 'provider' &&
    a.providerId === b.providerId &&
    a.modelId === b.modelId
  );
}

/* ---- onboarding checklist ---- */

export type ChecklistStep = 'fast' | 'models' | 'master';

export interface ChecklistItem {
  step: ChecklistStep;
  done: boolean;
  tab: TabId | null;
}

export function checklistItems(config: AgentConfigView, stats: AgentStats | null): ChecklistItem[] {
  return [
    { step: 'fast', done: config.fast.target !== null, tab: 'fastModel' },
    { step: 'models', done: (stats?.enabledModels.length ?? 0) > 0, tab: 'models' },
    { step: 'master', done: config.enabled, tab: null },
  ];
}

/** The checklist is shown until all three steps are done. */
export function showChecklist(items: readonly ChecklistItem[]): boolean {
  return items.some((item) => !item.done);
}

/* ---- overview numbers ---- */

/** `null` renders as an em dash: no data is not the same as zero. */
export function seriesValues(
  stats: AgentStats | null,
  pick: (point: AgentStats['series'][number]) => number,
): number[] | null {
  if (!stats || stats.series.length === 0) return null;
  return stats.series.map(pick);
}

/** SVG polyline points for a sparkline inside `width` x `height` (with a 2 px inset). */
export function sparkPoints(values: readonly number[], width: number, height: number): string {
  if (values.length === 0) return '';
  const max = Math.max(...values, 1);
  const inset = 2;
  const usableH = height - inset * 2;
  const step = values.length > 1 ? (width - inset * 2) / (values.length - 1) : 0;
  return values
    .map((value, index) => {
      const x = values.length > 1 ? inset + step * index : width / 2;
      const y = inset + usableH - (value / max) * usableH;
      return `${x.toFixed(1)},${y.toFixed(1)}`;
    })
    .join(' ');
}

export interface SkipBar {
  reason: AgentStats['bySkip'][number]['reason'];
  count: number;
  percent: number;
}

/** Percent of all skipped requests per reason, largest first (top `limit`). */
export function skipBars(bySkip: AgentStats['bySkip'], limit = 6): SkipBar[] {
  const total = bySkip.reduce((sum, item) => sum + item.count, 0);
  if (total === 0) return [];
  return [...bySkip]
    .sort((a, b) => b.count - a.count)
    .slice(0, limit)
    .map((item) => ({ ...item, percent: Math.round((item.count / total) * 100) }));
}

/* ---- breaker ---- */

/** Milliseconds until the breaker lets a probe through; 0 when it is not open. */
export function breakerRemainingMs(breaker: BreakerInfo | null, now: number): number {
  if (!breaker || breaker.state !== 'open' || breaker.retryAt === null) return 0;
  return Math.max(0, breaker.retryAt - now);
}

/** `m:ss` countdown. */
export function formatCountdown(ms: number): string {
  const total = Math.ceil(ms / 1000);
  const minutes = Math.floor(total / 60);
  const seconds = total % 60;
  return `${minutes}:${String(seconds).padStart(2, '0')}`;
}

/* ---- numeric fields ---- */

export interface Bounds {
  min: number;
  max: number;
}

/** Server-side bounds of every number the Advanced tab edits (spec 8.3). */
export const CONFIG_BOUNDS = {
  everyTurns: { min: 1, max: 20 },
  contextTurns: { min: 1, max: 8 },
  maxChars: { min: 100, max: 1500 },
  maxPerConversation: { min: 1, max: 50 },
  preflightTimeoutSec: { min: 1, max: 8 },
  ttlSec: { min: 60, max: 3600 },
  totalBudgetUnits: { min: 500, max: 8000 },
  guidanceBudget: { min: 0, max: 2000 },
  guidanceTopK: { min: 0, max: 5 },
  memoryPerUserCap: { min: 50, max: 5000 },
  memoryBudget: { min: 200, max: 3000 },
  geneTopK: { min: 1, max: 6 },
  geneBodyTopK: { min: 0, max: 3 },
  geneBudget: { min: 200, max: 4000 },
  genePerUserCap: { min: 30, max: 2000 },
  geneStaleDays: { min: 14, max: 365 },
  geneProbationDays: { min: 0, max: 30 },
  breakerFailures: { min: 2, max: 20 },
  breakerCooldownSec: { min: 30, max: 3600 },
  runsDays: { min: 7, max: 365 },
  fastCallsPerDay: { min: 0, max: 10_000 },
  learnPerDay: { min: 0, max: 1000 },
  cadenceOverride: { min: 1, max: 20 },
} as const satisfies Record<string, Bounds>;

/** Round and clamp; text that is not a number falls back to `fallback`. */
export function clampNumber(raw: number | string, bounds: Bounds, fallback: number): number {
  const value = typeof raw === 'number' ? raw : Number.parseFloat(raw);
  if (!Number.isFinite(value)) return fallback;
  return Math.min(bounds.max, Math.max(bounds.min, Math.round(value)));
}

/** True when clamping would change what the operator typed. */
export function isOutOfBounds(raw: number | string, bounds: Bounds): boolean {
  const value = typeof raw === 'number' ? raw : Number.parseFloat(raw);
  return !Number.isFinite(value) || value < bounds.min || value > bounds.max;
}

/* ---- config diff ---- */

type Section = Record<string, unknown>;

/** Keys of `draft` whose value differs from `base`, one level deep (what a PATCH must carry). */
export function diffConfig(draft: AgentConfigView, base: AgentConfigView): AgentConfigPatch {
  const patch: Record<string, unknown> = {};
  const sections = [
    'defaults',
    'userDefaults',
    'reflection',
    'gene',
    'memory',
    'inject',
    'guidance',
    'breaker',
    'quotas',
    'retention',
  ] as const;
  for (const name of sections) {
    const changed: Section = {};
    const next = draft[name] as unknown as Section;
    const prev = base[name] as unknown as Section;
    for (const key of Object.keys(next)) {
      if (next[key] !== prev[key]) changed[key] = next[key];
    }
    if (Object.keys(changed).length > 0) patch[name] = changed;
  }
  return patch as AgentConfigPatch;
}

export function isEmptyPatch(patch: AgentConfigPatch): boolean {
  return Object.keys(patch).length === 0;
}

/** The three budget pools the injected block draws from, and the total they share. */
export interface PoolWarning {
  sum: number;
  total: number;
  /** The total that would hold all three pools plus room for a review (never above the cap). */
  suggestedTotal: number;
}

const POOL_REVIEW_ROOM = 400;

/**
 * Warn when memory + gene + guidance pools add up to more than the total budget (spec P3-5.4):
 * a full request then squeezes the later tiers. Only meaningful while guidance is on, so it is
 * `null` otherwise. The suggestion only fills a form field; nothing is saved by it.
 */
export function poolWarning(
  config: Pick<AgentConfigView, 'memory' | 'gene' | 'guidance' | 'inject'>,
): PoolWarning | null {
  if (!config.guidance.enabled) return null;
  const sum = config.memory.contextBudgetUnits + config.gene.contextBudgetUnits + config.guidance.budgetUnits;
  const total = config.inject.totalBudgetUnits;
  if (sum <= total) return null;
  return { sum, total, suggestedTotal: Math.min(CONFIG_BOUNDS.totalBudgetUnits.max, sum + POOL_REVIEW_ROOM) };
}

/** `a:b` style key used for per-user pending sets. */
export function pendingKey(...parts: string[]): string {
  return parts.join(':');
}

/** Undo one failed switch without disturbing a concurrent edit of another switch on the row. */
export function revertFeature(
  rows: readonly ModelRow[],
  before: ModelRow | undefined,
  feature: AgentFeature,
): ModelRow[] {
  if (!before) return [...rows];
  return rows.map((row) =>
    row.modelId === before.modelId
      ? { ...row, [feature]: before[feature], explicit: before.explicit }
      : row,
  );
}

/** Drop one row (a cleaned-up orphan). */
export function withoutRow(rows: readonly ModelRow[], modelId: string): ModelRow[] {
  return rows.filter((row) => row.modelId !== modelId);
}

/** Percent of rated advice called helpful, or `null` while there are too few ratings to say. */
export function helpfulPercent(advice: AdviceTally): number | null {
  const rated = advice.helpful + advice.noise;
  if (rated < MIN_RATED_ADVICE) return null;
  return Math.round((advice.helpful / rated) * 100);
}

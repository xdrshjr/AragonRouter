/**
 * Pure helpers of the "Capability awareness" tab: the settings draft and its patch, the origin
 * check, the adoption rate and the dry-run body. Nothing here renders or reads the clock.
 */

import type {
  AgentConfigView,
  CapabilityPatch,
  SaveConfig,
} from '@/components/console/intelligence/intelligence-types';
import {
  DRY_RUN_ASK_FAST_TEXT_MAX,
  DRY_RUN_TEXT_MAX,
  MIN_INTAKE_SAMPLE,
  PUBLIC_ORIGIN_MAX,
  type CapabilityDryRunRequest,
  type CapabilityId,
  type CapabilitySettings,
  type ChainStep,
  type CoverageRow,
  type IntakeStats,
  type ReadinessState,
  type UserTier,
} from '@/components/console/intelligence/capability/capability-types';

/** Fewer offered hints than this and a percentage would mislead (spec CA 9.1). */
export const MIN_HINTS_FOR_RATE = 30;

/** The tool name a shell-capable client reports; the executor table classifies it as `shell`. */
export const SHELL_TOOL_NAME = 'Bash';

const SERVING_STATES: ReadonlySet<ReadinessState> = new Set(['ready', 'degraded']);

/** Ready or degraded: a card can be offered for it. */
export function isServing(state: ReadinessState): boolean {
  return SERVING_STATES.has(state);
}

/** Followed share of offered hints in whole percent, or `null` while the sample is too small. */
export function adoptionRate(hints: number, followed: number): number | null {
  if (hints < MIN_HINTS_FOR_RATE) return null;
  return Math.min(100, Math.round((followed / hints) * 100));
}

/** `part` as a whole-percent share of `total`; `0` for an empty total. */
export function shareOf(part: number, total: number): number {
  return total > 0 ? Math.round((part / total) * 100) : 0;
}

export function sumCounts(counts: Readonly<Record<string, number>>): number {
  return Object.values(counts).reduce((sum, value) => sum + value, 0);
}

/** True when the window holds nothing at all: no hint, no unmet need, no executor seen. */
export function isWindowEmpty(rows: readonly CoverageRow[]): boolean {
  return rows.every((row) => row.hints === 0 && row.followed === 0 && row.unmet === 0);
}

/** The widest offered count of the window; at least 1 so a bar never divides by zero. */
export function widestHints(rows: readonly CoverageRow[]): number {
  return Math.max(1, ...rows.map((row) => row.hints));
}

/* ---- public origin ---- */

export type OriginProblem = 'tooLong' | 'invalid';

/**
 * What the server would do with an origin: empty is fine, anything else must be a bare
 * `http(s)://host[:port]`. The server silently falls back to the old value for anything else, so
 * the form refuses it up front instead of letting a save look successful.
 */
export function originProblem(value: string): OriginProblem | null {
  const trimmed = value.trim();
  if (trimmed.length === 0) return null;
  if (trimmed.length > PUBLIC_ORIGIN_MAX) return 'tooLong';
  try {
    const url = new URL(trimmed);
    const isHttp = url.protocol === 'http:' || url.protocol === 'https:';
    const hasExtras = url.search || url.hash || url.username || url.password;
    const isBare = url.pathname === '/' && !hasExtras;
    return isHttp && isBare ? null : 'invalid';
  } catch {
    return 'invalid';
  }
}

/** The origin as the server stores it (`''` for blank); call only after `originProblem` passed. */
export function normalizeOrigin(value: string): string {
  const trimmed = value.trim();
  return trimmed.length === 0 ? '' : new URL(trimmed).origin;
}

/* ---- settings draft ---- */

function sameIds(left: readonly CapabilityId[], right: readonly CapabilityId[]): boolean {
  return left.length === right.length && left.every((id) => right.includes(id));
}

function changedGroup<T extends object>(draft: T, base: T): Partial<T> {
  const changed: Partial<T> = {};
  for (const key of Object.keys(draft) as (keyof T)[]) {
    if (draft[key] !== base[key]) changed[key] = draft[key];
  }
  return changed;
}

const SCALAR_KEYS = [
  'enabled',
  'budgetUnits',
  'maxCards',
  'stickyTurns',
  'compactWithinSec',
  'studioPointer',
] as const;

/**
 * Only what changed: the server deep-merges, so an untouched field is never rewritten. A draft
 * origin that is not valid yields no origin key (the form blocks saving in that case).
 */
export function capabilityPatchOf(
  draft: CapabilitySettings,
  base: CapabilitySettings,
): CapabilityPatch {
  const patch: CapabilityPatch = {};
  for (const key of SCALAR_KEYS) {
    if (draft[key] !== base[key]) Object.assign(patch, { [key]: draft[key] });
  }
  const sources = changedGroup(draft.sources, base.sources);
  if (Object.keys(sources).length > 0) patch.sources = sources;
  const pass = changedGroup(draft.pass, base.pass);
  if (Object.keys(pass).length > 0) patch.pass = pass;
  const intake = changedGroup(draft.intake, base.intake);
  if (Object.keys(intake).length > 0) patch.intake = intake;
  const menu = changedGroup(draft.menu, base.menu);
  if (Object.keys(menu).length > 0) patch.menu = menu;
  const recovery = changedGroup(draft.failureRecovery, base.failureRecovery);
  if (Object.keys(recovery).length > 0) patch.failureRecovery = recovery;
  if (!sameIds(draft.exclude, base.exclude)) patch.exclude = [...draft.exclude];
  if (originProblem(draft.publicOrigin) === null) {
    const origin = normalizeOrigin(draft.publicOrigin);
    if (origin !== base.publicOrigin) patch.publicOrigin = origin;
  }
  return patch;
}

export function isPatchEmpty(patch: CapabilityPatch): boolean {
  return Object.keys(patch).length === 0;
}

/**
 * Persist a draft through the shared configuration PATCH (`{ capability: {...changed keys} }`).
 * Resolves to the stored configuration, or `null` when nothing changed or the write failed.
 */
export async function submitCapabilityPatch(
  draft: CapabilitySettings,
  base: CapabilitySettings,
  save: SaveConfig,
): Promise<AgentConfigView | null> {
  const patch = capabilityPatchOf(draft, base);
  if (isPatchEmpty(patch)) return null;
  return save({ capability: patch }, 'intelligence.capability.saveFailed');
}

/** Tick or untick one capability in the exclude list, keeping the registry order. */
export function withExcluded(
  list: readonly CapabilityId[],
  id: CapabilityId,
  excluded: boolean,
  order: readonly CapabilityId[],
): CapabilityId[] {
  const wanted = new Set(list);
  if (excluded) wanted.add(id);
  else wanted.delete(id);
  return order.filter((entry) => wanted.has(entry));
}

/* ---- task triage settings ---- */

/** The single switch the administrator sees: both flags must be on for triage to start. */
export function isIntakeOn(draft: Pick<CapabilitySettings, 'intake' | 'sources'>): boolean {
  return draft.intake.enabled && draft.sources.intake;
}

/** Flip the single triage switch: both flags the server checks move together. */
export function withIntakeEnabled(
  draft: Pick<CapabilitySettings, 'intake' | 'sources'>,
  enabled: boolean,
): Pick<CapabilitySettings, 'intake' | 'sources'> {
  return {
    intake: { ...draft.intake, enabled },
    sources: { ...draft.sources, intake: enabled },
  };
}

/** The wait the server will really apply: it never exceeds the fast model's own timeout. */
export function effectiveWaitMs(waitMs: number, fastTimeoutMs: number): number {
  return Math.min(waitMs, fastTimeoutMs);
}

/** Seconds for a sentence ("2.5"): one decimal at most, no trailing zero. */
export function waitSeconds(ms: number): string {
  return String(Math.round(ms / 100) / 10);
}

/** Percentiles of a handful of triages are noise: show them only from `MIN_INTAKE_SAMPLE`. */
export function hasIntakeSample(stats: IntakeStats): boolean {
  return stats.asked >= MIN_INTAKE_SAMPLE && stats.p50WaitMs !== null && stats.p95WaitMs !== null;
}

/* ---- gate chain ---- */

/** The steps that did not pass, in the server's order. */
export function failedSteps(steps: readonly ChainStep[]): ChainStep[] {
  return steps.filter((step) => step.state === 'fail');
}

/** A request every client understands, so the check isolates the gates and not the wording. */
const CHAIN_PROBE_TEXT = 'Generate an image of a lighthouse at dusk, flat illustration style';

/** The chain rides on the dry run: a fixed shell-capable request for the chosen model and tier. */
export function buildChainBody(input: {
  modelKey: string;
  tier: UserTier;
  locale: CapabilityDryRunRequest['locale'];
}): CapabilityDryRunRequest {
  return {
    text: CHAIN_PROBE_TEXT,
    toolNames: [SHELL_TOOL_NAME],
    tier: input.tier,
    locale: input.locale,
    modelKey: input.modelKey,
  };
}

/* ---- dry run ---- */

/**
 * The request body: the shell checkbox decides whether the client reports a shell tool. With
 * `askFast` the text may be as long as a task brief, because triage reads its head and tail.
 */
export function buildDryRunBody(input: {
  text: string;
  hasShell: boolean;
  tier: UserTier;
  locale: CapabilityDryRunRequest['locale'];
  askFast?: boolean;
}): CapabilityDryRunRequest {
  const max = input.askFast ? DRY_RUN_ASK_FAST_TEXT_MAX : DRY_RUN_TEXT_MAX;
  return {
    text: input.text.trim().slice(0, max),
    toolNames: input.hasShell ? [SHELL_TOOL_NAME] : [],
    tier: input.tier,
    locale: input.locale,
    ...(input.askFast ? { askFast: true } : {}),
  };
}

export function canRunDryRun(text: string): boolean {
  return text.trim().length > 0 && text.length <= DRY_RUN_TEXT_MAX;
}

/** The fast-model trial reads a longer text than the plain dry run. */
export function canAskFast(text: string): boolean {
  return text.trim().length > 0 && text.length <= DRY_RUN_ASK_FAST_TEXT_MAX;
}

/**
 * The example sentences of the empty dry-run state. The Chinese one is spelled with escapes on
 * purpose: component sources hold no Han characters (copy lives in the dictionaries), but this
 * sentence must be Chinese whatever language the console is in - it exercises the Chinese rules.
 */
export interface DryRunExample {
  id: 'zh' | 'en' | 'negative';
  text: string;
}

export const DRY_RUN_EXAMPLES: readonly DryRunExample[] = [
  {
    id: 'zh',
    // "Draw me a cyberpunk-style cat".
    text: '\u5e2e\u6211\u753b\u4e00\u5f20\u8d5b\u535a\u670b\u514b\u98ce\u683c\u7684\u732b',
  },
  { id: 'en', text: 'Generate an image of a lighthouse at dusk, flat illustration style' },
  { id: 'negative', text: 'Create a Docker image for the API service' },
];

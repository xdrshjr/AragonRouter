import type {
  AgentOverview,
  AgentPrefs,
  AgentRun,
  Memory,
  PrefsPatch,
  PreviewMessage,
  PreviewRequest,
} from '@/components/console/agent/agent-types';

/**
 * Pure helpers of the member page: no React, no `Date.now()`, no network. Everything a test
 * wants to assert without rendering lives here.
 */

/** The one banner a page may show; the order below is the precedence. */
export type BannerKind = 'layerOff' | 'masterOff' | 'disabled' | 'noModels';

export function resolveStatusBanner(
  prefs: AgentPrefs,
  overview: AgentOverview | null,
): BannerKind | null {
  if (!prefs.layerOn || (overview !== null && !overview.layerOn)) return 'layerOff';
  if (!prefs.masterOn || (overview !== null && !overview.masterOn)) return 'masterOff';
  if (prefs.disabledByAdmin) return 'disabled';
  if (overview !== null && overview.enabledModels.length === 0) return 'noModels';
  return null;
}

/** Optimistic merge of a prefs patch, mirroring what the server does with it. */
export function applyPrefsPatch(prefs: AgentPrefs, patch: PrefsPatch): AgentPrefs {
  const next: AgentPrefs = {
    ...prefs,
    enabled: patch.enabled ?? prefs.enabled,
    reflection: patch.reflection ?? prefs.reflection,
    geneUse: patch.geneUse ?? prefs.geneUse,
    memoryUse: patch.memoryUse ?? prefs.memoryUse,
    explicitCommands: patch.explicitCommands ?? prefs.explicitCommands,
    capabilityHints: patch.capabilityHints ?? prefs.capabilityHints,
    geneLearning: patch.geneLearning === undefined ? prefs.geneLearning : patch.geneLearning,
    memoryLearning: patch.memoryLearning === undefined ? prefs.memoryLearning : patch.memoryLearning,
  };
  const touchesLearning = patch.geneLearning !== undefined || patch.memoryLearning !== undefined;
  next.onboarded = prefs.onboarded || touchesLearning || patch.onboard === true;
  next.effective = {
    geneLearning: next.geneLearning ?? prefs.effective.geneLearning,
    memoryLearning: next.memoryLearning ?? prefs.effective.memoryLearning,
  };
  return next;
}

/* ---- text fields ------------------------------------------------------------------ */

export const SKILL_TEMPLATE = 'Steps:\n1. \n\nDone when:\n- ';

export function hasSkillSections(body: string): boolean {
  return /(^|\n)\s*Steps:/.test(body) && /(^|\n)\s*Done when:/.test(body);
}

export function parseTags(input: string): string[] {
  const seen = new Set<string>();
  const tags: string[] = [];
  for (const piece of input.split(/[,\n，]/)) {
    const tag = piece.trim().toLowerCase();
    if (tag.length === 0 || seen.has(tag)) continue;
    seen.add(tag);
    tags.push(tag);
  }
  return tags;
}

export function joinTags(tags: readonly string[]): string {
  return tags.join(', ');
}

const QUICK_TITLE_MAX = 40;

/** Title of a quick note: its first line, at most 40 characters. */
export function quickMemoryTitle(text: string): string {
  const line = text.trim().split(/\r?\n/)[0] ?? '';
  return line.length <= QUICK_TITLE_MAX ? line : `${line.slice(0, QUICK_TITLE_MAX - 1).trimEnd()}…`;
}

export function pinnedCount(memories: readonly Memory[]): number {
  return memories.filter((memory) => memory.load === 'pinned').length;
}

/* ---- version diff ----------------------------------------------------------------- */

export interface DiffLine {
  kind: 'same' | 'add' | 'remove';
  text: string;
}

/** Line diff by longest common subsequence; `before` is the old version, `after` the new. */
export function diffLines(before: string, after: string): DiffLine[] {
  const left = before.split('\n');
  const right = after.split('\n');
  const table: number[][] = Array.from({ length: left.length + 1 }, () =>
    Array.from({ length: right.length + 1 }, () => 0),
  );
  for (let i = left.length - 1; i >= 0; i -= 1) {
    for (let j = right.length - 1; j >= 0; j -= 1) {
      const row = table[i] as number[];
      const below = table[i + 1] as number[];
      row[j] = left[i] === right[j] ? (below[j + 1] ?? 0) + 1 : Math.max(below[j] ?? 0, row[j + 1] ?? 0);
    }
  }
  const out: DiffLine[] = [];
  let i = 0;
  let j = 0;
  while (i < left.length && j < right.length) {
    if (left[i] === right[j]) {
      out.push({ kind: 'same', text: left[i] as string });
      i += 1;
      j += 1;
    } else if (((table[i + 1] as number[])[j] ?? 0) >= ((table[i] as number[])[j + 1] ?? 0)) {
      out.push({ kind: 'remove', text: left[i] as string });
      i += 1;
    } else {
      out.push({ kind: 'add', text: right[j] as string });
      j += 1;
    }
  }
  for (; i < left.length; i += 1) out.push({ kind: 'remove', text: left[i] as string });
  for (; j < right.length; j += 1) out.push({ kind: 'add', text: right[j] as string });
  return out;
}

export function hasDifference(lines: readonly DiffLine[]): boolean {
  return lines.some((line) => line.kind !== 'same');
}

/* ---- preview block ---------------------------------------------------------------- */

export type SegmentKind = 'org' | 'memory' | 'genes' | 'review' | 'notice' | 'capability' | 'other';

export interface BlockSegment {
  kind: SegmentKind;
  text: string;
}

const SEGMENT_TAGS: ReadonlyArray<{ tag: string; kind: SegmentKind }> = [
  { tag: 'org_guidance', kind: 'org' },
  { tag: 'memory', kind: 'memory' },
  { tag: 'gene_context', kind: 'genes' },
  { tag: 'agent_review', kind: 'review' },
  { tag: 'agent_notice', kind: 'notice' },
  { tag: 'aragon_capabilities', kind: 'capability' },
];

/**
 * Cut the injected envelope into its sections so the preview can label them. Text outside a
 * known section (the fixed rules line) is returned as `other`.
 */
export function splitPreviewBlock(block: string): BlockSegment[] {
  const pattern = new RegExp(
    `^<(${SEGMENT_TAGS.map((entry) => entry.tag).join('|')})\\b[^>]*>([\\s\\S]*?)</\\1>`,
    'gm',
  );
  const segments: BlockSegment[] = [];
  let cursor = 0;
  for (const match of block.matchAll(pattern)) {
    const start = match.index ?? 0;
    const before = block.slice(cursor, start).trim();
    if (before.length > 0) segments.push({ kind: 'other', text: before });
    const tag = match[1] ?? '';
    const kind = SEGMENT_TAGS.find((entry) => entry.tag === tag)?.kind ?? 'other';
    segments.push({ kind, text: (match[2] ?? '').trim() });
    cursor = start + match[0].length;
  }
  const rest = block.slice(cursor).trim();
  if (rest.length > 0) segments.push({ kind: 'other', text: rest });
  return segments;
}

/* ---- activity --------------------------------------------------------------------- */

export interface DayGroup {
  /** Local calendar day, `YYYY-MM-DD`. */
  key: string;
  relative: 'today' | 'yesterday' | null;
  runs: AgentRun[];
}

function dayKey(ms: number): string {
  const date = new Date(ms);
  const month = String(date.getMonth() + 1).padStart(2, '0');
  const day = String(date.getDate()).padStart(2, '0');
  return `${date.getFullYear()}-${month}-${day}`;
}

/** Group newest-first rows by local day; `now` is passed in, never read. */
export function groupRunsByDay(runs: readonly AgentRun[], now: number): DayGroup[] {
  const today = dayKey(now);
  const yesterday = dayKey(now - 86_400_000);
  const groups: DayGroup[] = [];
  for (const run of runs) {
    const key = dayKey(run.at);
    const last = groups[groups.length - 1];
    if (last && last.key === key) {
      last.runs.push(run);
      continue;
    }
    const relative = key === today ? 'today' : key === yesterday ? 'yesterday' : null;
    groups.push({ key, relative, runs: [run] });
  }
  return groups;
}

export function formatClock(ms: number): string {
  const date = new Date(ms);
  const hours = String(date.getHours()).padStart(2, '0');
  const minutes = String(date.getMinutes()).padStart(2, '0');
  return `${hours}:${minutes}`;
}

export function isoOf(ms: number | null): string | null {
  if (ms === null || !Number.isFinite(ms) || ms <= 0) return null;
  return new Date(ms).toISOString();
}

/** Count of an array-shaped detail field (`genes`, `memory`, ...), tolerant of drift. */
export function detailCount(detail: Record<string, unknown>, ...keys: string[]): number {
  for (const key of keys) {
    const value = detail[key];
    if (Array.isArray(value)) return value.length;
    if (typeof value === 'number' && Number.isFinite(value)) return value;
  }
  return 0;
}

/** The review advice stored on a reflection row, when there is one. */
export function runAdvice(run: AgentRun): string | null {
  if (run.kind !== 'reflection' || run.status !== 'advice') return null;
  for (const key of ['advice', 'text']) {
    const value = run.detail[key];
    if (typeof value === 'string' && value.trim().length > 0) return value;
  }
  return null;
}

/* ---- request-log badge ------------------------------------------------------------ */

export interface AppliedCounts {
  reflection: number;
  gene: number;
  memory: number;
  /** Organization guidance entries (`o` segment); kept last so older readers keep their order. */
  guidance: number;
}

/**
 * `r1o2g3m1` -> counts; anything unreadable is `null`. A value with only an `o` segment is
 * readable (a request that carried nothing but guidance), and an unknown segment is skipped,
 * so old and future log values both keep their badge.
 */
export function parseAgentApplied(value: string | null | undefined): AppliedCounts | null {
  if (typeof value !== 'string' || value.length === 0) return null;
  const counts: AppliedCounts = { reflection: 0, gene: 0, memory: 0, guidance: 0 };
  let matched = false;
  for (const match of value.matchAll(/([rgmo])(\d+)/g)) {
    matched = true;
    const amount = Number(match[2]);
    if (match[1] === 'r') counts.reflection = amount;
    if (match[1] === 'g') counts.gene = amount;
    if (match[1] === 'm') counts.memory = amount;
    if (match[1] === 'o') counts.guidance = amount;
  }
  return matched ? counts : null;
}

/* ---- organization guidance --------------------------------------------------------- */

/** The titles an `inject` row recorded for the guidance it carried (empty for older rows). */
export function guidanceTitlesOf(run: AgentRun): string[] {
  if (run.kind !== 'inject') return [];
  const entries = run.detail.guidance;
  if (!Array.isArray(entries)) return [];
  return entries
    .map((entry) => (typeof entry === 'object' && entry !== null ? (entry as { title?: unknown }).title : null))
    .filter((title): title is string => typeof title === 'string' && title.length > 0);
}

/** The tool name a shell-capable client reports (the router's executor table knows it). */
export const PREVIEW_SHELL_TOOL = 'Bash';

/** The preview body: `toolNames` is sent only when the simulated client has a shell tool. */
export function buildPreviewRequest(input: {
  model: string;
  message: string;
  conversation: readonly PreviewMessage[];
  hasShell: boolean;
}): PreviewRequest {
  const conversation = input.conversation.filter((row) => row.text.trim().length > 0);
  return {
    model: input.model,
    message: input.message,
    ...(conversation.length > 0 ? { conversation } : {}),
    ...(input.hasShell ? { toolNames: [PREVIEW_SHELL_TOOL] } : {}),
  };
}

export type CapabilityHintsBlock = 'master' | 'memberOff' | 'reflection';

/**
 * Why the capability-hints switch cannot do anything for this member (spec CA 9.2). Hints hang
 * off reflection, so an off reflection switch greys the row out exactly like the master switch.
 */
export function capabilityHintsBlock(
  prefs: Pick<AgentPrefs, 'layerOn' | 'masterOn' | 'enabled' | 'reflection'>,
): CapabilityHintsBlock | null {
  if (!prefs.layerOn || !prefs.masterOn) return 'master';
  if (!prefs.enabled) return 'memberOff';
  if (!prefs.reflection) return 'reflection';
  return null;
}

export interface RunCapabilityHint {
  ids: string[];
  sources: string[];
}

function stringList(value: unknown): string[] {
  if (!Array.isArray(value)) return [];
  return value.filter((entry): entry is string => typeof entry === 'string' && entry.length > 0);
}

/** The capabilities an `inject` row offered and where each hint came from (older rows: none). */
export function runCapabilityHint(run: AgentRun): RunCapabilityHint | null {
  if (run.kind !== 'inject') return null;
  const raw = run.detail.capability;
  if (typeof raw !== 'object' || raw === null) return null;
  const ids = stringList((raw as { ids?: unknown }).ids);
  if (ids.length === 0) return null;
  const sources = [...new Set(stringList((raw as { sources?: unknown }).sources))];
  return { ids, sources };
}

/** A `reflection` row written by task triage (`detail.mode === 'intake'`), not by a review. */
export function isTriageRun(run: AgentRun): boolean {
  return run.kind === 'reflection' && run.detail.mode === 'intake';
}

/** How one triage ended, as the server records it in `detail.outcome`. */
export type TriageOutcome = 'hit' | 'none' | 'timeout' | 'late' | 'unparsed' | 'failed';
export const TRIAGE_OUTCOMES: readonly TriageOutcome[] = [
  'hit',
  'none',
  'timeout',
  'late',
  'unparsed',
  'failed',
];

export interface RunTriage {
  outcome: TriageOutcome;
  needs: string[];
}

/**
 * What a triage row says, or `null` for any other row and for a triage row without a known
 * outcome (a job the queue dropped carries `mode` only).
 */
export function runTriage(run: AgentRun): RunTriage | null {
  if (!isTriageRun(run)) return null;
  const outcome = TRIAGE_OUTCOMES.find((entry) => entry === run.detail.outcome);
  return outcome === undefined ? null : { outcome, needs: stringList(run.detail.needs) };
}

/** The ids a review row asked for (its "need" line); a triage row shows them in its label. */
export function runCapabilityNeeds(run: AgentRun): string[] {
  if (run.kind !== 'reflection' || isTriageRun(run)) return [];
  return stringList(run.detail.needs);
}

export type GuidanceBlock = 'layer' | 'master' | 'noModels' | 'off';

/**
 * Why guidance is not reaching this member, from what the overview already knows. The member
 * cannot see the administrator's own switch, so "off" is the answer when nothing else explains it.
 */
export function guidanceBlockReason(
  overview: Pick<AgentOverview, 'layerOn' | 'masterOn' | 'enabledModels'> | null,
): GuidanceBlock {
  if (overview && !overview.layerOn) return 'layer';
  if (overview && !overview.masterOn) return 'master';
  if (overview && overview.enabledModels.length === 0) return 'noModels';
  return 'off';
}

/* ---- selection -------------------------------------------------------------------- */

export function toggleSelection(current: ReadonlySet<string>, id: string): Set<string> {
  const next = new Set(current);
  if (next.has(id)) next.delete(id);
  else next.add(id);
  return next;
}

export function selectionKey(kind: string, id: string): string {
  return `${kind}:${id}`;
}

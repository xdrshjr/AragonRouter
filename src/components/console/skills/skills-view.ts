/**
 * Pure view helpers of the skill library (spec SK §8.5).
 *
 * No React, no imports, no I/O: the member workbench, the administrator tabs and
 * `tests/ui/skills/skills-view.test.ts` run exactly these functions, so filtering, sorting,
 * unit accounting and the draft diff cannot drift between a tested helper and the screen.
 * Copy never lives here - a reason, a status or a source is a *code*, and
 * `skills-copy.ts` turns it into a dictionary key.
 */

/** The stored lifecycle of one skill (`platform_skills.status`). */
export const SKILL_STATUS_VALUES = ['draft', 'published', 'archived'] as const;
export type SkillStatusValue = (typeof SKILL_STATUS_VALUES)[number];

/** Where a skill came from; `adopted` is the platform copy of a member's offer. */
export const SKILL_SOURCE_VALUES = [
  'manual',
  'upload',
  'url',
  'bundle',
  'seed',
  'adopted',
] as const;
export type SkillSourceValue = (typeof SKILL_SOURCE_VALUES)[number];

/** `platform` rows belong to the library, `user` rows to one member. */
export const SKILL_SCOPE_VALUES = ['user', 'platform'] as const;
export type SkillScopeValue = (typeof SKILL_SCOPE_VALUES)[number];

/** The review state of a member's skill. */
export const SKILL_SHARE_VALUES = ['none', 'offered', 'adopted', 'rejected'] as const;
export type SkillShareStateValue = (typeof SKILL_SHARE_VALUES)[number];

/** The sort orders the workbench offers. */
export const SKILL_SORT_VALUES = ['updated', 'name', 'status', 'served'] as const;
export type SkillSortValue = (typeof SKILL_SORT_VALUES)[number];

/** `all` plus every status, in the order the filter shows them. */
export const SKILL_STATUS_FILTERS = ['all', ...SKILL_STATUS_VALUES] as const;
export type SkillStatusFilter = (typeof SKILL_STATUS_FILTERS)[number];

/**
 * Where a row came from, from the reader's point of view: `mine` and `platform` are the two
 * scopes, `offered` is a row waiting for review. The full set is declared here; each panel
 * narrows it to the choices that can actually return something (below).
 */
export const SKILL_SOURCE_FILTERS = ['all', 'mine', 'platform', 'offered'] as const;
export type SkillSourceFilter = (typeof SKILL_SOURCE_FILTERS)[number];

/**
 * The member workbench's source choices.
 *
 * A member's list is always `scope = 'user'` (`repository.ts:ownerClause`), so a `platform`
 * option could never match a single row - it was a filter that always produced an empty list,
 * which reads as a bug rather than as an answer (R2-10).
 */
export const MEMBER_SOURCE_FILTERS: readonly SkillSourceFilter[] = ['all', 'offered'];

/**
 * The administrator's source choices.
 *
 * `mine` is "rows owned by a member" on this surface, the complement of `platform`; `offered`
 * is the review queue. Same vocabulary, opposite meaning for one word, so the two panels keep
 * their own list instead of sharing a union that is only correct for one of them.
 */
export const ADMIN_SOURCE_FILTERS: readonly SkillSourceFilter[] = [
  'all',
  'platform',
  'mine',
  'offered',
];

/** The list views the workbench switches between. */
export const SKILL_VIEWS = ['table', 'cards'] as const;
export type SkillView = (typeof SKILL_VIEWS)[number];

/** The drawer's seven sections. */
export const SKILL_TAB_IDS = [
  'overview',
  'content',
  'files',
  'versions',
  'scope',
  'stats',
  'efficacy',
] as const;
export type SkillTabId = (typeof SKILL_TAB_IDS)[number];

/** The administrator surface's six sections. */
export const SKILL_ADMIN_TAB_IDS = [
  'library',
  'offers',
  'settings',
  'dryRun',
  'stats',
  'efficacy',
] as const;
export type SkillAdminTabId = (typeof SKILL_ADMIN_TAB_IDS)[number];

/** One `applicable.reasons[]` entry as the server sends it. */
export interface SkillReasonLike {
  code: string;
  label: string;
}

/** The row fields every view helper reads. */
export interface SkillRowLike {
  id: string;
  slug: string;
  name: string;
  description: string;
  when: string;
  status: SkillStatusValue;
  source: SkillSourceValue;
  scope: SkillScopeValue;
  enabled: boolean;
  pinned: boolean;
  shareState: SkillShareStateValue;
  tags: readonly string[];
  models: readonly string[] | null;
  tiers: readonly string[] | null;
  version: number;
  bytes: number;
  units: { full: number; compact: number };
  files: number;
  servedCount: number;
  fetchedCount: number;
  createdAt: number;
  updatedAt: number;
  applicable: { applies: boolean; reasons: readonly SkillReasonLike[] };
}

/** What the toolbar asks of the list. */
export interface SkillFilter {
  status?: SkillStatusFilter;
  source?: SkillSourceFilter;
  q?: string;
}

/** The editable fields of a skill, as the editor holds them. */
export interface SkillDraftLike {
  slug: string;
  name: string;
  description: string;
  whenToUse: string;
  body: string;
  tags: readonly string[];
}

/* ---- units and counts ------------------------------------------------------------- */

/** Non-ASCII characters cost two units, exactly like `unitsOf` in the agent kernel. */
const NON_ASCII_UNITS = 2;

/** Budget units of a string (ASCII 1, everything else 2). Mirrors `src/lib/agent/text.ts`. */
export function countUnits(text: string): number {
  let total = 0;
  for (let index = 0; index < text.length; index += 1) {
    total += text.charCodeAt(index) < 128 ? 1 : NON_ASCII_UNITS;
  }
  return total;
}

/** `412`, `1.4k`: the unit counter on a row or in the editor, never a locale-specific number. */
export function formatUnits(units: number): string {
  const value = Number.isFinite(units) && units > 0 ? Math.trunc(units) : 0;
  if (value < 1000) return String(value);
  const thousands = value / 1000;
  return `${thousands >= 10 ? Math.round(thousands) : thousands.toFixed(1)}k`;
}

/** The character count of a draft, which is what the body ceiling is measured in. */
export function countChars(text: string): number {
  return text.length;
}

/* ---- filtering, sorting, grouping ------------------------------------------------- */

/** True when `q` appears in the name, slug, description, "when" line or one tag. */
export function skillMatchesSearch(row: SkillRowLike, q: string | undefined): boolean {
  const needle = (q ?? '').trim().toLowerCase();
  if (needle.length === 0) return true;
  const haystack = [row.name, row.slug, row.description, row.when, ...row.tags]
    .join('\n')
    .toLowerCase();
  return haystack.includes(needle);
}

function matchesStatus(row: SkillRowLike, status: SkillStatusFilter): boolean {
  return status === 'all' || row.status === status;
}

function matchesSource(row: SkillRowLike, source: SkillSourceFilter): boolean {
  if (source === 'all') return true;
  // `offered` means "waiting for review", not "was ever shared": adopted and rejected rows
  // have their own badges and would otherwise be listed under a filter that promises a queue.
  if (source === 'offered') return row.shareState === 'offered';
  if (source === 'mine') return row.scope === 'user';
  return row.scope === 'platform';
}

/** The rows a filter keeps, in the order they arrived. */
export function filterSkills<T extends SkillRowLike>(
  rows: readonly T[],
  filter: SkillFilter,
): T[] {
  return rows.filter(
    (row) =>
      matchesStatus(row, filter.status ?? 'all') &&
      matchesSource(row, filter.source ?? 'all') &&
      skillMatchesSearch(row, filter.q),
  );
}

const STATUS_ORDER: Readonly<Record<SkillStatusValue, number>> = {
  published: 0,
  draft: 1,
  archived: 2,
};

/** A sorted copy: newest first, alphabetical, lifecycle order, or most served first. */
export function sortSkills<T extends SkillRowLike>(
  rows: readonly T[],
  sort: SkillSortValue,
): T[] {
  const copy = [...rows];
  if (sort === 'name') {
    return copy.sort((a, b) => a.name.localeCompare(b.name) || a.slug.localeCompare(b.slug));
  }
  if (sort === 'status') {
    return copy.sort(
      (a, b) => STATUS_ORDER[a.status] - STATUS_ORDER[b.status] || b.updatedAt - a.updatedAt,
    );
  }
  if (sort === 'served') {
    return copy.sort((a, b) => b.servedCount - a.servedCount || b.updatedAt - a.updatedAt);
  }
  return copy.sort((a, b) => b.updatedAt - a.updatedAt || a.slug.localeCompare(b.slug));
}

/** One group per status, lifecycle order, empty groups dropped. */
export function groupSkillsByStatus<T extends SkillRowLike>(
  rows: readonly T[],
): { status: SkillStatusValue; rows: T[] }[] {
  const groups: { status: SkillStatusValue; rows: T[] }[] = [];
  for (const status of SKILL_STATUS_VALUES) {
    const members = rows.filter((row) => row.status === status);
    if (members.length > 0) groups.push({ status, rows: members });
  }
  return groups;
}

/** The four numbers the toolbar and the capacity board show. */
export interface SkillSummary {
  total: number;
  published: number;
  draft: number;
  archived: number;
  enabled: number;
  served: number;
  units: number;
}

export function summarizeSkills(rows: readonly SkillRowLike[]): SkillSummary {
  const summary: SkillSummary = {
    total: rows.length,
    published: 0,
    draft: 0,
    archived: 0,
    enabled: 0,
    served: 0,
    units: 0,
  };
  for (const row of rows) {
    summary[row.status] += 1;
    if (row.enabled) summary.enabled += 1;
    summary.served += row.servedCount;
    summary.units += row.units.full;
  }
  return summary;
}

/* ---- applicability ---------------------------------------------------------------- */

/** The reason codes that do not depend on a request, derived from the stored fields. */
function derivedReasons(skill: {
  status: SkillStatusValue;
  enabled: boolean;
  models: readonly string[] | null;
  tiers: readonly string[] | null;
}): string[] {
  const codes: string[] = [];
  if (skill.status !== 'published') codes.push('status');
  if (!skill.enabled) codes.push('disabled');
  if (skill.models !== null && skill.models.length > 0) codes.push('model_scope');
  if (skill.tiers !== null && skill.tiers.length > 0) codes.push('tier');
  return codes;
}

/**
 * Why this skill would not ride along right now, in the order the gates run.
 *
 * The server's own list wins when it sent one (it also knows about the master switch and the
 * caller's tier); otherwise the stored fields are enough to explain the four local gates.
 */
export function applicableReasons(skill: {
  status: SkillStatusValue;
  enabled: boolean;
  models: readonly string[] | null;
  tiers: readonly string[] | null;
  applicable?: { reasons: readonly SkillReasonLike[] } | undefined;
}): string[] {
  const reported = skill.applicable?.reasons ?? [];
  const codes = reported.length > 0 ? reported.map((reason) => reason.code) : derivedReasons(skill);
  return [...new Set(codes)];
}

/** True when nothing but a model-scoped restriction stands in the way. */
export function skillAppliesNow(skill: {
  status: SkillStatusValue;
  enabled: boolean;
  models: readonly string[] | null;
  tiers: readonly string[] | null;
  applicable?: { applies: boolean } | undefined;
}): boolean {
  if (skill.applicable) return skill.applicable.applies;
  return derivedReasons(skill).every((code) => code === 'model_scope');
}

/** True when the layer itself is off, which is what the activation banner explains. */
export function isLayerOff(rows: readonly SkillRowLike[]): boolean {
  return rows.length > 0 && rows.every((row) => applicableReasons(row).includes('master_off'));
}

/* ---- search highlight ------------------------------------------------------------- */

/** One run of text, marked when it matched the search needle. */
export interface HighlightSegment {
  text: string;
  match: boolean;
}

/** Split `text` into alternating runs so the list can mark the matched needle. */
export function highlightSegments(text: string, q: string | undefined): HighlightSegment[] {
  const needle = (q ?? '').trim();
  if (needle.length === 0 || text.length === 0) return [{ text, match: false }];
  const segments: HighlightSegment[] = [];
  const haystack = text.toLowerCase();
  const lowered = needle.toLowerCase();
  let cursor = 0;
  for (;;) {
    const at = haystack.indexOf(lowered, cursor);
    if (at < 0) break;
    if (at > cursor) segments.push({ text: text.slice(cursor, at), match: false });
    segments.push({ text: text.slice(at, at + needle.length), match: true });
    cursor = at + needle.length;
  }
  if (cursor < text.length) segments.push({ text: text.slice(cursor), match: false });
  return segments.length > 0 ? segments : [{ text, match: false }];
}

/* ---- drafts ----------------------------------------------------------------------- */

/** `Report Weekly` -> `report-weekly`; empty when nothing usable is left (2..64 chars). */
export function slugify(value: string): string {
  const base = value
    .toLowerCase()
    .replace(/\.md$/i, '')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 64)
    .replace(/-+$/g, '');
  return base.length >= 2 ? base : '';
}

/** True when a slug matches the server's whitelist (`^[a-z0-9][a-z0-9-]{1,63}$`). */
export function isValidSlug(value: string): boolean {
  return /^[a-z0-9][a-z0-9-]{1,63}$/.test(value);
}

/**
 * Attachment paths: `references/`, `scripts/` or `assets/`, then a relative tail of at most
 * 180 safe characters and no `..` segment (`SKILL_FILE_PATH_PATTERN` on the server).
 */
export function isValidSkillFilePath(value: string): boolean {
  if (!/^(references|scripts|assets)\/[A-Za-z0-9._/-]{1,180}$/.test(value)) return false;
  return !value.split('/').includes('..');
}

function normalizedTags(tags: readonly string[]): string[] {
  return tags.map((tag) => tag.trim().toLowerCase()).filter((tag) => tag.length > 0).sort();
}

/** At most eight tags from the comma-separated editor field (`SKILL_LIMITS.tagsMax`). */
export function splitTagInput(value: string): string[] {
  return value
    .split(',')
    .map((tag) => tag.trim())
    .filter((tag) => tag.length > 0)
    .slice(0, 8);
}

/** True when the editor holds something the stored row does not (the save button's gate). */
export function isDirty(current: SkillDraftLike, draft: SkillDraftLike): boolean {
  if (current.slug !== draft.slug) return true;
  if (current.name !== draft.name) return true;
  if (current.description !== draft.description) return true;
  if (current.whenToUse !== draft.whenToUse) return true;
  if (current.body !== draft.body) return true;
  const before = normalizedTags(current.tags);
  const after = normalizedTags(draft.tags);
  if (before.length !== after.length) return true;
  return before.some((tag, index) => tag !== after[index]);
}

/* ---- markdown preview (no dependency, no HTML) ------------------------------------ */

/** One rendered block of the minimal Markdown preview. */
export interface MarkdownBlock {
  kind: 'heading' | 'paragraph' | 'list' | 'code';
  level: number;
  text: string;
  items: string[];
}

const FENCE = '```';

/**
 * Split Markdown into the handful of blocks the editor previews.
 *
 * Deliberately not a Markdown implementation: it recognises fenced code, `#` headings,
 * bullet and numbered lists and paragraphs. Everything else stays visible as plain text,
 * which is the honest rendering of a document a model may have written.
 */
export function parseMarkdownBlocks(markdown: string): MarkdownBlock[] {
  const lines = markdown.replace(/\r\n?/g, '\n').split('\n');
  const blocks: MarkdownBlock[] = [];
  let fence: string[] | null = null;
  let list: string[] | null = null;
  let paragraph: string[] = [];

  const flushParagraph = (): void => {
    if (paragraph.length === 0) return;
    blocks.push({ kind: 'paragraph', level: 0, text: paragraph.join(' '), items: [] });
    paragraph = [];
  };
  const flushList = (): void => {
    if (list === null) return;
    blocks.push({ kind: 'list', level: 0, text: '', items: list });
    list = null;
  };

  for (const line of lines) {
    if (fence !== null) {
      if (line.trim().startsWith(FENCE)) {
        blocks.push({ kind: 'code', level: 0, text: fence.join('\n'), items: [] });
        fence = null;
      } else {
        fence.push(line);
      }
      continue;
    }
    const trimmed = line.trim();
    if (trimmed.startsWith(FENCE)) {
      flushParagraph();
      flushList();
      fence = [];
      continue;
    }
    if (trimmed.length === 0) {
      flushParagraph();
      flushList();
      continue;
    }
    const heading = /^(#{1,6})\s+(.*)$/.exec(trimmed);
    if (heading) {
      flushParagraph();
      flushList();
      blocks.push({
        kind: 'heading',
        level: (heading[1] ?? '#').length,
        text: heading[2] ?? '',
        items: [],
      });
      continue;
    }
    const item = /^(?:[-*+]|\d+[.)])\s+(.*)$/.exec(trimmed);
    if (item) {
      flushParagraph();
      list = [...(list ?? []), item[1] ?? ''];
      continue;
    }
    flushList();
    paragraph.push(trimmed);
  }
  if (fence !== null) blocks.push({ kind: 'code', level: 0, text: fence.join('\n'), items: [] });
  flushParagraph();
  flushList();
  return blocks;
}

/** One `key: value` line of the frontmatter summary; arrays are joined, objects named. */
export interface FrontmatterEntry {
  key: string;
  value: string;
}

/** Flatten a parsed frontmatter record into readable lines (nested objects get a dot path). */
export function frontmatterSummary(
  frontmatter: Readonly<Record<string, unknown>>,
  prefix = '',
): FrontmatterEntry[] {
  const entries: FrontmatterEntry[] = [];
  for (const [key, value] of Object.entries(frontmatter)) {
    const name = prefix.length > 0 ? `${prefix}.${key}` : key;
    if (Array.isArray(value)) {
      entries.push({ key: name, value: value.map((entry) => String(entry)).join(', ') });
      continue;
    }
    if (value !== null && typeof value === 'object') {
      entries.push(...frontmatterSummary(value as Record<string, unknown>, name));
      continue;
    }
    entries.push({ key: name, value: value === null || value === undefined ? '' : String(value) });
  }
  return entries;
}

/* ---- import jobs ------------------------------------------------------------------ */

/** The four steps of a web import, in the order the job walks them. */
export const IMPORT_STEPS = ['fetching', 'compiling', 'succeeded'] as const;

/** How many badges the step bar draws: fetch, extract, compile, validate. */
export const IMPORT_STEP_COUNT = 4;

/**
 * Which step the step bar highlights, from the job's own status.
 *
 * `-1` means "finished badly" (failed / cancelled) and the bar renders the reason instead of
 * a step; {@link IMPORT_STEP_COUNT} means every badge is done.
 */
export function importStepOf(status: string): number {
  if (status === 'queued') return 0;
  if (status === 'fetching') return 1;
  if (status === 'compiling') return 2;
  if (status === 'succeeded') return IMPORT_STEP_COUNT;
  return -1;
}

/** True when polling must stop: the job reached a terminal state either way. */
export function isImportSettled(status: string): boolean {
  return (
    status === 'succeeded' || status === 'failed' || status === 'cancelled'
  );
}

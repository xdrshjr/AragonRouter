/**
 * "Will this card be worth delivering?" - the six checks a skill passes before it is published
 * (spec E §4.3), computed from the same primitives the card renderer uses.
 *
 * Zero imports on purpose: the console is not allowed to import `@/lib/**` and a second
 * implementation of the renderer's rules would eventually disagree with the renderer itself -
 * which is worse than no checklist at all (spec E R-05/R-07). So the three *decision*
 * primitives live here and `src/lib/agent/skills/render.ts` imports them:
 *
 * - {@link STEPS_HEADING_RE} - the `## Steps` / `## 步骤` heading,
 * - {@link LIST_ITEM_RE} - one bullet or numbered list item,
 * - {@link whenSourceOf} - which of the three "when" texts the card will actually print.
 *
 * Rendering stays in `render.ts` (`singleLine`, `clip`, `escapeFence`, the fence escaping of
 * each line): what is shared is the *judgment*, not the formatting.
 */

/** `## Steps` / `### 步骤` / `## 流程`, case-insensitive, any heading level. */
export const STEPS_HEADING_RE = /^#{1,6}\s*(steps?|步骤|流程)\s*$/i;

/** One list item: `- x`, `* x`, `+ x`, `1. x`, `1) x`. */
export const LIST_ITEM_RE = /^\s*(?:[-*+]|\d+[.)])\s+/;

/** Any heading, in the sense of "this line starts a new section". */
const ANY_HEADING_RE = /^#{1,6}\s/;

/** How many leading phrases one card writes; the renderer caps at the same number. */
export const STEPS_MAX = 5;

export type WhenSource = 'explicit' | 'description' | 'name';
export type StepsSource = 'heading' | 'list' | 'prose';

/**
 * Which "when" the card will print: the explicit field, else the description, else the name.
 * The order itself is the renderer's, so the checklist cannot promise a trigger the card drops.
 */
export function whenSourceOf(input: { whenToUse: string; description: string }): WhenSource {
  if (input.whenToUse.trim().length > 0) return 'explicit';
  if (input.description.trim().length > 0) return 'description';
  return 'name';
}

const MARKDOWN_NOISE = /(^|\s)(#{1,6}\s|[*_`>]|\d+[.)]\s|[-+]\s)|\[([^\]]*)\]\([^)]*\)/g;

/** Runs of whitespace to one space - the renderer's `singleLine` without a `@/lib` import. */
function collapseWhitespace(text: string): string {
  return text.replace(/\s+/g, ' ').trim();
}

/** Collapse one line to plain words: list markers, emphasis, links (text kept) and headings. */
export function plainPhraseOf(line: string): string {
  let text = line.replace(/^\s*(?:[-*+]|\d+[.)])\s+/, '');
  text = text.replace(/\[([^\]]*)\]\([^)]*\)/g, '$1');
  text = text.replace(/[*_`>#]/g, ' ');
  text = text.replace(MARKDOWN_NOISE, ' ');
  return text.replace(/[\r\n]+/g, ' ').replace(/\s+/g, ' ').trim();
}

/**
 * The leading phrases of a body, unclipped: a `Steps` section when there is one, else the
 * longest list block, else the first sentence of the first paragraph.
 *
 * Unclipped on purpose - `render.ts` clips each phrase to the card's own budget, so the only
 * difference between what this returns and what the card shows is the truncation mark.
 */
export function stepsOfBody(body: string): string[] {
  const lines = body.replace(/\r\n?/g, '\n').split('\n');
  const start = lines.findIndex((line) => STEPS_HEADING_RE.test(line.trim()));
  if (start >= 0) {
    const out: string[] = [];
    for (const line of lines.slice(start + 1)) {
      if (ANY_HEADING_RE.test(line.trim())) break;
      const phrase = plainPhraseOf(line);
      if (phrase.length === 0) continue;
      out.push(phrase);
      if (out.length >= STEPS_MAX) break;
    }
    if (out.length > 0) return out;
  }
  const list: string[] = [];
  let current: string[] = [];
  for (const line of lines) {
    if (LIST_ITEM_RE.test(line)) {
      const phrase = plainPhraseOf(line);
      if (phrase.length > 0) current.push(phrase);
      continue;
    }
    if (current.length > 0) {
      if (current.length > list.length) list.splice(0, list.length, ...current);
      current = [];
    }
  }
  if (current.length > list.length) list.splice(0, list.length, ...current);
  if (list.length > 0) return list.slice(0, STEPS_MAX);
  // The prose fallback stays verbatim: the renderer's fallback has always kept the line as it
  // is (a leading `##` and all), and AC-E-14 requires the card's bytes not to move when the scan
  // was extracted. Cleaning it up here would silently change what a body without steps renders.
  const paragraph = lines.find((line) => line.trim().length > 0) ?? '';
  const first = collapseWhitespace(paragraph.replace(/[\r\n]+/g, ' ')).split(/[。.；;]/)[0] ?? '';
  return first.length > 0 ? [first] : [];
}

/** Where the steps come from - the checklist says "one sentence only" for `prose`. */
export function stepsSourceOf(body: string): StepsSource {
  const lines = body.replace(/\r\n?/g, '\n').split('\n');
  const start = lines.findIndex((line) => STEPS_HEADING_RE.test(line.trim()));
  if (start >= 0) {
    for (const line of lines.slice(start + 1)) {
      if (ANY_HEADING_RE.test(line.trim())) break;
      if (plainPhraseOf(line).length > 0) return 'heading';
    }
  }
  return lines.some((line) => LIST_ITEM_RE.test(line) && plainPhraseOf(line).length > 0)
    ? 'list'
    : 'prose';
}

export type ReadinessCheckId = 'trigger' | 'steps' | 'fits' | 'tags' | 'scope' | 'compact';

export interface ReadinessCheck {
  id: ReadinessCheckId;
  ok: boolean;
  /** Stable, code-level detail; the UI maps `id` to a dictionary key and shows this verbatim. */
  detail: string;
}

export type ReadinessLevel = 'ready' | 'advisory' | 'weak';

export interface ReadinessReport {
  level: ReadinessLevel;
  checks: ReadinessCheck[];
  /** Echoed from the input: the units the renderer actually produced for this skill. */
  units: { full: number; compact: number };
  /** How many step phrases the card writes (1..5). */
  steps: number;
}

export interface ReadinessInput {
  name: string;
  description: string;
  whenToUse: string;
  body: string;
  tags: readonly string[];
  models: readonly string[] | null;
  tiers: readonly string[] | null;
  /** The card units of `renderSkillCards` - supplied, never re-derived here. */
  units: { full: number; compact: number };
  /** `config.skill.bodyMaxUnits`: above it the full card is demoted to the compact one. */
  bodyMaxUnits: number;
  /** `SKILL_LIMITS.compactCardUnits`: the compact card's own ceiling. */
  compactCardUnits: number;
}

/**
 * The ids that make a card *weak* (it will not carry usable instructions) versus *advisory*
 * (it works, but the author should know).
 *
 * `compact` is advisory rather than weak on purpose: a compact card can only exceed its ceiling
 * while the full card fits, which means the two limits are configured inconsistently rather
 * than the content being bad.
 */
const WEAK_IDS: readonly ReadinessCheckId[] = ['steps', 'fits'];

/**
 * Six checks, no score. A single 0-100 number would trade explainability for a nicer-looking
 * badge, and this repository's rule is not to promise what it has not verified (spec E §4.3.3).
 *
 * @param input the stored fields plus the rendered units; nothing here reads a clock or a DB
 */
export function readinessOf(input: ReadinessInput): ReadinessReport {
  const when = whenSourceOf(input);
  const steps = stepsOfBody(input.body);
  const source = stepsSourceOf(input.body);
  const narrowed =
    (input.models !== null && input.models.length > 0) ||
    (input.tiers !== null && input.tiers.length > 0);
  const checks: ReadinessCheck[] = [
    {
      id: 'trigger',
      ok: when !== 'name',
      detail: when === 'name' ? 'name only' : when,
    },
    {
      id: 'steps',
      ok: source !== 'prose',
      detail: source === 'prose' ? `1 sentence, ${steps[0]?.length ?? 0} chars` : `${source}, ${steps.length}`,
    },
    {
      id: 'fits',
      ok: input.units.full <= input.bodyMaxUnits,
      detail: `${input.units.full} / ${input.bodyMaxUnits}`,
    },
    {
      id: 'tags',
      ok: input.tags.length > 0,
      detail: `${input.tags.length} tag${input.tags.length === 1 ? '' : 's'}`,
    },
    {
      id: 'scope',
      ok: !narrowed,
      detail: narrowed ? 'narrowed' : 'open',
    },
    {
      id: 'compact',
      ok: input.units.compact <= input.compactCardUnits,
      detail: `${input.units.compact} / ${input.compactCardUnits}`,
    },
  ];
  const failed = (ids: readonly ReadinessCheckId[]): boolean =>
    checks.some((check) => ids.includes(check.id) && !check.ok);
  const level: ReadinessLevel = failed(WEAK_IDS)
    ? 'weak'
    : checks.some((check) => !check.ok)
      ? 'advisory'
      : 'ready';
  return { level, checks, units: input.units, steps: steps.length };
}

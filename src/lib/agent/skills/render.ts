/**
 * Deterministic card rendering (spec SK §5.8). Nothing here is model-written: `when` and the
 * steps are derived from structured fields, so the same skill always renders the same bytes
 * (AC-SK-12) and a reviewer can predict what the model will read.
 *
 * Two forms, and a card is never cut: the caller takes `full`, else `compact`, else nothing
 * (§4.3-6). Both strings already went through `singleLine()`/`escapeFence()`, so the budget
 * units computed on them are exactly the units that reach the request body.
 */
import { escapeFence, singleLine, clip } from '@/lib/agent/text';
import type { Skill } from '@/lib/agent/skills/types';

const WHEN_MAX_CHARS = 160;
const STEP_MAX_CHARS = 60;
const STEPS_MAX = 5;

export interface SkillCardSource {
  slug: string;
  /** Used only when neither `whenToUse` nor `description` says anything. */
  name: string;
  version: number;
  whenToUse: string;
  description: string;
  body: string;
  /** The L2 pointer line, or `null` when no origin can be resolved. */
  more: string | null;
}

/** `when`: the explicit field, else the first clause of the description. */
export function whenOf(skill: Pick<Skill, 'whenToUse' | 'description' | 'name'>): string {
  const explicit = singleLine(skill.whenToUse ?? '');
  if (explicit.length > 0) return clip(singleLine(escapeFence(explicit)), WHEN_MAX_CHARS);
  const description = singleLine(skill.description ?? '');
  if (description.length === 0) return clip(singleLine(escapeFence(skill.name)), WHEN_MAX_CHARS);
  const cut = description.split(/[。；;.]/, 1)[0] ?? description;
  return clip(singleLine(escapeFence(cut)), WHEN_MAX_CHARS);
}

const MARKDOWN_NOISE = /(^|\s)(#{1,6}\s|[*_`>]|\d+[.)]\s|[-+]\s)|\[([^\]]*)\]\([^)]*\)/g;

/** Strip list markers, emphasis, links (text kept) and headings from one line. */
export function plainPhrase(line: string): string {
  let text = line.replace(/^\s*(?:[-*+]|\d+[.)])\s+/, '');
  text = text.replace(/\[([^\]]*)\]\([^)]*\)/g, '$1');
  text = text.replace(/[*_`>#]/g, ' ');
  text = text.replace(MARKDOWN_NOISE, ' ');
  return singleLine(text);
}

/**
 * Up to five leading phrases: from a `## Steps` / `## 步骤` section when the body has one,
 * else from the longest ordered/unordered list block, else the first sentence.
 */
export function stepsOf(body: string): string[] {
  const lines = body.replace(/\r\n?/g, '\n').split('\n');
  const start = lines.findIndex((line) => /^#{1,6}\s*(steps?|步骤|流程)\s*$/i.test(line.trim()));
  if (start >= 0) {
    const out: string[] = [];
    for (const line of lines.slice(start + 1)) {
      if (/^#{1,6}\s/.test(line.trim())) break;
      const phrase = plainPhrase(line);
      if (phrase.length === 0) continue;
      out.push(clip(phrase, STEP_MAX_CHARS));
      if (out.length >= STEPS_MAX) break;
    }
    if (out.length > 0) return out;
  }
  const list: string[] = [];
  let current: string[] = [];
  for (const line of lines) {
    const isItem = /^\s*(?:[-*+]|\d+[.)])\s+/.test(line);
    if (isItem) {
      const phrase = plainPhrase(line);
      if (phrase.length > 0) current.push(clip(phrase, STEP_MAX_CHARS));
      continue;
    }
    if (current.length > 0) {
      if (current.length > list.length) list.splice(0, list.length, ...current);
      current = [];
    }
  }
  if (current.length > list.length) list.splice(0, list.length, ...current);
  if (list.length > 0) return list.slice(0, STEPS_MAX);
  const paragraph = lines.find((line) => line.trim().length > 0) ?? '';
  const first = singleLine(paragraph).split(/[。.；;]/)[0] ?? '';
  return first.length > 0 ? [clip(first, STEP_MAX_CHARS)] : [];
}

function headerLine(slug: string, version: number, when: string): string {
  return `- [${slug}] v${Math.max(1, version)} · when: ${when}`;
}

/**
 * Render both card forms for one skill. `body` keeps its line breaks in the full card; the
 * compact one is a single line by construction (a wrapped line would cost extra units and
 * read like several entries).
 */
export function renderSkillCards(skill: SkillCardSource): { full: string; compact: string } {
  const when = whenOf(skill);
  const header = headerLine(skill.slug, skill.version, when);
  // Every DB-derived string is fenced, including the steps: they are the text the model reads
  // most often, and `plainPhrase` only narrows the surface, it does not close it (SK 4.3-5).
  const steps = stepsOf(skill.body)
    .map((step, index) => `${index + 1}) ${escapeFence(step)}`)
    .join(' ');
  const compactParts = [
    header,
    steps.length > 0 ? `steps: ${steps}` : '',
    skill.more ? `more: ${escapeFence(singleLine(skill.more))}` : '',
  ];
  const compact = compactParts.filter((part) => part.length > 0).join(' · ');
  const body = skill.body
    .replace(/\r\n?/g, '\n')
    .split('\n')
    .map((line) => escapeFence(line.replace(/\s+$/g, '')))
    .join('\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
  const full = [
    header,
    body.length > 0 ? body : '',
    skill.more ? `more: ${skill.more}` : '',
  ]
    .filter((part) => part.length > 0)
    .join('\n');
  return { full, compact };
}

/** The pointer line: an absolute URL when an origin is known, else the relative path. */
export function moreLineFor(slug: string, origin: string | null): string {
  return origin === null ? `GET /api/v1/skills/${slug}` : `GET ${origin}/api/v1/skills/${slug}`;
}

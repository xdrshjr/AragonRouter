/**
 * A dependency-free subset of YAML, enough for a `SKILL.md` frontmatter block (spec SK §5.10):
 * `key: value` pairs, one level of nesting, `[a, b]` inline lists, `- item` block lists,
 * quoted scalars and `#` comments. Anything it cannot parse is reported as an error so the
 * caller can fall back to a body-only draft instead of inventing fields.
 */

import { validateSkillInput } from '@/lib/agent/skills/validate';
import type { SkillDraft } from '@/lib/agent/skills/types';

export interface FrontmatterSplit {
  /** The parsed mapping, or `null` when the file has no leading `---` block. */
  data: Record<string, unknown> | null;
  /** Everything after the frontmatter block (or the whole text). */
  body: string;
  /** Human-readable problems; an empty list means the block parsed cleanly. */
  errors: string[];
}

const DELIMITER = '---';

function stripComment(line: string): string {
  // A `#` only opens a comment at the start of the line or after whitespace, so a URL or a
  // colour value that contains `#` survives.
  for (let i = 0; i < line.length; i += 1) {
    if (line[i] !== '#') continue;
    if (i === 0 || /\s/.test(line[i - 1] as string)) return line.slice(0, i);
  }
  return line;
}

function unquote(value: string): string {
  const text = value.trim();
  if (text.length < 2) return text;
  const first = text[0];
  const last = text[text.length - 1];
  if ((first === '"' && last === '"') || (first === "'" && last === "'")) {
    return text.slice(1, -1).replace(/\\(["'\\])/g, '$1');
  }
  return text;
}

/** `[a, b]`, `[]`, or a single scalar. Returns `undefined` when the value is not a list. */
export function parseInlineList(value: string): string[] | undefined {
  const text = value.trim();
  if (!text.startsWith('[') || !text.endsWith(']')) return undefined;
  const inner = text.slice(1, -1).trim();
  if (inner.length === 0) return [];
  return inner
    .split(',')
    .map((item) => unquote(item))
    .filter((item) => item.length > 0);
}

/** Split a `SKILL.md` into its frontmatter mapping and its body. */
export function splitFrontmatter(text: string): FrontmatterSplit {
  const normalized = text.replace(/^\uFEFF/, '').replace(/\r\n?/g, '\n');
  const lines = normalized.split('\n');
  if ((lines[0] ?? '').trim() !== DELIMITER) {
    return { data: null, body: normalized, errors: [] };
  }
  const end = lines.findIndex((line, index) => index > 0 && line.trim() === DELIMITER);
  if (end === -1) {
    return { data: null, body: normalized, errors: ['frontmatter is not closed with a --- line'] };
  }
  const parsed = parseYamlSubset(lines.slice(1, end));
  return {
    data: parsed.data,
    body: lines.slice(end + 1).join('\n').replace(/^\n+/, ''),
    errors: parsed.errors,
  };
}

interface Parsed {
  data: Record<string, unknown>;
  errors: string[];
}

/** The mapping parser: two levels deep, lists only as a leaf. */
export function parseYamlSubset(lines: readonly string[]): Parsed {
  const data: Record<string, unknown> = {};
  const errors: string[] = [];
  let parent: string | null = null;
  for (const raw of lines) {
    const line = stripComment(raw);
    if (line.trim().length === 0) continue;
    const indent = line.length - line.trimStart().length;
    const content = line.trim();
    if (content.startsWith('- ')) {
      const key = parent;
      if (key === null) {
        errors.push('a list item appears before any key');
        continue;
      }
      const current = data[key];
      const list = Array.isArray(current) ? (current as string[]) : [];
      list.push(unquote(content.slice(2)));
      data[key] = list;
      continue;
    }
    const colon = content.indexOf(':');
    if (colon <= 0) {
      errors.push(`cannot parse line: ${content.slice(0, 40)}`);
      continue;
    }
    const key = content.slice(0, colon).trim();
    const rest = content.slice(colon + 1).trim();
    if (indent > 0 && parent !== null) {
      const bucket = isRecord(data[parent]) ? (data[parent] as Record<string, string>) : {};
      const nested = rest.length === 0 ? '' : unquote(rest);
      bucket[key] = nested;
      data[parent] = bucket;
      continue;
    }
    parent = key;
    if (rest.length === 0) {
      data[key] = {} as Record<string, string>;
      continue;
    }
    const list = parseInlineList(rest);
    data[key] = list ?? unquote(rest);
  }
  return { data, errors };
}

export function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/** A string field of the mapping, or `null` when it is absent or not a scalar. */
export function readScalar(data: Record<string, unknown> | null, key: string): string | null {
  if (!data) return null;
  const value = data[key];
  if (typeof value === 'string') return value;
  if (typeof value === 'number' || typeof value === 'boolean') return String(value);
  return null;
}

function writeScalar(value: string): string {
  return /^[A-Za-z0-9 _.,/()@+-]+$/.test(value) ? value : JSON.stringify(value);
}

/**
 * Serialise a skill back to `SKILL.md`. Order is fixed so the same input always produces the
 * same bytes (a stable ETag and a stable diff in the console).
 */
export function buildSkillMarkdown(input: {
  name: string;
  description: string;
  whenToUse?: string;
  license?: string | null;
  tags?: readonly string[];
  frontmatter?: Record<string, unknown>;
  body: string;
}): string {
  const lines: string[] = [DELIMITER];
  lines.push(`name: ${writeScalar(input.name)}`);
  if (input.description.length > 0) lines.push(`description: ${writeScalar(input.description)}`);
  if (input.whenToUse !== undefined && input.whenToUse.length > 0) {
    lines.push(`when: ${writeScalar(input.whenToUse)}`);
  }
  if (input.license !== undefined && input.license !== null) lines.push(`license: ${writeScalar(input.license)}`);
  if (input.tags && input.tags.length > 0) lines.push(`tags: [${input.tags.join(', ')}]`);
  const extra = input.frontmatter ?? {};
  for (const [key, value] of Object.entries(extra)) {
    if (['name', 'description', 'when', 'when_to_use', 'license', 'tags'].includes(key)) continue;
    if (typeof value === 'string') lines.push(`${key}: ${writeScalar(value)}`);
    else if (typeof value === 'number' || typeof value === 'boolean') lines.push(`${key}: ${value}`);
    else if (Array.isArray(value)) {
      lines.push(`${key}: [${value.filter((item) => typeof item === 'string').join(', ')}]`);
    }
  }
  lines.push(DELIMITER, '');
  return `${lines.join('\n')}${input.body.replace(/\r\n?/g, '\n')}`;
}


/** What a parsed upload carries: a draft the editor may still change, plus its warnings. */
export interface ParsedSkillMarkdown {
  draft: SkillDraft;
  warnings: string[];
}

function filenameName(filename: string): string {
  const base = filename
    .replace(/\.(md|txt)$/i, '')
    .replace(/[-_]+/g, ' ')
    .trim();
  return base.length > 0 ? base : 'skill';
}

/**
 * Parse an uploaded `SKILL.md` into a validated draft (spec SK 5.10 steps 3-4). Nothing here
 * touches the database: the member reviews the draft in the editor and only then saves it.
 * A file without frontmatter still produces a draft, with a warning, because a hand-written
 * skill usually has none.
 *
 * @throws SkillError from `validateSkillInput` (validation, envelope tag, secret, limits)
 */
export function parseSkillMarkdown(content: string, filename = 'skill.md'): ParsedSkillMarkdown {
  const split = splitFrontmatter(content);
  const warnings: string[] = [...split.errors];
  const meta = split.data;
  const name = readScalar(meta, 'name') ?? filenameName(filename);
  const description = readScalar(meta, 'description') ?? '';
  const when = readScalar(meta, 'when') ?? readScalar(meta, 'when_to_use') ?? '';
  const license = readScalar(meta, 'license');
  const rawTags = meta?.tags;
  const tags = Array.isArray(rawTags)
    ? rawTags.filter((tag): tag is string => typeof tag === 'string')
    : typeof rawTags === 'string'
      ? rawTags.split(',').map((tag) => tag.trim())
      : [];
  if (meta === null) warnings.push('no frontmatter found: the name came from the file name');
  if (description.length === 0) warnings.push('no description: a skill without one ranks lower');
  if (when.length === 0) warnings.push('no when-to-use line: the card says less about when to use it');
  if (!/^#{1,6}\s*(steps?|步骤|流程)\s*$/im.test(split.body)) {
    warnings.push('no "## Steps" section: the compact card has no step list to show');
  }
  const clean = validateSkillInput({
    name,
    description,
    whenToUse: when,
    body: split.body,
    license,
    tags,
    source: 'upload',
  });
  const extra: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(meta ?? {})) {
    if (['name', 'description', 'when', 'when_to_use', 'license', 'tags'].includes(key)) continue;
    if (typeof value === 'string' || typeof value === 'number' || typeof value === 'boolean') {
      extra[key] = value;
    }
  }
  return {
    draft: {
      filename,
      slug: clean.slug,
      name: clean.name,
      description: clean.description,
      whenToUse: clean.whenToUse,
      body: clean.body,
      frontmatter: extra,
      license: clean.license,
      tags: clean.tags,
    },
    warnings,
  };
}

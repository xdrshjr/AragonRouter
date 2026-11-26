import { createHash } from 'node:crypto';
import { NON_ASCII_UNITS } from '@/lib/agent/limits';

/** Budget units of a string: ASCII 1, everything else {@link NON_ASCII_UNITS}. */
export function unitsOf(text: string): number {
  let total = 0;
  for (let i = 0; i < text.length; i += 1) {
    total += text.charCodeAt(i) < 128 ? 1 : NON_ASCII_UNITS;
  }
  return total;
}

/** Longest prefix of `text` that costs at most `maxUnits`, with an ellipsis when cut. */
export function clipUnits(text: string, maxUnits: number): string {
  if (maxUnits <= 0) return '';
  if (unitsOf(text) <= maxUnits) return text;
  let used = 0;
  let end = 0;
  const budget = Math.max(0, maxUnits - 1);
  for (; end < text.length; end += 1) {
    const cost = text.charCodeAt(end) < 128 ? 1 : NON_ASCII_UNITS;
    if (used + cost > budget) break;
    used += cost;
  }
  return `${text.slice(0, end).trimEnd()}…`;
}

/** Character clip with an ellipsis. */
export function clip(text: string, maxChars: number): string {
  if (text.length <= maxChars) return text;
  return `${text.slice(0, Math.max(0, maxChars - 1)).trimEnd()}…`;
}

/** Keep the head and the tail of a long text, joined by an ellipsis line; short text is whole. */
export function clipMiddle(text: string, headChars: number, tailChars: number): string {
  if (text.length <= headChars + tailChars) return text;
  return `${text.slice(0, headChars).trimEnd()}
…
${text.slice(text.length - tailChars).trimStart()}`;
}

/** Clip at a word boundary when one exists in the last 30% of the allowance. */
export function clipAtWord(text: string, maxChars: number): string {
  if (text.length <= maxChars) return text;
  const cut = text.slice(0, maxChars);
  const space = cut.lastIndexOf(' ');
  const base = space > maxChars * 0.7 ? cut.slice(0, space) : cut;
  return `${base.trimEnd()}…`;
}

export function collapseWhitespace(text: string): string {
  return text.replace(/\s+/g, ' ').trim();
}

export function singleLine(text: string): string {
  return collapseWhitespace(text.replace(/[\r\n]+/g, ' '));
}

const FENCE_TAG =
  /<(\s*\/?\s*)(aragon_agent|memory|gene_context|agent_review|agent_notice|org_guidance|aragon_capabilities|aragon_skills|aragon_graph)\b/gi;

/** Neutralise the envelope's own tags inside any text that came from a database or a model. */
export function escapeFence(text: string): string {
  return text.replace(FENCE_TAG, '&lt;$1$2');
}

/** Strip tag-looking fragments a reviewer should never emit. */
export function stripTagLikes(text: string): string {
  return text.replace(/<\/?[a-zA-Z_][\w-]*[^>]*>/g, '');
}

const EDGE_PUNCTUATION = /^[\s\p{P}\p{S}]+|[\s\p{P}\p{S}]+$/gu;

export function normalizeForFingerprint(text: string): string {
  return collapseWhitespace(text.normalize('NFKC').toLowerCase()).replace(EDGE_PUNCTUATION, '');
}

export function sha256Hex(text: string): string {
  return createHash('sha256').update(text).digest('hex');
}

/** `sha256(normalize(body))`: the identity of a memory (spec 5.9, RV-5). */
export function memoryFingerprint(body: string): string {
  return sha256Hex(normalizeForFingerprint(body));
}

/** `sha256(normalize(title) NUL normalize(body))`: the identity of an organization guidance entry. */
export function guidanceFingerprint(title: string, body: string): string {
  return sha256Hex(`${normalizeForFingerprint(title)}\u0000${normalizeForFingerprint(body)}`);
}

/** `sha256(normalize(name) NUL normalize(trigger))`: the identity of a gene (spec 5.8.1). */
export function geneFingerprint(name: string, trigger: string): string {
  return sha256Hex(`${normalizeForFingerprint(name)}\u0000${normalizeForFingerprint(trigger)}`);
}

/** Word set used by Jaccard: ASCII words plus single CJK characters. */
export function wordSet(text: string): Set<string> {
  const normalized = normalizeForFingerprint(text);
  const words = normalized.match(/[a-z0-9_]{2,}|[㐀-鿿]/g) ?? [];
  return new Set(words);
}

export function jaccard(a: string, b: string): number {
  const left = wordSet(a);
  const right = wordSet(b);
  if (left.size === 0 && right.size === 0) return 1;
  let shared = 0;
  for (const word of left) if (right.has(word)) shared += 1;
  const union = left.size + right.size - shared;
  return union === 0 ? 0 : shared / union;
}

/** Normalise a tag list: lowercase, trimmed, de-duplicated, bounded. */
export function normalizeTags(tags: readonly string[], maxCount: number, maxLength: number): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const raw of tags) {
    const tag = singleLine(raw).toLowerCase().slice(0, maxLength);
    if (tag.length === 0 || seen.has(tag)) continue;
    seen.add(tag);
    out.push(tag);
    if (out.length >= maxCount) break;
  }
  return out;
}

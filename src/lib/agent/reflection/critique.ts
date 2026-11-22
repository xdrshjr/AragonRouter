import { clipAtWord, collapseWhitespace, escapeFence, stripTagLikes } from '@/lib/agent/text';

export type CritiqueKind = 'ok' | 'advice' | 'empty';

export interface Critique {
  kind: CritiqueKind;
  text: string;
}

/**
 * "OK - on track." in any reasonable spelling (D-17: a regex, not string equality, otherwise
 * `Ok, on track` would become a permanent context tax). Anything with a continuation such as
 * "OK, but the tests are failing" is advice.
 */
const ON_TRACK =
  /^(?:ok\b[\s,.:;!\-–—]*)?(?:still\s+)?(?:is\s+)?on[\s-]?track[\s.!]*$/i;

export function isOnTrack(text: string): boolean {
  return ON_TRACK.test(text.trim());
}

/** A capability pass must never be echoed into a context, whoever wrote it there. */
const PASS_TOKEN = /\barp1\.\S+/gi;

function stripFences(raw: string): string {
  return raw.replace(/```[a-zA-Z0-9_-]*\n?/g, '').replace(/```/g, '');
}

/** Clean a reviewer reply into one of three outcomes (spec 5.6.3). */
export function normalizeCritique(raw: string, maxChars: number): Critique {
  const flat = collapseWhitespace(stripFences(raw).replace(PASS_TOKEN, ''));
  if (flat.length === 0) return { kind: 'empty', text: '' };
  if (isOnTrack(flat)) return { kind: 'ok', text: flat };
  const safe = collapseWhitespace(escapeFence(stripTagLikes(flat)));
  if (safe.length === 0) return { kind: 'empty', text: '' };
  return { kind: 'advice', text: clipAtWord(safe, maxChars) };
}

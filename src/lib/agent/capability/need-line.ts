import { CAPABILITY_LIMITS } from '@/lib/agent/limits';
import type { CapabilityId } from '@/lib/media/types';

export interface SplitNeed {
  /** The reply with the need line removed, newlines intact. */
  text: string;
  needs: CapabilityId[];
  /** Ids that were not in the catalogue, were duplicated away or exceeded the cap. */
  invalid: number;
}

/** A line of its own: `NEED: ai_image, tts` (full-width colon accepted). */
const STANDALONE = /^NEED\s*[:：]\s*(.+)$/i;

/**
 * The same line after a verdict (`OK - on track. NEED: ai_image`): small models often write it
 * that way. The tail must be nothing but ids and separators, so prose that merely contains the
 * word "need" never matches (spec CA RV-7).
 */
const TRAILING = /\s+NEED\s*[:：]\s*([a-z_]+(?:[,，、\s]+[a-z_]+)*)\s*$/i;

const SEPARATORS = /[,，、\s]+/;

interface Split {
  rest: string;
  list: string;
  /** The line sat after a verdict on the same line rather than on its own. */
  trailing: boolean;
}

function lastNonEmptyIndex(lines: readonly string[]): number {
  for (let index = lines.length - 1; index >= 0; index -= 1) {
    if ((lines[index] ?? '').trim().length > 0) return index;
  }
  return -1;
}

function splitOff(raw: string): Split | null {
  const lines = raw.split(/\r?\n/);
  const last = lastNonEmptyIndex(lines);
  if (last < 0) return null;
  const line = (lines[last] ?? '').trim();
  const alone = STANDALONE.exec(line);
  if (alone?.[1]) return { rest: lines.slice(0, last).join('\n'), list: alone[1], trailing: false };
  const trailing = TRAILING.exec(line);
  if (!trailing?.[1]) return null;
  const head = line.slice(0, trailing.index).trimEnd();
  return { rest: [...lines.slice(0, last), head].join('\n'), list: trailing[1], trailing: true };
}

/**
 * Take the optional final `NEED:` line off a reviewer reply (spec CA 5.10). Only the end of the
 * text is read, and only catalogue ids survive: every word of explanation is ignored, so a
 * reviewer that was talked into writing something else gains nothing (S-12). It must run on the
 * raw reply, before whitespace is collapsed, because the line boundary is a newline.
 */
export function splitNeedLine(raw: string, allowed: ReadonlySet<CapabilityId>): SplitNeed {
  const split = splitOff(raw);
  if (!split) return { text: raw, needs: [], invalid: 0 };
  const needs: CapabilityId[] = [];
  let invalid = 0;
  for (const token of split.list.toLowerCase().split(SEPARATORS).filter(Boolean)) {
    const isKnown = allowed.has(token as CapabilityId);
    const isNew = isKnown && !needs.includes(token as CapabilityId);
    if (isNew && needs.length < CAPABILITY_LIMITS.needMaxPerReview) needs.push(token as CapabilityId);
    else if (!isKnown || needs.length >= CAPABILITY_LIMITS.needMaxPerReview) invalid += 1;
  }
  // Prose that merely ends in "need: something" is not a protocol line: leave it alone.
  if (split.trailing && needs.length === 0) return { text: raw, needs: [], invalid: 0 };
  return { text: split.rest, needs, invalid };
}

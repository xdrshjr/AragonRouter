import { CLIENT_ENVELOPE_TAGS, CLIENT_UNWRAP_TAGS } from '@/lib/agent/limits';
import { collapseWhitespace } from '@/lib/agent/text';

/** Attribute text inside one opening tag is read at most this far: it bounds every probe. */
const ATTRIBUTE_SPAN = 256;

function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

interface StripTag {
  open: RegExp;
  close: RegExp;
}

const STRIP_TAGS: readonly StripTag[] = CLIENT_ENVELOPE_TAGS.map((tag) => {
  const name = escapeRegExp(tag);
  return {
    open: new RegExp(`<${name}(?=[\\s>/])`, 'gi'),
    close: new RegExp(`</${name}\\s*>`, 'gi'),
  };
});

const UNWRAP_PATTERN = new RegExp(
  `</?(?:${CLIENT_UNWRAP_TAGS.map(escapeRegExp).join('|')})(?:\\s[^>]{0,${ATTRIBUTE_SPAN}})?\\s*/?>`,
  'gi',
);

const OPEN_TAIL = new RegExp(`(?:\\s[^>]{0,${ATTRIBUTE_SPAN}})?>`, 'y');
const SELF_CLOSE = /\/>/y;
const SLASH = 47;

/** Where the opening tag whose name ends at `from` ends, or `null` when it is not well formed. */
function openingEnd(text: string, from: number): { end: number; selfClosing: boolean } | null {
  OPEN_TAIL.lastIndex = from;
  if (OPEN_TAIL.test(text)) {
    const end = OPEN_TAIL.lastIndex;
    return { end, selfClosing: text.charCodeAt(end - 2) === SLASH };
  }
  SELF_CLOSE.lastIndex = from;
  if (SELF_CLOSE.test(text)) return { end: SELF_CLOSE.lastIndex, selfClosing: true };
  return null;
}

/**
 * Drop every `<tag ...>...</tag>` block (and self-closing `<tag/>`) of one tag. Linear: the
 * search resumes after each removal, and once no closing tag is left, later openers can only
 * be self-closing.
 */
function stripTag(text: string, tag: StripTag): string {
  const pieces: string[] = [];
  let cursor = 0;
  let removedAny = false;
  let closeLeft = true;
  tag.open.lastIndex = 0;
  for (let match = tag.open.exec(text); match; match = tag.open.exec(text)) {
    const head = openingEnd(text, match.index + match[0].length);
    if (!head) continue;
    let removeTo = -1;
    if (closeLeft) {
      tag.close.lastIndex = head.end;
      const closing = tag.close.exec(text);
      if (closing) removeTo = closing.index + closing[0].length;
      else closeLeft = false;
    }
    if (removeTo < 0 && head.selfClosing) removeTo = head.end;
    if (removeTo < 0) continue;
    pieces.push(text.slice(cursor, match.index), ' ');
    cursor = removeTo;
    removedAny = true;
    tag.open.lastIndex = removeTo;
  }
  if (!removedAny) return text;
  pieces.push(text.slice(cursor));
  return pieces.join('');
}

/** Remove the markers of the user-text tags and keep what they wrapped. */
export function unwrapUserTags(text: string): string {
  return text.replace(UNWRAP_PATTERN, ' ');
}

/**
 * Remove the boilerplate a client wraps around a user message (spec 5.2.1, RV-2, P2-7):
 * first the user-text tags lose their markers (`CLIENT_UNWRAP_TAGS`), then every closed
 * `<system-reminder>...</system-reminder>`-style block from `CLIENT_ENVELOPE_TAGS` is
 * dropped, then whitespace collapses. Heuristic and lossy by design: it never throws, and a
 * tag missing from both tables just costs retrieval quality.
 */
export function stripClientEnvelopes(text: string): string {
  let out = unwrapUserTags(text);
  for (const tag of STRIP_TAGS) out = stripTag(out, tag);
  return collapseWhitespace(out);
}

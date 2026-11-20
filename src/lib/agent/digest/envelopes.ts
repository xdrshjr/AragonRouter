import { CLIENT_ENVELOPE_TAGS } from '@/lib/agent/limits';
import { collapseWhitespace } from '@/lib/agent/text';

function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

const ENVELOPE_PATTERNS: readonly RegExp[] = CLIENT_ENVELOPE_TAGS.map((tag) => {
  const name = escapeRegExp(tag);
  return new RegExp(`<${name}(?:\\s[^>]*)?>[\\s\\S]*?</${name}\\s*>|<${name}(?:\\s[^>]*)?/>`, 'gi');
});

/**
 * Remove the boilerplate a client wraps around a user message (spec 5.2.1, RV-2): every
 * closed `<system-reminder>...</system-reminder>`-style block from the table
 * `CLIENT_ENVELOPE_TAGS`, then collapse whitespace. Heuristic and lossy by design: it can
 * only make the text shorter and never throws; a tag missing from the table just costs
 * retrieval quality.
 */
export function stripClientEnvelopes(text: string): string {
  let out = text;
  for (const pattern of ENVELOPE_PATTERNS) out = out.replace(pattern, ' ');
  return collapseWhitespace(out);
}

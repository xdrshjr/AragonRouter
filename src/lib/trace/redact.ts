import { redactSecrets } from '@/lib/upstream';

/**
 * C-TRACE: the redaction step of the forensic pipeline (spec §9.1).
 *
 * A forensic body is *user content* - it is kept verbatim, because "what did the user
 * actually send" is the whole point. What must never survive is a credential: upstream keys,
 * client `ar-` keys, cookies, bearer tokens. `redactSecrets()` already owns the matching rules
 * for the values we know about; this module adds the two things a stored body needs and an
 * error message does not: counting the hits, and removing whole credential-bearing headers.
 *
 * Redaction runs *before* hashing and truncation (spec RV-11), so `bytes` / `sha256` describe
 * "the redacted full text" and an administrator can honestly compare two stored digests.
 */

/** The placeholder `redactSecrets()` writes; counting occurrences reuses the same string. */
const REDACTED = '[redacted]';

/**
 * Header names whose *values* are never stored, only the name.
 *
 * Kept as a Set of lower-case names because HTTP header names are case-insensitive and a
 * `Cookie` that survives because it arrived as `cookie` would defeat the whole matrix.
 */
const DROPPED_HEADERS = new Set([
  'authorization',
  'x-api-key',
  'x-goog-api-key',
  'api-key',
  'cookie',
  'set-cookie',
  'x-aragon-pass',
  'proxy-authorization',
]);

/** Result of one redaction pass. */
export interface RedactionResult {
  /** The redacted text, ready to be hashed and stored. */
  text: string;
  /** How many credential occurrences were replaced; the overview shows it as "N redacted". */
  hits: number;
}

/** Count placeholder occurrences, so the UI can say how much was removed. */
function countPlaceholders(text: string): number {
  let count = 0;
  let index = text.indexOf(REDACTED);
  while (index !== -1) {
    count += 1;
    index = text.indexOf(REDACTED, index + REDACTED.length);
  }
  return count;
}

/**
 * Redact one body: known secrets first, then count what changed.
 *
 * `secrets` is the caller's list of every credential this request could have touched (the
 * pool's attempted keys, the client's `ar-` key). Passing an empty list is legitimate: the
 * bearer-token pattern inside `redactSecrets()` still applies.
 */
export function redactBody(text: string, secrets: readonly (string | null | undefined)[]): RedactionResult {
  if (text.length === 0) return { text, hits: 0 };
  const before = countPlaceholders(text);
  const redacted = redactSecrets(text, [...secrets]);
  // Compare against what was already there: a user who pasted our own placeholder must not be
  // reported as "2 secrets redacted" - the count is evidence about our rules, not their text.
  return { text: redacted, hits: Math.max(0, countPlaceholders(redacted) - before) };
}

/**
 * Reduce a header map to the shape a forensic body may keep: name -> value, with the
 * credential-bearing names replaced by the placeholder.
 *
 * The *name* survives on purpose: "the client sent an Authorization header" is evidence,
 * while its value belongs to nobody's forensic trail.
 */
export function redactHeaders(headers: Headers): Record<string, string> {
  const out: Record<string, string> = {};
  headers.forEach((value, name) => {
    const lower = name.toLowerCase();
    out[lower] = DROPPED_HEADERS.has(lower) ? REDACTED : value;
  });
  return out;
}

/**
 * Render the request body evidence (spec §5.2 RV-02).
 *
 * The raw bytes are gone by the time `relay()` runs - `parseJsonBody()` consumed the stream
 * and only handed back the parsed object - so this is a *normalised re-serialisation*, and
 * every byte count and digest derived from it says exactly that. The UI must label it.
 */
export function renderRequestBody(
  body: Record<string, unknown>,
  headers: Headers,
  secrets: readonly (string | null | undefined)[],
): RedactionResult {
  const payload = {
    // The header evidence travels with the body because both are "what the client sent".
    headers: redactHeaders(headers),
    body,
  };
  return redactBody(JSON.stringify(payload, null, 2), secrets);
}

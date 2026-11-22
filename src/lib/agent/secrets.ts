/**
 * Refusal-only secret screening (spec 5.8.1): there is no "save anyway". A hit names the
 * offending field, never the matched text, so nothing secret reaches an error or a log.
 */

const PATTERNS: readonly RegExp[] = [
  /-----BEGIN [A-Z ]*PRIVATE KEY-----/,
  /\bsk-[A-Za-z0-9_-]{16,}/,
  /\bar-[A-Za-z0-9_-]{16,}/,
  /\barp1\.[A-Za-z0-9_-]{20,}/,
  /\bAKIA[0-9A-Z]{16}\b/,
  /\bgh[pousr]_[A-Za-z0-9]{20,}/,
  /\bxox[abprs]-[A-Za-z0-9-]{10,}/,
  /\beyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{5,}/,
  /\bbearer\s+[A-Za-z0-9._~+/=-]{20,}/i,
  /\b(?:password|passwd|pwd|secret|api[_-]?key|access[_-]?token|auth[_-]?token)\b\s*[:=]\s*["']?[^\s"']{6,}/i,
  /密码\s*[:：=]\s*\S{4,}/,
];

const LONG_TOKEN = /(?:^|[\s"'`=:])([A-Za-z0-9_\-+/=]{40,})(?=$|[\s"'`,;])/g;

function looksLikeOpaqueToken(text: string): boolean {
  for (const match of text.matchAll(LONG_TOKEN)) {
    const token = match[1] ?? '';
    if (/[0-9]/.test(token) && /[A-Za-z]/.test(token) && !/^[A-Za-z]+(?:-[A-Za-z]+)+$/.test(token)) {
      return true;
    }
  }
  return false;
}

export function containsSecret(text: string): boolean {
  return PATTERNS.some((pattern) => pattern.test(text)) || looksLikeOpaqueToken(text);
}

/** Name of the first field that looks like a secret, or `null` when every field is clean. */
export function screenSecrets(fields: Readonly<Record<string, string | null | undefined>>): string | null {
  for (const [name, value] of Object.entries(fields)) {
    if (typeof value === 'string' && value.length > 0 && containsSecret(value)) return name;
  }
  return null;
}

/**
 * OpenAI tool messages carry no error flag, so a failed tool call is recognised by what it
 * says: a leading `error`, a Python traceback, a non-zero exit code or an `is_error` JSON field.
 */
const ERROR_PATTERNS: readonly RegExp[] = [
  /^\s*error\b/i,
  /^\s*traceback \(most recent call last\)/i,
  /\bexit (?:code|status)[: ]+[1-9]\d*/i,
  /"is_?error"\s*:\s*true/i,
  /^\s*(?:fatal|exception)\b[: ]/i,
];

export function looksLikeToolError(text: string): boolean {
  const head = text.slice(0, 400);
  return ERROR_PATTERNS.some((pattern) => pattern.test(head));
}

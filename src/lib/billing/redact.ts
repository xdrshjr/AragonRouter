import { redactSecrets } from '@/lib/upstream';

/** `key=<value>` inside a query string or form body: the ZPay query API authenticates so. */
const KEY_PARAM_PATTERN = /([?&;\s]key=)[^&\s"'<>]*/gi;

/**
 * Scrub anything that could carry a payment credential out of text that may be stored or shown:
 * the known secrets (plain, percent-encoded, JSON-escaped), bearer tokens, and `key=` query
 * parameters (ZPay's `api.php?act=order&key=...` URL). B-4: the merchant key must never reach
 * a response, a log line, an event detail or an error message.
 */
export function scrubSecrets(text: string, secrets: Array<string | null | undefined> = []): string {
  if (!text) return text;
  return redactSecrets(text, secrets).replace(KEY_PARAM_PATTERN, '$1[redacted]');
}

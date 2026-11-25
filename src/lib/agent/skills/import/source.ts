/**
 * Fetch a web page for the importer (spec SK 5.9.1, L-SK-8).
 *
 * One snapshot, taken once: the text is extracted to plain characters and never re-fetched.
 * The request goes through the SSRF guard with `allowPrivate: false`, two same-host
 * redirects, a header timeout and a body timeout, and it leaves from the server's own
 * address (`SKILL_DIRECT_PLAN`) because a URL a member pasted has no egress owner.
 */
import { fetchWithGuard, type DnsLookup } from '@/lib/media/adapters/url-guard';
import { SKILL_DIRECT_PLAN, SKILL_LIMITS } from '@/lib/agent/limits';
import { SkillError } from '@/lib/agent/skills/errors';
import type { SkillImportErrorCode } from '@/lib/agent/skills/types';

const ALLOWED_TYPES: readonly string[] = [
  'text/html',
  'text/plain',
  'text/markdown',
  'application/json',
  'text/x-markdown',
];

export interface FetchedSource {
  text: string;
  contentType: string;
  bytes: number;
}

export interface FetchOptions {
  /** Test seam: the guard's own fetch, so a unit test never opens a socket. */
  fetchImpl?: typeof fetch;
  /** Test seam: the DNS resolver the guard checks every hop with. */
  lookup?: DnsLookup;
  /** Test seam for the body timeout (default `SKILL_LIMITS.importBodyTimeoutMs`). */
  bodyTimeoutMs?: number;
}

function failure(code: SkillImportErrorCode, message: string): SkillError {
  return new SkillError('SKILL_IMPORT_FAILED', message, { code });
}

function mediaTypeOf(header: string | null): string {
  return (header ?? '').split(';')[0]?.trim().toLowerCase() ?? '';
}

/** Enough of the HTML to read it as prose: no scripts, styles, comments or tags. */
export function extractPlainText(html: string): string {
  const withoutBlocks = html
    .replace(/<script\b[^>]*>[\s\S]*?<\/script>/gi, ' ')
    .replace(/<style\b[^>]*>[\s\S]*?<\/style>/gi, ' ')
    .replace(/<noscript\b[^>]*>[\s\S]*?<\/noscript>/gi, ' ')
    .replace(/<!--[\s\S]*?-->/g, ' ');
  const withBreaks = withoutBlocks
    .replace(/<\/(p|div|li|h[1-6]|tr|section|article|pre)>/gi, '\n')
    .replace(/<br\s*\/?>/gi, '\n');
  const text = withBreaks.replace(/<[^>]+>/g, ' ');
  return decodeEntities(text)
    .replace(/[ \t\u00a0]+/g, ' ')
    .replace(/\n{3,}/g, '\n\n')
    .trim()
    .slice(0, SKILL_LIMITS.importSourceCharsMax);
}

function decodeEntities(text: string): string {
  const named: Record<string, string> = {
    amp: '&',
    lt: '<',
    gt: '>',
    quot: '"',
    apos: "'",
    nbsp: ' ',
  };
  return text
    .replace(/&#x([0-9a-f]+);/gi, (_, hex: string) => safeChar(parseInt(hex, 16)))
    .replace(/&#(\d+);/g, (_, dec: string) => safeChar(parseInt(dec, 10)))
    .replace(/&([a-z]+);/gi, (match, name: string) => named[name.toLowerCase()] ?? match);
}

function safeChar(code: number): string {
  if (!Number.isFinite(code) || code < 32 || code > 0x10ffff) return ' ';
  try {
    return String.fromCodePoint(code);
  } catch {
    return ' ';
  }
}

async function readCapped(response: Response, maxBytes: number): Promise<{ text: string; bytes: number }> {
  const reader = response.body?.getReader();
  if (!reader) return { text: '', bytes: 0 };
  const chunks: Uint8Array[] = [];
  let total = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    total += value.byteLength;
    if (total > maxBytes) {
      await reader.cancel().catch(() => undefined);
      throw failure('fetch_too_large', `the page is larger than ${Math.floor(maxBytes / 1024)} KiB`);
    }
    chunks.push(value);
  }
  return { text: new TextDecoder('utf-8', { fatal: false }).decode(Buffer.concat(chunks)), bytes: total };
}

/**
 * Fetch and flatten one URL.
 *
 * @throws SkillError `SKILL_URL_REJECTED` when the URL fails the SSRF rules,
 *   `SKILL_IMPORT_FAILED` with `code` one of `fetch_failed` / `fetch_too_large` /
 *   `unsupported_content_type` / `timeout`
 */
export async function fetchSource(url: string, options: FetchOptions = {}): Promise<FetchedSource> {
  const signal = AbortSignal.timeout(options.bodyTimeoutMs ?? SKILL_LIMITS.importBodyTimeoutMs);
  let response: Response;
  try {
    const sent = await fetchWithGuard(url, {
      plan: SKILL_DIRECT_PLAN,
      allowPrivate: false,
      source: 'client',
      field: 'url',
      timeoutMs: SKILL_LIMITS.importHeaderTimeoutMs,
      maxRedirects: SKILL_LIMITS.importMaxRedirects,
      signal,
      fetchImpl: options.fetchImpl,
      lookup: options.lookup,
    });
    response = sent.response;
  } catch (error) {
    const rejected = (error as { code?: string }).code === 'invalid_request';
    if (rejected) {
      throw new SkillError('SKILL_URL_REJECTED', 'that address is not allowed', { field: 'url' });
    }
    const name = (error as { name?: string }).name;
    if (name === 'TimeoutError' || name === 'AbortError') {
      throw failure('timeout', 'the page took too long to answer');
    }
    throw failure('fetch_failed', 'the page could not be fetched');
  }
  const contentType = mediaTypeOf(response.headers.get('content-type'));
  // A response with no content type at all is refused as well: "unknown" must not silently be
  // treated as readable text, because that is how a binary payload reaches the compiler.
  if (!ALLOWED_TYPES.includes(contentType)) {
    throw failure(
      'unsupported_content_type',
      `the page is ${contentType || 'of an unknown type'}, which cannot be read`,
    );
  }
  if (!response.status || response.status >= 400) {
    throw failure('fetch_failed', `the page answered ${response.status}`);
  }
  const body = await readCapped(response, SKILL_LIMITS.importFetchBytesMax);
  const isHtml = contentType === 'text/html' || /^\s*<(!doctype|html)/i.test(body.text);
  const text = isHtml ? extractPlainText(body.text) : body.text.slice(0, SKILL_LIMITS.importSourceCharsMax);
  if (text.trim().length === 0) throw failure('fetch_failed', 'the page had no readable text');
  return { text, contentType, bytes: body.bytes };
}

/**
 * The search cursor (spec §5.7.D): an unsigned, opaque-looking token that binds a next page
 * to the upstream instance that produced the previous one, because another instance would
 * answer a different result set and the page numbers would no longer mean anything.
 *
 * It is the base64url of `{v:1, p:<providerId>, page:n}`. `p` is always the instance's
 * random id and never a name, preset or host (RV-20): a member who decodes it learns nothing
 * identifiable.
 */

import { MediaValidationError } from '../errors';

const CURSOR_VERSION = 1;
const MAX_CURSOR_LENGTH = 512;
const MAX_CURSOR_PAGE = 100_000;
const BASE64URL = /^[A-Za-z0-9_-]+$/;
const PROVIDER_ID = /^[A-Za-z0-9_-]{1,128}$/;

export interface SearchCursor {
  providerId: string;
  /** 1-based page the cursor points at. */
  page: number;
}

function invalidCursor(): MediaValidationError {
  return new MediaValidationError('the cursor is not valid', 'invalid_cursor', 'cursor');
}

/** Encode a cursor for `nextCursor`. */
export function encodeCursor(cursor: SearchCursor): string {
  const payload = JSON.stringify({ v: CURSOR_VERSION, p: cursor.providerId, page: cursor.page });
  return Buffer.from(payload, 'utf8').toString('base64url');
}

function isProviderId(value: unknown): value is string {
  return typeof value === 'string' && PROVIDER_ID.test(value);
}

function isCursorPage(value: unknown): value is number {
  if (typeof value !== 'number' || !Number.isInteger(value)) return false;
  return value >= 1 && value <= MAX_CURSOR_PAGE;
}

function parsePayload(raw: string): unknown {
  try {
    return JSON.parse(Buffer.from(raw, 'base64url').toString('utf8'));
  } catch {
    // Every way of failing to read a cursor is the same answer: it is not one of ours.
    throw invalidCursor();
  }
}

/**
 * Decode a client-supplied cursor.
 *
 * @throws MediaValidationError (`invalid_cursor`) for anything that is not a cursor this
 *   module produced
 */
export function decodeCursor(raw: string): SearchCursor {
  if (typeof raw !== 'string' || raw.length > MAX_CURSOR_LENGTH || !BASE64URL.test(raw)) {
    throw invalidCursor();
  }
  const payload = parsePayload(raw);
  if (typeof payload !== 'object' || payload === null) throw invalidCursor();
  const { v, p, page } = payload as Record<string, unknown>;
  if (v !== CURSOR_VERSION || !isProviderId(p) || !isCursorPage(page)) throw invalidCursor();
  return { providerId: p, page };
}

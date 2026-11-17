/**
 * Shared plumbing of the media administration routes and the two member routes
 * (`/api/admin/capabilit*`, `/api/admin/media-assets*`, `/api/me/media/*`).
 *
 * A route here is deliberately thin: guard, parse, call the library, map with `view.ts`.
 * What every one of them must agree on lives here exactly once - the guard that turns a
 * typed media error into the `{error:{message,code}}` envelope, the bounded body readers
 * and the paging query readers - so the 24 handlers cannot answer the same mistake with
 * different statuses. The file name starts with an underscore: Next does not treat it as a
 * route.
 */

import {
  mapDomainError,
  parseJsonBody,
  withAdmin,
  withAuth,
  type AuthHandler,
  type MediaCaller,
} from '@/lib/api-helpers';
import { CapabilityNotFoundError, MediaValidationError } from '@/lib/media/errors';
import { assetOfJob } from '@/lib/media/gateway';
import { describeJob } from '@/lib/media/view';
import type { JobDto } from '@/lib/media/view-types';
import {
  isCapabilityId,
  type AssetKind,
  type CapabilityId,
  type MediaJobRow,
} from '@/lib/media/types';
import type { AuthContext } from '@/lib/types';
import { parseOptionalBody } from '../providers/[id]/credentials/_shared';

/** Rows per page when the caller names no `limit`. */
export const PAGE_LIMIT_DEFAULT = 50;
/** The most rows one page may carry. */
export const PAGE_LIMIT_MAX = 200;

/** The kinds of file the asset library stores, in the order a filter lists them. */
export const ASSET_KINDS: readonly AssetKind[] = ['image', 'video', 'audio'];

/** Same shape the keyset cursors of jobs and assets have: `<created_at>|<id>`. */
const CURSOR_PATTERN = /^\d{1,16}\|[0-9A-Za-z-]{1,64}$/;

/**
 * Run an admin handler: `withAdmin` answers 401 / 403, and a typed media error thrown inside
 * becomes its documented status and stable `code` instead of an unstructured 500. Anything
 * unexpected is rethrown for `withAdmin` to log and answer with a plain 500.
 */
export function withMediaAdmin(request: Request, handler: AuthHandler): Promise<Response> {
  return withAdmin(request, (incoming, auth) => runMapped(handler, incoming, auth));
}

/** Same as {@link withMediaAdmin} for the member surface: any live session, scoped to itself. */
export function withMediaMember(request: Request, handler: AuthHandler): Promise<Response> {
  return withAuth(request, (incoming, auth) => runMapped(handler, incoming, auth));
}

async function runMapped(
  handler: AuthHandler,
  request: Request,
  auth: AuthContext,
): Promise<Response> {
  try {
    return await handler(request, auth);
  } catch (error) {
    const mapped = mapDomainError(error);
    if (mapped) return mapped;
    throw error;
  }
}

/**
 * The capability a path names.
 *
 * @throws CapabilityNotFoundError (404) for an id outside the six capabilities.
 */
export function requireCapabilityId(id: string): CapabilityId {
  if (!isCapabilityId(id)) throw new CapabilityNotFoundError(`unknown capability: ${id}`);
  return id;
}

/** The timeline actor of an administrator: `user:<id>`. */
export function adminActorOf(auth: AuthContext): string {
  return `user:${auth.user.id}`;
}

/**
 * The administrator as a media caller, for the operations that check ownership (cancelling
 * somebody's job). `isAdmin` is what lets it through; it owns no quota and no tier.
 */
export function adminCallerOf(auth: AuthContext): MediaCaller {
  return {
    via: 'session',
    userId: auth.user.id,
    apiKeyId: null,
    tier: null,
    isAdmin: true,
    isUnscoped: true,
    key: `user:${auth.user.id}`,
  };
}

/* ------------------------------------------------------------------ bodies */

function toValidationError(failure: { message: string; status: number }): MediaValidationError {
  const code = failure.status === 413 ? 'request_too_large' : 'invalid_request';
  return new MediaValidationError(failure.message, code);
}

/**
 * Read the JSON object body of a write.
 *
 * @throws MediaValidationError `request_too_large` (413) or `invalid_request` (400).
 */
export async function readAdminBody(request: Request): Promise<Record<string, unknown>> {
  const parsed = await parseJsonBody(request);
  if (parsed.ok) return parsed.body;
  throw toValidationError(parsed);
}

/**
 * Like {@link readAdminBody}, but a genuinely absent body is `{}` (a "run it" button posts
 * nothing). Malformed JSON, a non-object root and an oversized body still fail.
 */
export async function readOptionalAdminBody(request: Request): Promise<Record<string, unknown>> {
  const parsed = await parseOptionalBody(request);
  if (parsed.ok) return parsed.body;
  throw toValidationError(parsed);
}

/** An optional string field; `null` and absence both read as "not given". */
export function readOptionalString(
  body: Record<string, unknown>,
  field: string,
): string | undefined {
  const value = body[field];
  if (value === undefined || value === null) return undefined;
  if (typeof value === 'string') return value;
  throw new MediaValidationError(`${field} must be a string`, 'invalid_request', field);
}

/** An optional boolean field; `null` and absence both read as "not given". */
export function readOptionalBoolean(
  body: Record<string, unknown>,
  field: string,
): boolean | undefined {
  const value = body[field];
  if (value === undefined || value === null) return undefined;
  if (typeof value === 'boolean') return value;
  throw new MediaValidationError(`${field} must be true or false`, 'invalid_request', field);
}

/** A required string field, trimmed and non-empty, of at most `maxChars` characters. */
export function readRequiredString(
  body: Record<string, unknown>,
  field: string,
  maxChars: number,
): string {
  const value = body[field];
  const text = typeof value === 'string' ? value.trim() : '';
  if (text.length === 0 || text.length > maxChars) {
    throw new MediaValidationError(
      `${field} must be a non-empty string of at most ${maxChars} characters`,
      'invalid_request',
      field,
    );
  }
  return text;
}

/** A required choice from a closed set; the message names the field and the options. */
export function readChoice<T extends string>(
  raw: unknown,
  allowed: readonly T[],
  field: string,
): T {
  if (typeof raw === 'string' && (allowed as readonly string[]).includes(raw)) return raw as T;
  throw new MediaValidationError(
    `${field} must be one of: ${allowed.join(', ')}`,
    'invalid_request',
    field,
  );
}

/* ------------------------------------------------------------------ query strings */

/** A query parameter's trimmed text; absent and blank both read as `undefined`. */
export function readQueryText(params: URLSearchParams, name: string): string | undefined {
  const value = params.get(name)?.trim();
  return value ? value : undefined;
}

/** An optional filter that must be one of a closed set when it is given. */
export function readQueryChoice<T extends string>(
  params: URLSearchParams,
  name: string,
  allowed: readonly T[],
): T | undefined {
  const value = readQueryText(params, name);
  return value === undefined ? undefined : readChoice(value, allowed, name);
}

/**
 * The `limit` of a page: an integer from 1 to {@link PAGE_LIMIT_MAX}. A malformed value is a
 * 400 rather than a quiet default, because a console that asked for 500 rows and was handed
 * 50 would believe the list had ended.
 */
export function readPageLimit(params: URLSearchParams): number {
  const raw = readQueryText(params, 'limit');
  if (raw === undefined) return PAGE_LIMIT_DEFAULT;
  const value = /^\d{1,6}$/.test(raw) ? Number(raw) : Number.NaN;
  if (value >= 1 && value <= PAGE_LIMIT_MAX) return value;
  throw new MediaValidationError(
    `limit must be an integer from 1 to ${PAGE_LIMIT_MAX}`,
    'invalid_request',
    'limit',
  );
}

/**
 * The keyset `cursor` of a page, or `null` for the first one. A cursor this API did not
 * issue is a 400: restarting from page one would look like "no more rows" and drop data.
 */
export function readPageCursor(params: URLSearchParams): string | null {
  const raw = readQueryText(params, 'cursor');
  if (raw === undefined) return null;
  if (CURSOR_PATTERN.test(raw)) return raw;
  throw new MediaValidationError('cursor is not valid', 'invalid_cursor', 'cursor');
}

/* ------------------------------------------------------------------ jobs */

/**
 * A job as one surface shows it, with its asset once it has succeeded. The admin view never
 * carries the prompt (RV-24); the owner's view does.
 */
export function describeJobFor(row: MediaJobRow, forAdmin: boolean): JobDto {
  return describeJob(row, { forAdmin, asset: assetOfJob(row) });
}

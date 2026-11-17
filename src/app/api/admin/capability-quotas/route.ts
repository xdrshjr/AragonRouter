import { getApiKey } from '@/lib/apikeys';
import { ok, okList } from '@/lib/api-helpers';
import { CapabilityNotFoundError, MediaValidationError } from '@/lib/media/errors';
import {
  clearQuotaOverride,
  labelQuotaScope,
  listQuotaOverrides,
  setQuotaOverride,
  type QuotaOverride,
  type QuotaScope,
  type QuotaScopeType,
} from '@/lib/media/quota';
import { CAPABILITY_IDS, type CapabilityId } from '@/lib/media/types';
import { describeQuotaOverride } from '@/lib/media/view';
import type { QuotaOverrideDto } from '@/lib/media/view-types';
import { getUserById } from '@/lib/users';
import { noContent } from '../airports/_shared';
import {
  adminActorOf,
  readAdminBody,
  readChoice,
  readQueryText,
  readRequiredString,
  withMediaAdmin,
} from '../capabilities/_shared';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const SCOPE_TYPES = ['user', 'key'] as const;
const SCOPE_ID_MAX_CHARS = 64;

/** The scope and capability a write or a delete addresses. */
interface OverrideAddress {
  scope: QuotaScope;
  capabilityId: CapabilityId;
}

/** Read the address from a body or a query: `{scopeType, scopeId, capabilityId}`. */
function readAddress(source: Record<string, unknown>): OverrideAddress {
  const scopeType: QuotaScopeType = readChoice(source.scopeType, SCOPE_TYPES, 'scopeType');
  const scopeId = readRequiredString(source, 'scopeId', SCOPE_ID_MAX_CHARS);
  const capabilityId = readChoice(source.capabilityId, CAPABILITY_IDS, 'capabilityId');
  return { scope: { scopeType, scopeId }, capabilityId };
}

function readQueryAddress(params: URLSearchParams): OverrideAddress {
  return readAddress({
    scopeType: readQueryText(params, 'scopeType'),
    scopeId: readQueryText(params, 'scopeId'),
    capabilityId: readQueryText(params, 'capabilityId'),
  });
}

function readScopeTypes(params: URLSearchParams): readonly QuotaScopeType[] {
  const requested = readQueryText(params, 'scopeType');
  if (requested === undefined) return SCOPE_TYPES;
  return [readChoice(requested, SCOPE_TYPES, 'scopeType')];
}

/**
 * An override can only be set for an account, or for a system-level key, that exists.
 *
 * A key that belongs to an account is charged to that account (`quotaScopeOf`), so a row
 * for the key itself would be saved, listed and never consulted: the limit the administrator
 * thinks they set would not apply. It is refused with the way out instead.
 */
function assertScopeExists(scope: QuotaScope): void {
  if (scope.scopeType === 'user') {
    if (!getUserById(scope.scopeId)) throw new CapabilityNotFoundError('user not found');
    return;
  }
  const key = getApiKey(scope.scopeId);
  if (!key) throw new CapabilityNotFoundError('key not found');
  if (key.ownerUserId !== null) {
    throw new MediaValidationError(
      'this key belongs to an account and shares its limit; set the limit on the account',
      'invalid_request',
      'scopeId',
    );
  }
}

function readDailyLimit(body: Record<string, unknown>): number {
  if (typeof body.dailyLimit === 'number') return body.dailyLimit;
  throw new MediaValidationError(
    'dailyLimit must be an integer between 0 and 100000',
    'invalid_request',
    'dailyLimit',
  );
}

function toDto(override: QuotaOverride): QuotaOverrideDto {
  return describeQuotaOverride(override, labelQuotaScope(override.scope));
}

/**
 * The per-account / per-key quota overrides. Only rows that actually carry a limit are
 * listed: the day counters of everybody else would drown the list (RV-7).
 *
 * Query: `scopeType=user|key` (both kinds when absent).
 *
 * @returns `200 {data: QuotaOverrideDto[]}` with `scopeLabel` (the username or key name) and
 *   today's use; `400` for an unknown scope type.
 */
export async function GET(request: Request): Promise<Response> {
  return withMediaAdmin(request, (incoming) => {
    const now = Date.now();
    const scopeTypes = readScopeTypes(new URL(incoming.url).searchParams);
    const overrides = scopeTypes.flatMap((scopeType) => listQuotaOverrides({ scopeType, now }));
    return okList(overrides.map(toDto));
  });
}

/**
 * Create or change one override.
 *
 * Body: `{scopeType: 'user' | 'key', scopeId, capabilityId, dailyLimit}` with `dailyLimit` an
 * integer 0..100000 (`0` = unlimited). Today's counter of an account that already has a row
 * is left as it was.
 *
 * @returns `200 {data: QuotaOverrideDto}`; `404` when the account or key does not exist;
 *   `400` for a malformed field.
 */
export async function PUT(request: Request): Promise<Response> {
  return withMediaAdmin(request, async (incoming, auth) => {
    const body = await readAdminBody(incoming);
    const { scope, capabilityId } = readAddress(body);
    const dailyLimit = readDailyLimit(body);
    assertScopeExists(scope);
    const now = Date.now();
    setQuotaOverride({ scope, capabilityId, dailyLimit, actor: adminActorOf(auth), now });
    const written = listQuotaOverrides({ scopeType: scope.scopeType, now }).find(
      (entry) => entry.scope.scopeId === scope.scopeId && entry.capabilityId === capabilityId,
    );
    if (!written) throw new CapabilityNotFoundError('override not found');
    return ok(toDto(written));
  });
}

/**
 * Restore inheritance for one account or key: the override's limit goes back to "none" and
 * the row stays, so what was already used today still counts (RV-7). Idempotent: clearing an
 * override that is not there is a `204` as well.
 *
 * Query: `scopeType`, `scopeId`, `capabilityId` (all required).
 *
 * @returns `204` (no body); `400` for a missing or malformed parameter.
 */
export async function DELETE(request: Request): Promise<Response> {
  return withMediaAdmin(request, (incoming, auth) => {
    const { scope, capabilityId } = readQueryAddress(new URL(incoming.url).searchParams);
    clearQuotaOverride({ scope, capabilityId, actor: adminActorOf(auth) });
    return noContent();
  });
}

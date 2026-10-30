import {
  buildLogsQuery,
  buildStatsQuery,
  type LogsQueryInput,
} from '@/components/console/log-query';
import {
  USER_TIERS,
  type ApiKeyCreated,
  type ApiKeyPublic,
  type CreateModelPayload,
  type CreateProviderPayload,
  type CreateUserPayload,
  type ListUsersInput,
  type ModelGrantChange,
  type ModelGrantResult,
  type ModelGrants,
  type ModelPublic,
  type ModelSyncResult,
  type ProviderPublic,
  type ProviderTestResult,
  type RegistrationSetting,
  type RequestLogPublic,
  type StatsPayload,
  type StatsRange,
  type UpdateModelPayload,
  type UpdateProviderPayload,
  type UpdateUserPayload,
  type UserDetailPublic,
  type UserPublic,
  type UserTier,
  type UsersPage,
} from '@/components/console/types';
import { protocolShapeError, readCount, readIdentifier, readOptionalText } from './shapes';
import { ApiError, adminRequest, unwrapData, unwrapList } from './transport';

/**
 * C3 / C5-C8 / C-MODELS-WIRE / C-USERS-WIRE / C-SETTINGS-WIRE: the administrator scope.
 *
 * Every call here is `/api/admin/**`, so a 401 means the session is gone and the transport
 * raises the `session-expiry` signal for the shell. The catalog answers are validated
 * before the UI renders them - a model without an id cannot be toggled, a grant cell that
 * is missing counts as *allowed* (C-CATALOG says a model without a stored row is open for
 * every tier) - while the plain record endpoints pass the envelope through unchanged.
 */

/* ---- C3 - admin session ---- */

/** Validate the current cookie. Resolves on success, throws `ApiError(401)` otherwise. */
export async function getSession(signal?: AbortSignal): Promise<boolean> {
  const payload = await adminRequest('/session', { signal });
  const data = unwrapData<{ ok?: unknown }>(payload);
  return data !== null && typeof data === 'object' && data.ok === true;
}

/** Exchange the admin password for a session cookie. */
export async function signIn(password: string, signal?: AbortSignal): Promise<void> {
  await adminRequest('/session', { method: 'POST', body: { password }, signal });
}

/** Clear the session cookie. */
export async function signOut(): Promise<void> {
  await adminRequest('/session', { method: 'DELETE' });
}

/* ---- C5 - API keys ---- */

export async function listKeys(signal?: AbortSignal): Promise<ApiKeyPublic[]> {
  const payload = await adminRequest('/keys', { signal });
  return unwrapList<ApiKeyPublic>(payload).data;
}

/** Create a key; the plaintext `key` in the response is the only chance to copy it. */
export async function createKey(name: string, signal?: AbortSignal): Promise<ApiKeyCreated> {
  const payload = await adminRequest('/keys', { method: 'POST', body: { name }, signal });
  return unwrapData<ApiKeyCreated>(payload);
}

/** Soft-revoke a key. Resolves with the id the server confirmed. */
export async function revokeKey(id: string, signal?: AbortSignal): Promise<string> {
  const payload = await adminRequest(`/keys/${encodeURIComponent(id)}`, {
    method: 'DELETE',
    signal,
  });
  return unwrapData<{ id: string }>(payload).id;
}

/* ---- C6 - providers ---- */

export async function listProviders(signal?: AbortSignal): Promise<ProviderPublic[]> {
  const payload = await adminRequest('/providers', { signal });
  return unwrapList<ProviderPublic>(payload).data;
}

export async function createProvider(
  input: CreateProviderPayload,
  signal?: AbortSignal,
): Promise<ProviderPublic> {
  const payload = await adminRequest('/providers', { method: 'POST', body: input, signal });
  return unwrapData<ProviderPublic>(payload);
}

export async function updateProvider(
  id: string,
  patch: UpdateProviderPayload,
  signal?: AbortSignal,
): Promise<ProviderPublic> {
  const payload = await adminRequest(`/providers/${encodeURIComponent(id)}`, {
    method: 'PATCH',
    body: patch,
    signal,
  });
  return unwrapData<ProviderPublic>(payload);
}

export async function deleteProvider(id: string, signal?: AbortSignal): Promise<string> {
  const payload = await adminRequest(`/providers/${encodeURIComponent(id)}`, {
    method: 'DELETE',
    signal,
  });
  return unwrapData<{ id: string }>(payload).id;
}

/** Probe `{baseUrl}/v1/models` through the gateway (5s budget, key never echoed). */
export async function testProvider(id: string, signal?: AbortSignal): Promise<ProviderTestResult> {
  const payload = await adminRequest(`/providers/${encodeURIComponent(id)}/test`, {
    method: 'POST',
    signal,
  });
  const data = unwrapData<Partial<ProviderTestResult>>(payload);
  return {
    ok: data?.ok === true,
    message:
      typeof data?.message === 'string' && data.message.trim().length > 0
        ? data.message
        : 'The provider test returned no message.',
  };
}

/* ---- C7 - statistics ---- */

export async function getStats(range: StatsRange, signal?: AbortSignal): Promise<StatsPayload> {
  const payload = await adminRequest(`/stats${buildStatsQuery(range)}`, { signal });
  return unwrapData<StatsPayload>(payload);
}

/* ---- C8 - request logs ---- */

export async function listLogs(
  input: LogsQueryInput,
  signal?: AbortSignal,
): Promise<{ data: RequestLogPublic[]; nextCursor: string | null }> {
  const payload = await adminRequest(`/logs${buildLogsQuery(input)}`, { signal });
  return unwrapList<RequestLogPublic>(payload);
}

/* ---- C-MODELS-WIRE - model catalog and the three-tier grant matrix ---- */

/**
 * Read one grant cell. A missing or malformed cell is **allowed**: C-CATALOG says a model
 * without a stored row is open for every tier, and rendering "off" would make an operator
 * close a grant that is open.
 */
function readGrantCell(grants: unknown, tier: UserTier): boolean {
  if (grants === null || typeof grants !== 'object') return true;
  const value = (grants as Record<string, unknown>)[tier];
  return typeof value === 'boolean' ? value : true;
}

/** Coerce whatever arrived into exactly three booleans, in `USER_TIERS` order. */
function normalizeGrantRecord(grants: unknown): Record<UserTier, boolean> {
  const normalized = {} as Record<UserTier, boolean>;
  for (const tier of USER_TIERS) normalized[tier] = readGrantCell(grants, tier);
  return normalized;
}

/** One catalog entry; anything without a usable id/`modelId` is a protocol fault. */
function normalizeModel(raw: unknown): ModelPublic {
  if (raw === null || typeof raw !== 'object') throw protocolShapeError('model');
  const record = raw as Record<string, unknown>;
  return {
    id: readIdentifier(record.id, 'model'),
    modelId: readIdentifier(record.modelId, 'model'),
    provider: readOptionalText(record.provider),
    note: readOptionalText(record.note),
    enabled: record.enabled === true,
    createdAt: typeof record.createdAt === 'string' ? record.createdAt : '',
    grants: normalizeGrantRecord(record.grants),
  };
}

/** One cell write: `{modelId, tier, allowed}` as the server echoes it. */
function normalizeGrantResult(raw: unknown): ModelGrantResult {
  if (raw === null || typeof raw !== 'object') throw protocolShapeError('grant');
  const record = raw as Record<string, unknown>;
  const tier = record.tier;
  if (typeof tier !== 'string' || !(USER_TIERS as readonly string[]).includes(tier)) {
    throw protocolShapeError('grant');
  }
  if (typeof record.allowed !== 'boolean') throw protocolShapeError('grant');
  return {
    modelId: readIdentifier(record.modelId, 'grant'),
    tier: tier as UserTier,
    allowed: record.allowed,
  };
}

/** The per-tier grant index (`GET /api/admin/models/grants`). */
function normalizeModelGrants(raw: unknown): ModelGrants {
  if (raw === null || typeof raw !== 'object') throw protocolShapeError('grant index');
  const record = raw as Record<string, unknown>;
  const index = {} as ModelGrants;
  for (const tier of USER_TIERS) {
    const value = record[tier];
    index[tier] = Array.isArray(value)
      ? value.filter((entry): entry is string => typeof entry === 'string' && entry.length > 0)
      : [];
  }
  return index;
}

/** `{added, updated, failedProviders}` - a negative or non-finite count is clamped to `0`. */
function normalizeSyncResult(raw: unknown): ModelSyncResult {
  if (raw === null || typeof raw !== 'object') throw protocolShapeError('sync');
  const record = raw as Record<string, unknown>;
  const failed = Array.isArray(record.failedProviders)
    ? record.failedProviders.filter(
        (entry): entry is string => typeof entry === 'string' && entry.trim().length > 0,
      )
    : [];
  return {
    added: readCount(record.added),
    updated: readCount(record.updated),
    failedProviders: failed,
  };
}

/** C-MODELS-WIRE: every catalog entry with its three tier switches. */
export async function listModels(signal?: AbortSignal): Promise<ModelPublic[]> {
  const payload = await adminRequest('/models', { signal });
  return unwrapList<unknown>(payload).data.map(normalizeModel);
}

/**
 * C-MODELS-WIRE: add a model (or refresh an existing one by `modelId`). A new entry starts
 * with all three tiers allowed (C-CATALOG); re-posting an existing `modelId` never resets the
 * matrix, which is what makes this safe to retry.
 */
export async function createModel(
  input: CreateModelPayload,
  signal?: AbortSignal,
): Promise<ModelPublic> {
  const payload = await adminRequest('/models', { method: 'POST', body: input, signal });
  return normalizeModel(unwrapData<unknown>(payload));
}

/** C-MODELS-WIRE: switch one catalog entry on or off (its grants stay as they are). */
export async function updateModel(
  id: string,
  patch: UpdateModelPayload,
  signal?: AbortSignal,
): Promise<ModelPublic> {
  const payload = await adminRequest(`/models/${encodeURIComponent(id)}`, {
    method: 'PATCH',
    body: patch,
    signal,
  });
  return normalizeModel(unwrapData<unknown>(payload));
}

/** C-MODELS-WIRE: write one cell of the matrix. */
export async function setModelGrant(
  id: string,
  change: ModelGrantChange,
  signal?: AbortSignal,
): Promise<ModelGrantResult> {
  const payload = await adminRequest(`/models/${encodeURIComponent(id)}/grants`, {
    method: 'PUT',
    body: { tier: change.tier, allowed: change.allowed },
    signal,
  });
  return normalizeGrantResult(unwrapData<unknown>(payload));
}

/** C-MODELS-WIRE: pull the model list of every enabled upstream into the catalog. */
export async function syncModels(signal?: AbortSignal): Promise<ModelSyncResult> {
  const payload = await adminRequest('/models/sync', { method: 'POST', signal });
  return normalizeSyncResult(unwrapData<unknown>(payload));
}

/** C-MODELS-WIRE: the matrix read by tier instead of by model. */
export async function getModelGrants(signal?: AbortSignal): Promise<ModelGrants> {
  const payload = await adminRequest('/models/grants', { signal });
  return normalizeModelGrants(unwrapData<unknown>(payload));
}

/* ---- C-USERS-WIRE - administrator account management ---- */

/** Build the `GET /api/admin/users` query string (empty filters are omitted). */
export function buildUsersQuery(input: ListUsersInput = {}): string {
  const params = new URLSearchParams();
  if (typeof input.limit === 'number' && Number.isFinite(input.limit) && input.limit > 0) {
    params.set('limit', String(Math.trunc(input.limit)));
  }
  if (typeof input.cursor === 'string' && input.cursor.length > 0) {
    params.set('cursor', input.cursor);
  }
  const search = typeof input.search === 'string' ? input.search.trim() : '';
  if (search.length > 0) params.set('search', search);
  if (input.role) params.set('role', input.role);
  if (input.status) params.set('status', input.status);
  // C-TIER: additive filter; an empty value means "every plan" and is left out.
  if (input.tier) params.set('tier', input.tier);
  const query = params.toString();
  return query.length > 0 ? `?${query}` : '';
}

/** C-USERS-WIRE: one keyset page of accounts, newest first. */
export async function listUsers(
  input: ListUsersInput = {},
  signal?: AbortSignal,
): Promise<UsersPage> {
  const payload = await adminRequest(`/users${buildUsersQuery(input)}`, { signal });
  return unwrapList<UserPublic>(payload);
}

/** C-USERS-WIRE: create an account (201). */
export async function createUser(
  input: CreateUserPayload,
  signal?: AbortSignal,
): Promise<UserPublic> {
  const payload = await adminRequest('/users', { method: 'POST', body: input, signal });
  return unwrapData<UserPublic>(payload);
}

/** C-USERS-WIRE: one account with its live sessions. */
export async function getUser(id: string, signal?: AbortSignal): Promise<UserDetailPublic> {
  const payload = await adminRequest(`/users/${encodeURIComponent(id)}`, { signal });
  return unwrapData<UserDetailPublic>(payload);
}

/** C-USERS-WIRE: partial update of `displayName` / `role` / `status`. */
export async function updateUser(
  id: string,
  input: UpdateUserPayload,
  signal?: AbortSignal,
): Promise<UserPublic> {
  const payload = await adminRequest(`/users/${encodeURIComponent(id)}`, {
    method: 'PATCH',
    body: input,
    signal,
  });
  return unwrapData<UserPublic>(payload);
}

/** C-USERS-WIRE: delete an account (its sessions cascade). */
export async function deleteUser(id: string, signal?: AbortSignal): Promise<void> {
  await adminRequest(`/users/${encodeURIComponent(id)}`, { method: 'DELETE', signal });
}

/** C-USERS-WIRE: administrator password reset; revokes the target's other sessions. */
export async function resetUserPassword(
  id: string,
  password: string,
  signal?: AbortSignal,
): Promise<void> {
  await adminRequest(`/users/${encodeURIComponent(id)}/password`, {
    method: 'POST',
    body: { password },
    signal,
  });
}

/** C-USERS-WIRE: revoke one device session of one account. */
export async function revokeUserSession(
  userId: string,
  sessionId: string,
  signal?: AbortSignal,
): Promise<void> {
  await adminRequest(
    `/users/${encodeURIComponent(userId)}/sessions/${encodeURIComponent(sessionId)}`,
    { method: 'DELETE', signal },
  );
}

/* ---- C-SETTINGS-WIRE - registration switch ---- */

/** The settings envelope always carries a boolean; anything else is a protocol fault. */
function readRegistration(data: { registration?: { enabled?: unknown } }): RegistrationSetting {
  const enabled = data?.registration?.enabled;
  if (typeof enabled !== 'boolean') {
    throw new ApiError('The server returned an unexpected settings shape.', 0, 'protocol');
  }
  return { enabled };
}

/** Read `{registration:{enabled}}`. */
export async function getSettings(signal?: AbortSignal): Promise<RegistrationSetting> {
  const payload = await adminRequest('/settings', { signal });
  return readRegistration(unwrapData<{ registration?: { enabled?: unknown } }>(payload));
}

/**
 * Write the registration switch.
 *
 * The caller passes the plain setting (`{enabled}`); the wire shape
 * `{registration:{enabled}}` is built here so no page has to remember it.
 */
export async function updateSettings(input: { enabled: boolean }): Promise<RegistrationSetting> {
  const payload = await adminRequest('/settings', {
    method: 'PATCH',
    body: { registration: { enabled: input.enabled === true } },
  });
  return readRegistration(unwrapData<{ registration?: { enabled?: unknown } }>(payload));
}

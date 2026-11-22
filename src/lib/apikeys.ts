import { randomBytes } from 'node:crypto';
import { expireUnconfirmedInstallKey } from '@/lib/skill-install/key-lifecycle';
import { sha256Hex } from '@/lib/crypto';
import { queryAll, queryOne, execute, type SqliteValue } from '@/lib/db';
import { getKeyAllowanceViolation } from '@/lib/billing/key-allowance';
import { getUserById } from '@/lib/users';
import type { ApiKeyPublic, UserRole } from '@/lib/types';

/** API keys are `ar-` followed by 32 lowercase hex characters. */
export const API_KEY_PREFIX = 'ar-';
export const API_KEY_RANDOM_BYTES = 16;
const API_KEY_PATTERN = /^ar-[0-9a-f]{32}$/;
const PREFIX_LENGTH = 10;
const NAME_MAX_LENGTH = 64;

export interface GeneratedApiKey {
  key: string;
  prefix: string;
  hash: string;
}

interface ApiKeyRow {
  id: string;
  name: string;
  key_prefix: string;
  key_hash: string;
  /** C-OWNERSHIP: `null` for a system level key (or for a key older than the column). */
  owner_user_id: string | null;
  created_at: number;
  last_used_at: number | null;
  revoked_at: number | null;
}

/** A key row plus the owner's username, resolved in the same query. */
interface ApiKeyRowWithOwner extends ApiKeyRow {
  owner_username: string | null;
}

/**
 * Every key read goes through this projection.
 *
 * The owner name is resolved with a `LEFT JOIN` so the console can render an owner
 * column without a second query per row: a missing owner keeps the key readable and
 * reports `ownerUsername: null` instead of dropping it from the list.
 */
const SELECT_WITH_OWNER = `
SELECT k.*, u.username AS owner_username
  FROM api_keys k
  LEFT JOIN users u ON u.id = k.owner_user_id`;

/** SHA-256 of the plaintext key: the only representation that touches the database. */
export function hashApiKey(key: string): string {
  return sha256Hex(key);
}

/** Structural check used before hashing an incoming header value. */
export function isValidApiKeyFormat(value: unknown): value is string {
  return typeof value === 'string' && API_KEY_PATTERN.test(value);
}

/**
 * Create a fresh key. The plaintext is never persisted - only its SHA-256 hash
 * and a short, non-secret prefix used by the console for identification.
 */
export function generateApiKey(): GeneratedApiKey {
  const key = `${API_KEY_PREFIX}${randomBytes(API_KEY_RANDOM_BYTES).toString('hex')}`;
  return { key, prefix: key.slice(0, PREFIX_LENGTH), hash: hashApiKey(key) };
}

function toPublic(row: ApiKeyRowWithOwner): ApiKeyPublic {
  // `undefined` covers a row read without the owner column: report "no owner" rather
  // than the string "undefined", which would look like a real account id.
  const ownerUserId =
    row.owner_user_id === null || row.owner_user_id === undefined
      ? null
      : String(row.owner_user_id);
  const ownerUsername =
    row.owner_username === null || row.owner_username === undefined
      ? null
      : String(row.owner_username);
  return {
    id: row.id,
    name: row.name,
    keyPrefix: row.key_prefix,
    ownerUserId,
    // A deleted owner leaves its id behind but no name: never invent one.
    ownerUsername,
    createdAt: new Date(Number(row.created_at)).toISOString(),
    lastUsedAt:
      row.last_used_at === null ? null : new Date(Number(row.last_used_at)).toISOString(),
    revokedAt: row.revoked_at === null ? null : new Date(Number(row.revoked_at)).toISOString(),
  };
}

export class ApiKeyValidationError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'ApiKeyValidationError';
  }
}

/** Trim and validate a human readable key name. */
export function normalizeKeyName(value: unknown): string {
  if (typeof value !== 'string') {
    throw new ApiKeyValidationError('name is required and must be a string');
  }
  // Strip control characters: names are rendered in the console and stored verbatim.
  const name = value.replace(/[\u0000-\u001f\u007f]/g, '').trim();
  if (name.length === 0) throw new ApiKeyValidationError('name must not be empty');
  if (name.length > NAME_MAX_LENGTH) {
    throw new ApiKeyValidationError(`name must be at most ${NAME_MAX_LENGTH} characters`);
  }
  return name;
}

export interface CreateApiKeyResult {
  public: ApiKeyPublic;
  key: string;
}

function insertApiKey(
  id: string,
  name: unknown,
  ownerUserId: string | null,
  now: number,
): CreateApiKeyResult {
  const normalized = normalizeKeyName(name);
  const generated = generateApiKey();
  execute(
    `INSERT INTO api_keys
      (id, name, key_prefix, key_hash, owner_user_id, created_at, last_used_at, revoked_at)
     VALUES (?, ?, ?, ?, ?, ?, NULL, NULL)`,
    [id, normalized, generated.prefix, generated.hash, ownerUserId, now],
  );
  const row = readKeyById(id);
  if (!row) throw new Error('failed to persist the api key');
  return { public: toPublic(row), key: generated.key };
}

function readKeyById(id: string): ApiKeyRowWithOwner | null {
  return queryOne<ApiKeyRowWithOwner>(`${SELECT_WITH_OWNER} WHERE k.id = ?`, [id]) ?? null;
}

/**
 * Create a system level key (`owner_user_id IS NULL`).
 *
 * Kept for backwards compatibility with the pre-C-OWNERSHIP admin callers: a key
 * created here belongs to nobody, so it is never limited by a tier.
 *
 * @throws ApiKeyValidationError when the name is missing, empty or too long.
 */
export function createApiKey(
  name: unknown,
  id: string,
  now: number = Date.now(),
): CreateApiKeyResult {
  return insertApiKey(id, name, null, now);
}

/** Every key, system level ones included. Admin-scope listing (C-OWNERSHIP compat). */
export function listApiKeys(): ApiKeyPublic[] {
  const rows = queryAll<ApiKeyRowWithOwner>(
    `${SELECT_WITH_OWNER} ORDER BY k.created_at DESC, k.id DESC`,
  );
  return rows.map(toPublic);
}

export function getApiKey(id: string): ApiKeyPublic | null {
  const row = readKeyById(id);
  return row ? toPublic(row) : null;
}

/**
 * Soft revoke (C5). Returns false when the key does not exist; revoking twice is
 * idempotent and keeps the original `revoked_at` timestamp.
 *
 * Unscoped: only the admin surface may use it. Everything user-facing must go
 * through {@link revokeApiKeyForActor}.
 */
export function revokeApiKey(id: string, now: number = Date.now()): boolean {
  const existing = queryOne<ApiKeyRow>('SELECT * FROM api_keys WHERE id = ?', [id]);
  if (!existing) return false;
  if (existing.revoked_at !== null) return true;
  execute('UPDATE api_keys SET revoked_at = ? WHERE id = ? AND revoked_at IS NULL', [now, id]);
  return true;
}

export interface AuthenticatedApiKey {
  id: string;
  name: string;
}

/**
 * The full record behind a presented plaintext key, including its owner.
 *
 * This is the shape a relay should resolve tier access from: {@link
 * findActiveApiKey} stays two-field for backwards compatibility, while this one
 * carries the `ownerUserId` that C-ACCESS needs (`undefined` there would read as a
 * system level key and silently bypass the tier check).
 */
export interface ApiKeyAuthRecord extends AuthenticatedApiKey {
  /** `null` = system level key: never tier limited. */
  ownerUserId: string | null;
}

/**
 * Resolve a plaintext key to its row. Revoked keys resolve to null.
 * Uses a hash lookup, so the comparison happens inside SQLite on the digest.
 */
export function findActiveApiKey(plaintext: string): AuthenticatedApiKey | null {
  const record = findActiveApiKeyRecord(plaintext);
  if (!record) return null;
  return { id: record.id, name: record.name };
}

/**
 * Same lookup as {@link findActiveApiKey}, but keeps the owner id so the caller can
 * apply C-ACCESS. Revoked and unknown keys both resolve to `null`.
 */
export function findActiveApiKeyRecord(
  plaintext: string, now: number = Date.now(),
): ApiKeyAuthRecord | null {
  if (!isValidApiKeyFormat(plaintext)) return null;
  const row = queryOne<ApiKeyRow>('SELECT * FROM api_keys WHERE key_hash = ?', [
    hashApiKey(plaintext),
  ] as SqliteValue[]);
  return activeRecordOf(row, now);
}

/**
 * Resolve a key by its id (a capability pass names the key, not its secret). The rules are the
 * ones of {@link findActiveApiKeyRecord} because both end in {@link activeRecordOf}: revoked
 * keys and install keys that were never confirmed in time resolve to `null`.
 */
export function findActiveApiKeyRecordById(
  id: string, now: number = Date.now(),
): ApiKeyAuthRecord | null {
  const row = queryOne<ApiKeyRow>('SELECT * FROM api_keys WHERE id = ?', [id] as SqliteValue[]);
  return activeRecordOf(row, now);
}

function activeRecordOf(row: ApiKeyRow | null | undefined, now: number): ApiKeyAuthRecord | null {
  if (!row || row.revoked_at !== null) return null;
  if (expireUnconfirmedInstallKey(row.id, now)) return null;
  return {
    id: row.id,
    name: row.name,
    // `undefined` = the column was not selected: system level, never "undefined".
    ownerUserId:
      row.owner_user_id === null || row.owner_user_id === undefined
        ? null
        : String(row.owner_user_id),
  };
}

/** Record usage so the console can show `lastUsedAt`. Best effort, never throws. */
export function touchApiKey(id: string, now: number = Date.now()): void {
  try {
    execute('UPDATE api_keys SET last_used_at = ? WHERE id = ?', [now, id]);
  } catch {
    // usage accounting must never break a relay
  }
}

/* ------------------------------------------------------------------ *
 * C-OWNERSHIP: the actor-scoped surface.
 *
 * These are the only key operations a member-facing route may call. Visibility is
 * decided here, not in the handler, so a forgotten `if` in a route can never widen
 * the list: an admin sees every key, everybody else sees exactly their own.
 * ------------------------------------------------------------------ */

/** The authenticated account performing a key operation (C-OWNERSHIP). */
export interface KeyActor {
  userId: string;
  role: UserRole;
}

function isAdminActor(actor: KeyActor): boolean {
  return actor.role === 'admin';
}

/**
 * Keys the actor may see, newest first.
 *
 * @throws ApiKeyValidationError when the actor is not a usable identity - a missing
 *   `userId` would otherwise match every system level key (`owner_user_id IS NULL`).
 */
export function listApiKeysForActor(actor: KeyActor): ApiKeyPublic[] {
  assertUsableActor(actor);
  if (isAdminActor(actor)) return listApiKeys();
  const rows = queryAll<ApiKeyRowWithOwner>(
    `${SELECT_WITH_OWNER} WHERE k.owner_user_id = ? ORDER BY k.created_at DESC, k.id DESC`,
    [actor.userId],
  );
  return rows.map(toPublic);
}

/** Refuse a member's new key when the plan's key ceiling is reached. */
function assertKeyAllowance(userId: string, now: number): void {
  const violation = getKeyAllowanceViolation(userId, now);
  if (violation) throw new ApiKeyValidationError(violation);
}

function assertUsableActor(actor: KeyActor | null | undefined): asserts actor is KeyActor {
  if (!actor || typeof actor.userId !== 'string' || actor.userId.length === 0) {
    throw new ApiKeyValidationError('actor.userId is required');
  }
}

export interface CreateApiKeyForActorOptions {
  /**
   * Admin only: owner of the new key. `null` (and omitting the option) creates a
   * system level key, which is never tier limited. A member always owns its keys,
   * so the option is ignored for them rather than trusted.
   */
  ownerUserId?: string | null;
}

/**
 * Validate the owner an admin asked for.
 *
 * A non-null owner must be an account that exists: `api_keys.owner_user_id` has no
 * foreign key (the column was added by an `ALTER TABLE` on databases that may already
 * hold dangling rows), so nothing else would stop an admin from writing a key that
 * belongs to a typo. Such a row is not a privilege gain - access resolution fails it
 * closed to `basic` - but it produces a permanent orphan the console can only render
 * as "unknown owner", so it is refused at the boundary (mapped to HTTP 400).
 *
 * @throws ApiKeyValidationError when the value is not a non-empty string / null, or
 *   when no account holds it.
 */
function requireExistingOwner(value: string | null | undefined): string | null {
  const ownerUserId = normalizeOwnerOption(value);
  if (ownerUserId === null) return null;
  if (!getUserById(ownerUserId)) {
    throw new ApiKeyValidationError(`ownerUserId ${ownerUserId} does not exist`);
  }
  return ownerUserId;
}

/**
 * Create a key on behalf of the actor (C-OWNERSHIP).
 *
 * A member key is always owned by the caller: passing another id can never mint a
 * key for somebody else. An admin may create a system level key with
 * `{ ownerUserId: null }`, or a key for an existing account.
 *
 * @throws ApiKeyValidationError on an unusable actor, an invalid name, or an
 *   `ownerUserId` that no account holds.
 */
export function createApiKeyForActor(
  name: unknown,
  actor: KeyActor,
  id: string,
  options: CreateApiKeyForActorOptions = {},
  now: number = Date.now(),
): CreateApiKeyResult {
  assertUsableActor(actor);
  if (!isAdminActor(actor)) assertKeyAllowance(actor.userId, now);
  // A member never reaches the option: its key is owned by itself, and a foreign id
  // in the body is ignored rather than validated (it must not leak whether it exists).
  const ownerUserId = isAdminActor(actor)
    ? requireExistingOwner(options.ownerUserId)
    : actor.userId;
  return insertApiKey(id, name, ownerUserId, now);
}

function normalizeOwnerOption(value: string | null | undefined): string | null {
  if (value === undefined || value === null) return null;
  if (typeof value !== 'string' || value.trim().length === 0) {
    throw new ApiKeyValidationError('ownerUserId must be a non-empty string or null');
  }
  return value.trim();
}

/**
 * Soft revoke a key the actor is allowed to touch (C-OWNERSHIP).
 *
 * @returns `false` when the key does not exist **or belongs to somebody else** - the
 *   caller cannot distinguish the two, so the route can answer 404 without turning
 *   the endpoint into an existence oracle.
 */
export function revokeApiKeyForActor(
  id: unknown,
  actor: KeyActor,
  now: number = Date.now(),
): boolean {
  assertUsableActor(actor);
  if (typeof id !== 'string' || id.length === 0) return false;
  const row = queryOne<ApiKeyRow>('SELECT * FROM api_keys WHERE id = ?', [id]);
  if (!row) return false;
  if (!isAdminActor(actor) && row.owner_user_id !== actor.userId) return false;
  if (row.revoked_at !== null) return true;
  execute('UPDATE api_keys SET revoked_at = ? WHERE id = ? AND revoked_at IS NULL', [now, id]);
  return true;
}

/**
 * Fetch one key for the actor (C-OWNERSHIP).
 *
 * @returns `null` for an unknown id **and for a key owned by somebody else**: a
 *   member must not learn that a foreign key exists.
 */
export function getApiKeyForActor(id: unknown, actor: KeyActor): ApiKeyPublic | null {
  assertUsableActor(actor);
  if (typeof id !== 'string' || id.length === 0) return null;
  const row = readKeyById(id);
  if (!row) return null;
  if (!isAdminActor(actor) && row.owner_user_id !== actor.userId) return null;
  return toPublic(row);
}

/**
 * Every key id one account owns, **revoked keys included** (C-ME-API).
 *
 * This is the scope a self-service endpoint hands to `listRequestLogs` /
 * `computeStats`: `request_logs.api_key_id` keeps pointing at a key after it is
 * revoked, so history that was produced with a now-dead key still belongs to its
 * owner. Filtering on `revoked_at IS NULL` here would silently delete that history
 * from the member's own usage report.
 *
 * Unknown and blank owner ids are refused instead of answered with `[]`: an empty
 * scope and a mistyped owner are indistinguishable downstream, and the caller (a
 * route, always holding a resolved actor id) would never notice it had lost the
 * scope. An account that simply owns no key legitimately gets the empty list.
 *
 * @throws ApiKeyValidationError when `userId` is not a non-empty string.
 */
export function listApiKeyIdsForOwner(userId: unknown): string[] {
  assertUsableOwnerId(userId);
  const rows = queryAll<{ id: string }>(
    'SELECT id FROM api_keys WHERE owner_user_id = ? ORDER BY created_at DESC, id DESC',
    [userId.trim()],
  );
  return rows.map((row) => String(row.id));
}

function assertUsableOwnerId(userId: unknown): asserts userId is string {
  if (typeof userId !== 'string' || userId.trim().length === 0) {
    throw new ApiKeyValidationError('owner userId is required');
  }
}

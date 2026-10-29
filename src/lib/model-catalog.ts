import { newId } from '@/lib/crypto';
import { execute, nullable, queryAll, queryOne } from '@/lib/db';
import { getUserById } from '@/lib/users';
import {
  DEFAULT_USER_TIER,
  USER_TIERS,
  isUserTier,
  type ModelPublic,
  type UserPublic,
  type UserTier,
} from '@/lib/types';

/**
 * Model catalog and the three-tier grant matrix (C-CATALOG, C-ACCESS).
 *
 * Two rules shape this module:
 *
 *  1. **Default open.** A model that the catalog does not know, or a tier that has no
 *     grant row for a known model, is *allowed*. A new catalog entry therefore works
 *     for everybody until an administrator explicitly switches a tier off, and a
 *     partially written grant table can never lock users out of a model.
 *  2. **Never reset on re-add.** `upsertModel` is what the upstream sync calls; it
 *     updates the descriptive columns of an existing entry but never touches the
 *     grants, so running a sync cannot silently re-open a model that was closed for
 *     a tier.
 *
 * Everything that parses untrusted input raises {@link ModelValidationError}, which
 * the route layer maps to a 400.
 */

/** Bad catalog input from a caller: mapped to HTTP 400. */
export class ModelValidationError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'ModelValidationError';
  }
}

/** Longest accepted upstream model identifier. */
export const MODEL_ID_MAX_LENGTH = 200;
/** Longest accepted provider label. */
export const PROVIDER_MAX_LENGTH = 80;
/** Longest accepted free-form note. */
export const MODEL_NOTE_MAX_LENGTH = 500;

/** C-CATALOG: one catalog entry plus its per-tier switches (declared in `types.ts`). */
export type { ModelPublic };

/** C-CATALOG: one persisted grant row. */
export interface TierGrantPublic {
  modelId: string;
  tier: UserTier;
  allowed: boolean;
}

interface ModelRow {
  id: string;
  model_id: string;
  provider: string | null;
  note: string | null;
  enabled: number;
  created_at: number;
}

interface GrantRow {
  model_id: string;
  tier: string;
  allowed: number;
}

/** Remove control characters (they would corrupt logs and console tables). */
function stripControlCharacters(value: string): string {
  // eslint-disable-next-line no-control-regex
  return value.replace(/[\u0000-\u001f\u007f]/g, '');
}

/**
 * Normalize an upstream model identifier.
 *
 * @throws ModelValidationError when the value is not a string, has no content once
 *   trimmed/cleaned, or is longer than {@link MODEL_ID_MAX_LENGTH}.
 */
export function normalizeModelId(raw: unknown): string {
  if (typeof raw !== 'string') {
    throw new ModelValidationError('modelId must be a string');
  }
  const modelId = stripControlCharacters(raw).trim();
  if (modelId.length === 0) {
    throw new ModelValidationError('modelId must not be empty');
  }
  if (modelId.length > MODEL_ID_MAX_LENGTH) {
    throw new ModelValidationError(
      `modelId must be at most ${MODEL_ID_MAX_LENGTH} characters`,
    );
  }
  return modelId;
}

function normalizeOptionalText(
  raw: unknown,
  field: 'provider' | 'note',
  maxLength: number,
): string | null {
  if (raw === undefined || raw === null) return null;
  if (typeof raw !== 'string') {
    throw new ModelValidationError(`${field} must be a string or null`);
  }
  const cleaned = stripControlCharacters(raw).trim();
  if (cleaned.length === 0) return null;
  if (cleaned.length > maxLength) {
    throw new ModelValidationError(`${field} must be at most ${maxLength} characters`);
  }
  return cleaned;
}

function requireTier(value: unknown, field = 'tier'): UserTier {
  if (!isUserTier(value)) {
    throw new ModelValidationError(`${field} must be one of ${USER_TIERS.join(', ')}`);
  }
  return value;
}

function requireBoolean(value: unknown, field: string): boolean {
  if (typeof value !== 'boolean') {
    throw new ModelValidationError(`${field} must be a boolean`);
  }
  return value;
}

/** All tiers default to allowed: the documented "new models are open" semantics. */
function defaultGrants(): Record<UserTier, boolean> {
  return { basic: true, standard: true, premium: true };
}

function grantsFor(modelId: string, byModel: Map<string, Partial<Record<UserTier, boolean>>>) {
  const stored = byModel.get(modelId);
  const grants = defaultGrants();
  if (!stored) return grants;
  for (const tier of USER_TIERS) {
    const value = stored[tier];
    if (value !== undefined) grants[tier] = value;
  }
  return grants;
}

function toModelPublic(
  row: ModelRow,
  byModel: Map<string, Partial<Record<UserTier, boolean>>>,
): ModelPublic {
  const modelId = String(row.model_id);
  return {
    id: String(row.id),
    modelId,
    provider: row.provider === null ? null : String(row.provider),
    note: row.note === null ? null : String(row.note),
    enabled: Number(row.enabled) === 1,
    createdAt: new Date(Number(row.created_at)).toISOString(),
    grants: grantsFor(modelId, byModel),
  };
}

/** Load every grant row once, grouped per model id (the catalog is small). */
function loadGrantIndex(): Map<string, Partial<Record<UserTier, boolean>>> {
  const rows = queryAll<GrantRow>('SELECT model_id, tier, allowed FROM model_tier_grants');
  const index = new Map<string, Partial<Record<UserTier, boolean>>>();
  for (const row of rows) {
    const modelId = String(row.model_id);
    const tier = String(row.tier);
    if (!isUserTier(tier)) continue;
    const entry = index.get(modelId) ?? {};
    entry[tier] = Number(row.allowed) === 1;
    index.set(modelId, entry);
  }
  return index;
}

function findModelRowByModelId(modelId: string): ModelRow | null {
  return (
    queryOne<ModelRow>('SELECT * FROM models WHERE model_id = ?', [modelId]) ?? null
  );
}

function findModelRowById(id: string): ModelRow | null {
  return queryOne<ModelRow>('SELECT * FROM models WHERE id = ?', [id]) ?? null;
}

/** C-CATALOG: every catalog entry, newest first, each with its full grant matrix. */
export function listModels(): ModelPublic[] {
  const rows = queryAll<ModelRow>('SELECT * FROM models ORDER BY created_at DESC, id DESC');
  const byModel = loadGrantIndex();
  return rows.map((row) => toModelPublic(row, byModel));
}

/** C-CATALOG: one entry by its row id, or `null` when it does not exist. */
export function getModel(id: unknown): ModelPublic | null {
  if (typeof id !== 'string' || id.length === 0) return null;
  const row = findModelRowById(id);
  if (!row) return null;
  return toModelPublic(row, loadGrantIndex());
}

/** C-CATALOG: one entry by the upstream model identifier, or `null`. */
export function findModelByModelId(modelId: unknown): ModelPublic | null {
  if (typeof modelId !== 'string') return null;
  const trimmed = stripControlCharacters(modelId).trim();
  if (trimmed.length === 0) return null;
  const row = findModelRowByModelId(trimmed);
  if (!row) return null;
  return toModelPublic(row, loadGrantIndex());
}

export interface UpsertModelInput {
  modelId: unknown;
  provider?: unknown;
  note?: unknown;
}

function seedDefaultGrants(modelId: string): void {
  for (const tier of USER_TIERS) {
    // OR IGNORE: a concurrent first insert may have seeded them already, and an
    // existing grant must never be flipped back on.
    execute(
      'INSERT OR IGNORE INTO model_tier_grants (model_id, tier, allowed) VALUES (?, ?, 1)',
      [modelId, tier],
    );
  }
}

function updateModelDescriptions(
  row: ModelRow,
  input: UpsertModelInput,
): void {
  const modelId = String(row.model_id);
  const nextProvider =
    input.provider === undefined
      ? row.provider
      : normalizeOptionalText(input.provider, 'provider', PROVIDER_MAX_LENGTH);
  const nextNote =
    input.note === undefined
      ? row.note
      : normalizeOptionalText(input.note, 'note', MODEL_NOTE_MAX_LENGTH);
  if (nextProvider === row.provider && nextNote === row.note) return;
  execute('UPDATE models SET provider = ?, note = ? WHERE id = ?', [
    nullable(nextProvider),
    nullable(nextNote),
    row.id,
  ]);
}

/**
 * C-CATALOG: create or refresh one catalog entry.
 *
 * Idempotent by `modelId`:
 *  - first insert seeds **all three tiers with `allowed = 1`**;
 *  - adding the same model again returns the existing row, updates only the
 *    descriptive columns (`provider`, `note`) that the caller actually supplied and
 *    **never touches the grants or the `enabled` flag**.
 *
 * @throws ModelValidationError on a malformed model id, provider or note.
 */
export function upsertModel(input: UpsertModelInput, now: number = Date.now()): ModelPublic {
  const modelId = normalizeModelId(input.modelId);
  const existing = findModelRowByModelId(modelId);
  if (existing) {
    updateModelDescriptions(existing, input);
    const refreshed = findModelRowByModelId(modelId) ?? existing;
    return toModelPublic(refreshed, loadGrantIndex());
  }

  const provider = normalizeOptionalText(input.provider, 'provider', PROVIDER_MAX_LENGTH);
  const note = normalizeOptionalText(input.note, 'note', MODEL_NOTE_MAX_LENGTH);
  const id = newId();
  try {
    execute(
      'INSERT INTO models (id, model_id, provider, note, enabled, created_at) ' +
        'VALUES (?, ?, ?, ?, 1, ?)',
      [id, modelId, nullable(provider), nullable(note), Math.trunc(now)],
    );
  } catch (error) {
    // A concurrent insert won the race on the UNIQUE(model_id) index: treat it as the
    // "already exists" branch instead of surfacing a 500 to the sync endpoint.
    const winner = findModelRowByModelId(modelId);
    if (!winner) throw error;
    return toModelPublic(winner, loadGrantIndex());
  }
  seedDefaultGrants(modelId);

  const created = findModelRowByModelId(modelId);
  if (!created) throw new Error('failed to persist the model catalog entry');
  return toModelPublic(created, loadGrantIndex());
}

/**
 * C-CATALOG: enable or disable a catalog entry.
 *
 * @throws ModelValidationError for an unknown id or a non-boolean flag.
 */
export function setModelEnabled(id: unknown, enabled: boolean): ModelPublic {
  if (typeof id !== 'string' || id.length === 0) {
    throw new ModelValidationError('unknown model');
  }
  const flag = requireBoolean(enabled, 'enabled');
  const row = findModelRowById(id);
  if (!row) throw new ModelValidationError('unknown model');
  execute('UPDATE models SET enabled = ? WHERE id = ?', [flag ? 1 : 0, row.id]);
  const updated = findModelRowById(id) ?? row;
  return toModelPublic(updated, loadGrantIndex());
}

/**
 * C-CATALOG: switch one tier on or off for one model.
 *
 * @throws ModelValidationError when the model is not in the catalog or the tier is
 *   not one of {@link USER_TIERS}.
 */
export function setTierGrant(modelId: unknown, tier: unknown, allowed: boolean): void {
  const normalizedModelId = normalizeModelId(modelId);
  const normalizedTier = requireTier(tier);
  const flag = requireBoolean(allowed, 'allowed');
  if (!findModelRowByModelId(normalizedModelId)) {
    throw new ModelValidationError(`unknown model: ${normalizedModelId}`);
  }
  execute(
    `INSERT INTO model_tier_grants (model_id, tier, allowed) VALUES (?, ?, ?)
     ON CONFLICT (model_id, tier) DO UPDATE SET allowed = excluded.allowed`,
    [normalizedModelId, normalizedTier, flag ? 1 : 0],
  );
}

/**
 * C-CATALOG: the stored grant rows of one tier.
 *
 * Only rows that exist are returned: `allowed` is explicit here, so a model missing
 * from this list is *allowed* for the tier (see {@link isModelAllowedForTier}).
 *
 * @throws ModelValidationError for an unknown tier.
 */
export function listTierGrants(tier: unknown): TierGrantPublic[] {
  const normalizedTier = requireTier(tier);
  const rows = queryAll<GrantRow>(
    'SELECT model_id, tier, allowed FROM model_tier_grants WHERE tier = ? ORDER BY model_id ASC',
    [normalizedTier],
  );
  return rows.map((row) => ({
    modelId: String(row.model_id),
    tier: normalizedTier,
    allowed: Number(row.allowed) === 1,
  }));
}

/**
 * C-CATALOG: enabled catalog entries the tier may use.
 *
 * This is an allow-list over the catalog, not the upstream model list: a model that
 * is not in the catalog at all is allowed by {@link isModelAllowedForTier} but cannot
 * appear here (there is no entry to return).
 *
 * @throws ModelValidationError for an unknown tier.
 */
export function modelsForTier(tier: unknown): ModelPublic[] {
  const normalizedTier = requireTier(tier);
  return listModels().filter((model) => model.enabled && model.grants[normalizedTier]);
}

/**
 * C-CATALOG: may this tier use this model?
 *
 * Default open, on purpose: a model the catalog does not know, and a known model with
 * no grant row for the tier, are both allowed. Only an explicit `allowed = 0` denies.
 *
 * @throws ModelValidationError when `tier` is not one of {@link USER_TIERS}.
 */
export function isModelAllowedForTier(tier: UserTier, modelId: unknown): boolean {
  const normalizedTier = requireTier(tier);
  if (typeof modelId !== 'string') return true;
  const normalizedModelId = stripControlCharacters(modelId).trim();
  if (normalizedModelId.length === 0) return true;
  const row = queryOne<{ allowed: number }>(
    'SELECT allowed FROM model_tier_grants WHERE model_id = ? AND tier = ?',
    [normalizedModelId, normalizedTier],
  );
  if (!row) return true;
  return Number(row.allowed) === 1;
}

/* ------------------------------------------------------------------ *
 * C-ACCESS: resolved credential -> tier access, and the decision helper.
 * ------------------------------------------------------------------ */

/** C-ACCESS: what a credential may do. `restricted: false` means "not tier limited". */
export interface KeyAccess {
  tier: UserTier | null;
  restricted: boolean;
  userId: string | null;
}

const SYSTEM_ACCESS: KeyAccess = { tier: null, restricted: false, userId: null };

/** The most restricted scope: used whenever the credential cannot be trusted. */
function failClosed(userId: string | null): KeyAccess {
  return { tier: DEFAULT_USER_TIER, restricted: true, userId };
}

/**
 * An owner id the caller means as "this key belongs to nobody".
 *
 * Only `undefined` (the field was never filled in - e.g. the legacy `{id, name}`
 * credential shape) and `null` (the documented system-level value) count. Anything
 * else is a value that claims an owner, so it gets resolved - or refused.
 */
function isAbsentOwner(value: unknown): boolean {
  return value === undefined || value === null;
}

/**
 * C-ACCESS: resolve the tier scope of an API key.
 *
 *  - no owner (`undefined`/`null`) -> system level: `{tier: null, restricted: false}`;
 *  - owner is an admin            -> not tier limited (admins run the catalog);
 *  - owner exists as a member     -> `{tier: <user tier>, restricted: true}`;
 *  - owner was deleted / unknown  -> `{tier: 'basic', restricted: true}` (fail closed:
 *    a dangling owner must never inherit system-level freedom).
 *
 * Fail closed everywhere: a credential that is not an object, and an `ownerUserId`
 * that is *present but not usable* (a number, an empty/blank string, an object), both
 * resolve to `{tier: 'basic', restricted: true}`. Treating those as "no owner" would
 * hand an unlimited key to any caller that builds the object from JSON or a query
 * string, which is exactly the mistake this function exists to prevent. When no
 * account id can be recovered from the value, the reported `userId` is `null`.
 *
 * A disabled account never reaches this check: its keys are rejected at authentication.
 */
export function resolveKeyAccess(apiKey: { id: string; ownerUserId?: string | null }): KeyAccess {
  if (!apiKey || typeof apiKey !== 'object') return failClosed(null);

  const claimedOwner: unknown = (apiKey as { ownerUserId?: unknown }).ownerUserId;
  if (isAbsentOwner(claimedOwner)) return { ...SYSTEM_ACCESS };
  if (typeof claimedOwner !== 'string') return failClosed(null);

  // Rows store trimmed ids (`normalizeOwnerOption`); trim here for callers that pass a
  // query-string value, and refuse a blank one instead of looking up the empty id.
  const ownerUserId = claimedOwner.trim();
  if (ownerUserId.length === 0) return failClosed(null);

  const owner: UserPublic | null = getUserById(ownerUserId);
  if (!owner) return failClosed(ownerUserId);
  if (owner.role === 'admin') return { tier: null, restricted: false, userId: ownerUserId };
  return { tier: owner.tier, restricted: true, userId: ownerUserId };
}

/**
 * C-ACCESS: the verdict of {@link assertModelAllowedFor}.
 */
export type ModelAccessVerdict = { ok: true } | { ok: false; reason: string };

/**
 * True only for the documented "not tier limited" scope.
 *
 * Deliberately an allow-list of one value: `restricted: false`. A consumer that builds
 * a scope object and forgets the flag (`{tier, userId}` with the model name) must be
 * judged as restricted, not waved through - a missing field is a caller bug, and the
 * safe reading of a caller bug is denial.
 */
function isUnrestrictedAccess(access: unknown): boolean {
  if (!access || typeof access !== 'object') return false;
  return (access as { restricted?: unknown }).restricted === false;
}

/** The tier a restricted scope is judged against; unusable values fall back to basic. */
function restrictedTierOf(access: unknown): UserTier {
  if (!access || typeof access !== 'object') return DEFAULT_USER_TIER;
  const tier = (access as { tier?: unknown }).tier;
  return isUserTier(tier) ? tier : DEFAULT_USER_TIER;
}

/** The model name to judge, or `null` when the request carries none worth judging. */
function usableModelName(model: unknown): string | null {
  if (typeof model !== 'string') return null;
  const modelId = stripControlCharacters(model).trim();
  return modelId.length === 0 ? null : modelId;
}

/**
 * C-ACCESS: may this access use this model?
 *
 * Unrestricted scopes (system keys, admin keys) and requests without a usable model
 * name are always allowed - there is nothing to filter and denying them would break
 * plain relays. Everything else is judged by the catalog grant matrix, which defaults
 * to allowed.
 *
 * Fails closed on a malformed scope: only an explicit `restricted: false` is treated as
 * unrestricted, so a scope object that lost the flag is denied instead of bypassing the
 * matrix silently.
 */
export function assertModelAllowedFor(access: KeyAccess, model: unknown): ModelAccessVerdict {
  const modelId = usableModelName(model);
  if (modelId === null) return { ok: true };
  if (isUnrestrictedAccess(access)) return { ok: true };

  const tier = restrictedTierOf(access);
  if (isModelAllowedForTier(tier, modelId)) return { ok: true };
  return { ok: false, reason: `model ${modelId} is not available on the ${tier} tier` };
}

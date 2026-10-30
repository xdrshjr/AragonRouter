import { newId, seal } from '@/lib/crypto';
import { execute, queryAll, queryOne, withTransaction } from '@/lib/db';
import type { CredentialEventKind, CredentialPublic } from '@/lib/types';
import { appendCredentialEvent } from './events';
import { resetCredentialHealth } from './health';
import {
  countCredentials,
  listCredentialIds,
  parseStatus,
  requireCredentialRow,
  requireProvider,
  toCredentialPublic,
  type CredentialRow,
} from './repository';
import {
  BULK_IDS_MAX,
  CredentialScopeChangedError,
  CredentialValidationError,
  DEFAULT_IMPORT_LABEL_PREFIX,
  PROVIDER_CREDENTIALS_MAX,
  fingerprintKey,
  maskKey,
  normalizeCredentialKey,
  normalizeCredentialLabel,
  normalizeCredentialNote,
  normalizeExpiresAt,
  normalizeRpmLimit,
} from './validation';

/** Knobs for callers that predate the pool's stricter key rules. */
export interface KeyRuleOptions {
  /** Shortest accepted key; the pool API uses {@link CREDENTIAL_KEY_MIN}. */
  minKeyLength?: number;
}

/** Who is acting; recorded on the timeline. Routes pass `admin:<userId>`. */
export interface ActionContext {
  actor: string;
  /** Clock override for the event timestamp (tests). */
  now?: number;
}

export const UNKNOWN_ACTOR = 'system:unknown';
const DEFAULT_CONTEXT: ActionContext = { actor: UNKNOWN_ACTOR };

/** What a caller may set when adding one credential. */
export interface NewCredentialInput {
  apiKey: unknown;
  label?: unknown;
  enabled?: unknown;
  note?: unknown;
  expiresAt?: unknown;
  rpmLimit?: unknown;
}

export function parseEnabled(value: unknown, fallback: boolean): boolean {
  if (value === undefined || value === null) return fallback;
  if (typeof value === 'boolean') return value;
  throw new CredentialValidationError('enabled must be a boolean');
}

export function parseFlag(value: unknown, field: string): boolean {
  if (value === undefined || value === false || value === null) return false;
  if (value === true) return true;
  throw new CredentialValidationError(`${field} must be a boolean`);
}

export function nextPosition(providerId: string): number {
  const row = queryOne<{ next: number }>(
    `SELECT COALESCE(MAX(position), -1) + 1 AS next
       FROM provider_credentials WHERE provider_id = ?`,
    [providerId],
  );
  return row ? Number(row.next) : 0;
}

function fingerprintTaken(providerId: string, fingerprint: string, exceptId?: string): boolean {
  const row = queryOne<{ id: string }>(
    'SELECT id FROM provider_credentials WHERE provider_id = ? AND key_fingerprint = ?',
    [providerId, fingerprint],
  );
  return row !== undefined && row.id !== exceptId;
}

export function assertRoomFor(providerId: string, additional: number): void {
  if (countCredentials(providerId) + additional > PROVIDER_CREDENTIALS_MAX) {
    throw new CredentialValidationError(
      `this would exceed the limit of ${PROVIDER_CREDENTIALS_MAX} keys per provider`,
    );
  }
}

export interface InsertParams {
  providerId: string;
  apiKey: string;
  label: string;
  enabled: boolean;
  position: number;
  fingerprint: string;
  now: number;
  note?: string | null;
  expiresAt?: number | null;
  rpmLimit?: number | null;
}

export function insertCredentialRow(params: InsertParams): string {
  const id = newId();
  execute(
    `INSERT INTO provider_credentials
       (id, provider_id, label, key_enc, key_hint, key_fingerprint, enabled, position,
        created_at, updated_at, note, expires_at, rpm_limit)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    [
      id,
      params.providerId,
      params.label,
      seal(params.apiKey),
      maskKey(params.apiKey),
      params.fingerprint,
      params.enabled ? 1 : 0,
      params.position,
      params.now,
      params.now,
      params.note ?? null,
      params.expiresAt ?? null,
      params.rpmLimit ?? null,
    ],
  );
  return id;
}

function recordEvent(
  row: Pick<CredentialRow, 'provider_id' | 'id' | 'label'>,
  kind: CredentialEventKind,
  context: ActionContext,
  now: number,
  detail?: string,
): void {
  appendCredentialEvent({
    providerId: row.provider_id,
    credentialId: row.id,
    label: row.label,
    kind,
    detail,
    actor: context.actor,
    now,
  });
}

/**
 * Add one credential to a provider's pool.
 *
 * @throws CredentialNotFoundError when the provider does not exist.
 * @throws CredentialValidationError for a bad key/label/metadata, a duplicate key or a
 *   full pool.
 */
export function createCredential(
  providerId: string,
  input: NewCredentialInput,
  now: number = Date.now(),
  rules: KeyRuleOptions = {},
  context: ActionContext = DEFAULT_CONTEXT,
): CredentialPublic {
  const apiKey = normalizeCredentialKey(input.apiKey, rules.minKeyLength);
  const label = normalizeCredentialLabel(input.label);
  const enabled = parseEnabled(input.enabled, true);
  const note = normalizeCredentialNote(input.note);
  const expiresAt = normalizeExpiresAt(input.expiresAt, now);
  const rpmLimit = normalizeRpmLimit(input.rpmLimit);
  return withTransaction(() => {
    requireProvider(providerId);
    assertRoomFor(providerId, 1);
    const fingerprint = fingerprintKey(apiKey);
    if (fingerprintTaken(providerId, fingerprint)) {
      throw new CredentialValidationError('this key is already in the pool');
    }
    const position = nextPosition(providerId);
    const id = insertCredentialRow({
      providerId,
      apiKey,
      label: label ?? `${DEFAULT_IMPORT_LABEL_PREFIX} ${position + 1}`,
      enabled,
      position,
      fingerprint,
      now,
      note,
      expiresAt,
      rpmLimit,
    });
    const row = requireCredentialRow(providerId, id);
    recordEvent(row, 'created', context, now);
    return toCredentialPublic(row, now);
  });
}

/** What {@link updateCredential} accepts; every field is optional. */
export interface CredentialPatch {
  label?: unknown;
  apiKey?: unknown;
  enabled?: unknown;
  makePrimary?: unknown;
  resetHealth?: unknown;
  note?: unknown;
  expiresAt?: unknown;
  rpmLimit?: unknown;
}

interface Assignments {
  sql: string[];
  params: (string | number | null)[];
  /** Metadata fields changed, for the `updated` event. */
  changed: string[];
}

function applyKeyChange(
  assignments: Assignments,
  providerId: string,
  id: string,
  rawKey: unknown,
  rules: KeyRuleOptions,
): void {
  const apiKey = normalizeCredentialKey(rawKey, rules.minKeyLength);
  const fingerprint = fingerprintKey(apiKey);
  if (fingerprintTaken(providerId, fingerprint, id)) {
    throw new CredentialValidationError('this key is already in the pool');
  }
  assignments.sql.push('key_enc = ?', 'key_hint = ?', 'key_fingerprint = ?');
  assignments.params.push(seal(apiKey), maskKey(apiKey), fingerprint);
}

function applyMetadata(
  assignments: Assignments,
  patch: CredentialPatch,
  current: CredentialRow,
  now: number,
): void {
  const label = normalizeCredentialLabel(patch.label);
  if (patch.label !== undefined && label !== undefined && label !== current.label) {
    assignments.sql.push('label = ?');
    assignments.params.push(label);
    assignments.changed.push('label');
  }
  const note = normalizeCredentialNote(patch.note);
  if (note !== undefined && note !== current.note) {
    assignments.sql.push('note = ?');
    assignments.params.push(note);
    assignments.changed.push('note');
  }
  const expiresAt = normalizeExpiresAt(patch.expiresAt, now);
  if (expiresAt !== undefined && expiresAt !== current.expires_at) {
    assignments.sql.push('expires_at = ?');
    assignments.params.push(expiresAt);
    assignments.changed.push('expiry');
  }
  const rpmLimit = normalizeRpmLimit(patch.rpmLimit);
  if (rpmLimit !== undefined && rpmLimit !== current.rpm_limit) {
    assignments.sql.push('rpm_limit = ?');
    assignments.params.push(rpmLimit);
    assignments.changed.push('rpm limit');
  }
}

function lowestPosition(providerId: string): number {
  const row = queryOne<{ lowest: number }>(
    `SELECT COALESCE(MIN(position), 0) - 1 AS lowest
       FROM provider_credentials WHERE provider_id = ?`,
    [providerId],
  );
  return row ? Number(row.lowest) : -1;
}

/**
 * Patch one credential. Replacing the key resets its health: what the gateway learned
 * about the old secret says nothing about the new one. Re-enabling a key also clears the
 * patrol's `invalid` streak, so an operator's second chance is not cut short by the
 * count that disabled it.
 *
 * @throws CredentialNotFoundError when the credential is not in that provider.
 */
export function updateCredential(
  providerId: string,
  id: string,
  patch: CredentialPatch,
  now: number = Date.now(),
  rules: KeyRuleOptions = {},
  context: ActionContext = DEFAULT_CONTEXT,
): CredentialPublic {
  return withTransaction(() => {
    const current = requireCredentialRow(providerId, id);
    const assignments: Assignments = { sql: [], params: [], changed: [] };
    applyMetadata(assignments, patch, current, now);
    let enabledNow: boolean | null = null;
    if (patch.enabled !== undefined) {
      enabledNow = parseEnabled(patch.enabled, true);
      assignments.sql.push('enabled = ?');
      assignments.params.push(enabledNow ? 1 : 0);
      if (enabledNow) assignments.sql.push('patrol_invalid_streak = 0');
    }
    const replacesKey = patch.apiKey !== undefined;
    if (replacesKey) applyKeyChange(assignments, providerId, id, patch.apiKey, rules);
    const makesPrimary = parseFlag(patch.makePrimary, 'makePrimary');
    if (makesPrimary) {
      assignments.sql.push('position = ?');
      assignments.params.push(lowestPosition(providerId));
    }
    const resets = parseFlag(patch.resetHealth, 'resetHealth');
    if (assignments.sql.length > 0) {
      assignments.sql.push('updated_at = ?');
      execute(`UPDATE provider_credentials SET ${assignments.sql.join(', ')} WHERE id = ?`, [
        ...assignments.params,
        now,
        id,
      ]);
    }
    if (replacesKey || resets) resetCredentialHealth([id], now);
    const row = requireCredentialRow(providerId, id);
    const emit = (kind: CredentialEventKind, detail?: string): void =>
      recordEvent(row, kind, context, now, detail);
    if (assignments.changed.length > 0) emit('updated', assignments.changed.join(', '));
    if (replacesKey) emit('key_replaced');
    if (enabledNow !== null && enabledNow !== (Number(current.enabled) === 1)) {
      emit(enabledNow ? 'enabled' : 'disabled');
    }
    if (makesPrimary) emit('made_primary');
    if (resets && !replacesKey) emit('reset_health');
    return toCredentialPublic(row, now);
  });
}

/** @returns false when the credential does not exist in that provider. */
export function deleteCredential(
  providerId: string,
  id: string,
  context: ActionContext = DEFAULT_CONTEXT,
): boolean {
  return withTransaction(() => {
    const row = queryOne<CredentialRow>(
      'SELECT * FROM provider_credentials WHERE id = ? AND provider_id = ?',
      [id, providerId],
    );
    if (!row) return false;
    execute('DELETE FROM provider_credentials WHERE id = ?', [id]);
    recordEvent(row, 'deleted', context, context.now ?? Date.now());
    return true;
  });
}

/* --------------------------------------------------------------------- bulk */

export type BulkAction =
  | 'enable'
  | 'disable'
  | 'delete'
  | 'reset-health'
  | 'set-expiry'
  | 'clear-expiry';
export const BULK_ACTIONS: readonly BulkAction[] = [
  'enable',
  'disable',
  'delete',
  'reset-health',
  'set-expiry',
  'clear-expiry',
];

export interface BulkResult {
  affected: number;
  /** Requested ids that are not in this provider (already deleted, or foreign). */
  missing: string[];
}

function parseIds(value: unknown, max: number): string[] {
  if (!Array.isArray(value) || value.length === 0) {
    throw new CredentialValidationError('ids must be a non-empty array');
  }
  if (value.length > max) {
    throw new CredentialValidationError(`ids must contain at most ${max} entries`);
  }
  const ids = new Set<string>();
  for (const entry of value) {
    if (typeof entry !== 'string' || entry.length === 0 || entry.length > 64) {
      throw new CredentialValidationError('ids must be non-empty strings');
    }
    ids.add(entry);
  }
  return [...ids];
}

/** Validate a list of credential ids from a request body. */
export function normalizeCredentialIds(value: unknown, max: number): string[] {
  return parseIds(value, max);
}

function existingIds(providerId: string, ids: readonly string[]): Set<string> {
  const found = new Set<string>();
  for (let start = 0; start < ids.length; start += BULK_IDS_MAX) {
    const chunk = ids.slice(start, start + BULK_IDS_MAX);
    const marks = chunk.map(() => '?').join(', ');
    const rows = queryAll<{ id: string }>(
      `SELECT id FROM provider_credentials WHERE provider_id = ? AND id IN (${marks})`,
      [providerId, ...chunk],
    );
    rows.forEach((row) => found.add(row.id));
  }
  return found;
}

/** Run `statement` over `ids` in chunks of {@link BULK_IDS_MAX}; sums the changes. */
function runChunked(ids: readonly string[], statement: (marks: string) => string, lead: SqlLead) {
  let changes = 0;
  for (let start = 0; start < ids.length; start += BULK_IDS_MAX) {
    const chunk = ids.slice(start, start + BULK_IDS_MAX);
    const marks = chunk.map(() => '?').join(', ');
    changes += execute(statement(marks), [...lead, ...chunk]).changes;
  }
  return changes;
}

type SqlLead = (string | number | null)[];

/** One bulk request: explicit `ids`, or a `filter` plus the count the operator confirmed. */
export interface BulkRequest {
  action?: unknown;
  ids?: unknown;
  filter?: unknown;
  expectedTotal?: unknown;
  expiresAt?: unknown;
}

interface Scope {
  ids: string[];
  viaFilter: boolean;
}

function readFilter(value: unknown): { status?: string; search?: string } {
  if (value === null || typeof value !== 'object' || Array.isArray(value)) {
    throw new CredentialValidationError('filter must be an object');
  }
  const { status, search } = value as { status?: unknown; search?: unknown };
  if (status !== undefined && typeof status !== 'string') {
    throw new CredentialValidationError('filter.status must be a string');
  }
  if (search !== undefined && typeof search !== 'string') {
    throw new CredentialValidationError('filter.search must be a string');
  }
  parseStatus(status as string | undefined);
  return { status: status as string | undefined, search: search as string | undefined };
}

/**
 * Resolve the target set. A `filter` scope must carry `expectedTotal`, the number of
 * matches the operator saw when confirming: if the pool changed since, nothing is touched.
 */
function resolveScope(providerId: string, request: BulkRequest, now: number): Scope {
  const hasIds = request.ids !== undefined && request.ids !== null;
  const hasFilter = request.filter !== undefined && request.filter !== null;
  if (hasIds === hasFilter) {
    throw new CredentialValidationError('provide exactly one of ids or filter');
  }
  if (hasIds) {
    if (request.expectedTotal !== undefined) {
      throw new CredentialValidationError('expectedTotal is only accepted together with filter');
    }
    return { ids: parseIds(request.ids, BULK_IDS_MAX), viaFilter: false };
  }
  const expected = request.expectedTotal;
  if (typeof expected !== 'number' || !Number.isInteger(expected) || expected < 0) {
    throw new CredentialValidationError('expectedTotal is required with filter');
  }
  const scope = listCredentialIds(providerId, { ...readFilter(request.filter), now });
  if (scope.total !== expected) throw new CredentialScopeChangedError(scope.total);
  return { ids: scope.ids, viaFilter: true };
}

function parseBulkAction(action: unknown): BulkAction {
  if (typeof action !== 'string' || !(BULK_ACTIONS as readonly string[]).includes(action)) {
    throw new CredentialValidationError(`action must be one of ${BULK_ACTIONS.join(', ')}`);
  }
  return action as BulkAction;
}

function applyBulk(
  action: BulkAction,
  targets: readonly string[],
  expiresAt: number | null,
  now: number,
): number {
  if (action === 'reset-health') return resetCredentialHealth(targets, now);
  if (action === 'delete') {
    const sql = (marks: string): string =>
      `DELETE FROM provider_credentials WHERE id IN (${marks})`;
    return runChunked(targets, sql, []);
  }
  if (action === 'set-expiry' || action === 'clear-expiry') {
    const sql = (marks: string): string =>
      `UPDATE provider_credentials SET expires_at = ?, updated_at = ? WHERE id IN (${marks})`;
    return runChunked(targets, sql, [action === 'clear-expiry' ? null : expiresAt, now]);
  }
  const enable = action === 'enable';
  // Re-enabling is a second chance: it also clears the patrol's invalid streak.
  const reset = enable ? ', patrol_invalid_streak = 0' : '';
  const sql = (marks: string): string =>
    `UPDATE provider_credentials SET enabled = ?, updated_at = ?${reset} WHERE id IN (${marks})`;
  return runChunked(targets, sql, [enable ? 1 : 0, now]);
}

const BULK_EVENT_KIND: Record<BulkAction, CredentialEventKind> = {
  enable: 'enabled',
  disable: 'disabled',
  delete: 'deleted',
  'reset-health': 'reset_health',
  'set-expiry': 'updated',
  'clear-expiry': 'updated',
};

function bulkVerb(action: BulkAction): string {
  if (action === 'set-expiry') return 'set an expiry on';
  if (action === 'clear-expiry') return 'cleared the expiry of';
  return `${action === 'reset-health' ? 'reset health of' : `${action}d`}`;
}

/**
 * Apply one action to many credentials in one transaction (ids or a confirmed filter).
 * A bulk action writes one summary event, not one per key.
 *
 * @throws CredentialValidationError for a malformed request.
 * @throws CredentialScopeChangedError when a filter no longer matches `expectedTotal`.
 */
export function runBulkAction(
  providerId: string,
  request: BulkRequest,
  now: number = Date.now(),
  context: ActionContext = DEFAULT_CONTEXT,
): BulkResult {
  const action = parseBulkAction(request.action);
  const expiresAt =
    action === 'set-expiry' ? normalizeExpiresAt(request.expiresAt ?? null, now) : null;
  if (action === 'set-expiry' && expiresAt === null) {
    throw new CredentialValidationError('expiresAt is required for set-expiry');
  }
  return withTransaction(() => {
    requireProvider(providerId);
    const scope = resolveScope(providerId, request, now);
    const present = existingIds(providerId, scope.ids);
    const targets = scope.ids.filter((id) => present.has(id));
    const missing = scope.ids.filter((id) => !present.has(id));
    if (targets.length === 0) return { affected: 0, missing };
    const affected = applyBulk(action, targets, expiresAt ?? null, now);
    appendCredentialEvent({
      providerId,
      credentialId: '',
      label: `${affected} keys`,
      kind: BULK_EVENT_KIND[action],
      detail: `${bulkVerb(action)} ${affected} credential${affected === 1 ? '' : 's'}`,
      actor: context.actor,
      now,
    });
    return { affected, missing };
  });
}

/** Enable, disable, delete or reset the health of many credentials in one transaction. */
export function bulkCredentialAction(
  providerId: string,
  action: unknown,
  rawIds: unknown,
  now: number = Date.now(),
  context: ActionContext = DEFAULT_CONTEXT,
): BulkResult {
  return runBulkAction(providerId, { action, ids: rawIds }, now, context);
}

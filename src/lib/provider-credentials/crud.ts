import { newId, seal } from '@/lib/crypto';
import { execute, queryAll, queryOne, withTransaction } from '@/lib/db';
import type { CredentialImportReport, CredentialPublic } from '@/lib/types';
import { resetCredentialHealth } from './health';
import {
  countCredentials,
  requireCredentialRow,
  requireProvider,
  toCredentialPublic,
} from './repository';
import {
  BULK_IDS_MAX,
  CredentialValidationError,
  DEFAULT_IMPORT_LABEL_PREFIX,
  IMPORT_INVALID_REPORT_MAX,
  IMPORT_KEYS_MAX,
  IMPORT_LABEL_PREFIX_MAX,
  PROVIDER_CREDENTIALS_MAX,
  fingerprintKey,
  maskKey,
  normalizeCredentialKey,
  normalizeCredentialLabel,
  parseKeyLines,
} from './validation';

/** Knobs for callers that predate the pool's stricter key rules. */
export interface KeyRuleOptions {
  /** Shortest accepted key; the pool API uses {@link CREDENTIAL_KEY_MIN}. */
  minKeyLength?: number;
}

/** What a caller may set when adding one credential. */
export interface NewCredentialInput {
  apiKey: unknown;
  label?: unknown;
  enabled?: unknown;
}

function parseEnabled(value: unknown, fallback: boolean): boolean {
  if (value === undefined || value === null) return fallback;
  if (typeof value === 'boolean') return value;
  throw new CredentialValidationError('enabled must be a boolean');
}

function nextPosition(providerId: string): number {
  const row = queryOne<{ next: number }>(
    'SELECT COALESCE(MAX(position), -1) + 1 AS next FROM provider_credentials WHERE provider_id = ?',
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

function assertRoomFor(providerId: string, additional: number): void {
  if (countCredentials(providerId) + additional > PROVIDER_CREDENTIALS_MAX) {
    throw new CredentialValidationError(
      `this would exceed the limit of ${PROVIDER_CREDENTIALS_MAX} keys per provider`,
    );
  }
}

interface InsertParams {
  providerId: string;
  apiKey: string;
  label: string;
  enabled: boolean;
  position: number;
  fingerprint: string;
  now: number;
  createdAt?: number;
}

function insertCredentialRow(params: InsertParams): string {
  const id = newId();
  execute(
    `INSERT INTO provider_credentials
       (id, provider_id, label, key_enc, key_hint, key_fingerprint, enabled, position,
        created_at, updated_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    [
      id,
      params.providerId,
      params.label,
      seal(params.apiKey),
      maskKey(params.apiKey),
      params.fingerprint,
      params.enabled ? 1 : 0,
      params.position,
      params.createdAt ?? params.now,
      params.now,
    ],
  );
  return id;
}

/**
 * Add one credential to a provider's pool.
 *
 * @throws CredentialNotFoundError when the provider does not exist.
 * @throws CredentialValidationError for a bad key/label, a duplicate key or a full pool.
 */
export function createCredential(
  providerId: string,
  input: NewCredentialInput,
  now: number = Date.now(),
  rules: KeyRuleOptions = {},
): CredentialPublic {
  const apiKey = normalizeCredentialKey(input.apiKey, rules.minKeyLength);
  const label = normalizeCredentialLabel(input.label);
  const enabled = parseEnabled(input.enabled, true);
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
    });
    return toCredentialPublic(requireCredentialRow(providerId, id), now);
  });
}

/** What {@link updateCredential} accepts; every field is optional. */
export interface CredentialPatch {
  label?: unknown;
  apiKey?: unknown;
  enabled?: unknown;
  makePrimary?: unknown;
  resetHealth?: unknown;
}

function isTrue(value: unknown, field: string): boolean {
  if (value === undefined || value === false || value === null) return false;
  if (value === true) return true;
  throw new CredentialValidationError(`${field} must be a boolean`);
}

interface Assignments {
  sql: string[];
  params: (string | number | null)[];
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

/**
 * Patch one credential. Replacing the key resets its health: what the gateway learned
 * about the old secret says nothing about the new one.
 *
 * @throws CredentialNotFoundError when the credential is not in that provider.
 */
export function updateCredential(
  providerId: string,
  id: string,
  patch: CredentialPatch,
  now: number = Date.now(),
  rules: KeyRuleOptions = {},
): CredentialPublic {
  return withTransaction(() => {
    requireCredentialRow(providerId, id);
    const assignments: Assignments = { sql: [], params: [] };
    const label = normalizeCredentialLabel(patch.label);
    if (patch.label !== undefined && label !== undefined) {
      assignments.sql.push('label = ?');
      assignments.params.push(label);
    }
    if (patch.enabled !== undefined) {
      assignments.sql.push('enabled = ?');
      assignments.params.push(parseEnabled(patch.enabled, true) ? 1 : 0);
    }
    const replacesKey = patch.apiKey !== undefined;
    if (replacesKey) applyKeyChange(assignments, providerId, id, patch.apiKey, rules);
    if (isTrue(patch.makePrimary, 'makePrimary')) {
      const row = queryOne<{ lowest: number }>(
        'SELECT COALESCE(MIN(position), 0) - 1 AS lowest FROM provider_credentials WHERE provider_id = ?',
        [providerId],
      );
      assignments.sql.push('position = ?');
      assignments.params.push(row ? Number(row.lowest) : -1);
    }
    if (assignments.sql.length > 0) {
      assignments.sql.push('updated_at = ?');
      execute(`UPDATE provider_credentials SET ${assignments.sql.join(', ')} WHERE id = ?`, [
        ...assignments.params,
        now,
        id,
      ]);
    }
    if (replacesKey || isTrue(patch.resetHealth, 'resetHealth')) resetCredentialHealth([id], now);
    return toCredentialPublic(requireCredentialRow(providerId, id), now);
  });
}

/** @returns false when the credential does not exist in that provider. */
export function deleteCredential(providerId: string, id: string): boolean {
  const result = execute('DELETE FROM provider_credentials WHERE id = ? AND provider_id = ?', [
    id,
    providerId,
  ]);
  return result.changes > 0;
}

export type BulkAction = 'enable' | 'disable' | 'delete' | 'reset-health';
export const BULK_ACTIONS: readonly BulkAction[] = ['enable', 'disable', 'delete', 'reset-health'];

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
  const marks = ids.map(() => '?').join(', ');
  const rows = queryAll<{ id: string }>(
    `SELECT id FROM provider_credentials WHERE provider_id = ? AND id IN (${marks})`,
    [providerId, ...ids],
  );
  return new Set(rows.map((row) => row.id));
}

/** Enable, disable, delete or reset the health of many credentials in one transaction. */
export function bulkCredentialAction(
  providerId: string,
  action: unknown,
  rawIds: unknown,
  now: number = Date.now(),
): BulkResult {
  if (typeof action !== 'string' || !(BULK_ACTIONS as readonly string[]).includes(action)) {
    throw new CredentialValidationError(`action must be one of ${BULK_ACTIONS.join(', ')}`);
  }
  const ids = parseIds(rawIds, BULK_IDS_MAX);
  return withTransaction(() => {
    requireProvider(providerId);
    const present = existingIds(providerId, ids);
    const targets = ids.filter((id) => present.has(id));
    const missing = ids.filter((id) => !present.has(id));
    if (targets.length === 0) return { affected: 0, missing };
    const marks = targets.map(() => '?').join(', ');
    if (action === 'reset-health') {
      return { affected: resetCredentialHealth(targets, now), missing };
    }
    if (action === 'delete') {
      const result = execute(`DELETE FROM provider_credentials WHERE id IN (${marks})`, targets);
      return { affected: result.changes, missing };
    }
    const result = execute(
      `UPDATE provider_credentials SET enabled = ?, updated_at = ? WHERE id IN (${marks})`,
      [action === 'enable' ? 1 : 0, now, ...targets],
    );
    return { affected: result.changes, missing };
  });
}

/* ------------------------------------------------------------------- import */

export interface ImportInput {
  text?: unknown;
  keys?: unknown;
  labelPrefix?: unknown;
  enabled?: unknown;
  dryRun?: unknown;
}

function readImportSource(input: ImportInput): string {
  const hasText = input.text !== undefined && input.text !== null;
  const hasKeys = input.keys !== undefined && input.keys !== null;
  if (hasText === hasKeys) {
    throw new CredentialValidationError('provide exactly one of text or keys');
  }
  if (hasText) {
    if (typeof input.text !== 'string') {
      throw new CredentialValidationError('text must be a string');
    }
    return input.text;
  }
  const keys = input.keys;
  if (!Array.isArray(keys) || keys.some((entry) => typeof entry !== 'string')) {
    throw new CredentialValidationError('keys must be an array of strings');
  }
  return keys.join('\n');
}

function readLabelPrefix(value: unknown): string {
  if (value === undefined || value === null || value === '') return DEFAULT_IMPORT_LABEL_PREFIX;
  if (typeof value !== 'string') {
    throw new CredentialValidationError('labelPrefix must be a string');
  }
  const prefix = normalizeCredentialLabel(value);
  if (!prefix) return DEFAULT_IMPORT_LABEL_PREFIX;
  if (prefix.length > IMPORT_LABEL_PREFIX_MAX) {
    throw new CredentialValidationError(
      `labelPrefix must be at most ${IMPORT_LABEL_PREFIX_MAX} characters`,
    );
  }
  return prefix;
}

function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

/** Highest `{prefix} {n}` already used, so labels never repeat after deletions. */
function highestLabelNumber(providerId: string, prefix: string): number {
  const pattern = new RegExp(`^${escapeRegExp(prefix)} (\\d+)$`);
  const rows = queryAll<{ label: string }>(
    'SELECT label FROM provider_credentials WHERE provider_id = ?',
    [providerId],
  );
  let highest = 0;
  for (const { label } of rows) {
    const match = pattern.exec(label);
    if (match) highest = Math.max(highest, Number(match[1]));
  }
  return highest;
}

function existingFingerprints(providerId: string): Set<string> {
  const rows = queryAll<{ key_fingerprint: string }>(
    'SELECT key_fingerprint FROM provider_credentials WHERE provider_id = ?',
    [providerId],
  );
  return new Set(rows.map((row) => row.key_fingerprint));
}

/**
 * Import a `.txt` key list (one key per line) into a provider's pool.
 *
 * Parsing and validation are authoritative here; the console only previews. Every valid
 * new key is written in one transaction (all or nothing). With `dryRun` nothing is
 * written and `imported` reports how many keys *would* be added. The report names line
 * numbers and reasons, never line content.
 *
 * @throws CredentialValidationError when the input is unusable or over a limit.
 */
export function importCredentials(
  providerId: string,
  input: ImportInput,
  now: number = Date.now(),
): CredentialImportReport {
  const source = readImportSource(input);
  const prefix = readLabelPrefix(input.labelPrefix);
  const enabled = parseEnabled(input.enabled, true);
  const dryRun = isTrue(input.dryRun, 'dryRun');
  const parsed = parseKeyLines(source);
  if (parsed.keys.length > IMPORT_KEYS_MAX) {
    throw new CredentialValidationError(`an import may contain at most ${IMPORT_KEYS_MAX} keys`);
  }
  return withTransaction(() => {
    requireProvider(providerId);
    const known = existingFingerprints(providerId);
    const fresh = parsed.keys
      .map((key) => ({ key, fingerprint: fingerprintKey(key) }))
      .filter((entry) => !known.has(entry.fingerprint));
    assertRoomFor(providerId, fresh.length);
    const report: CredentialImportReport = {
      dryRun,
      totalLines: parsed.totalLines,
      blankLines: parsed.blankLines,
      commentLines: parsed.commentLines,
      candidates: parsed.keys.length,
      imported: fresh.length,
      duplicateInFile: parsed.duplicateInFile,
      alreadyInPool: parsed.keys.length - fresh.length,
      invalid: parsed.invalid.slice(0, IMPORT_INVALID_REPORT_MAX),
      invalidTotal: parsed.invalid.length,
      credentialIds: [],
    };
    if (dryRun || fresh.length === 0) return report;
    const basePosition = nextPosition(providerId);
    const firstNumber = highestLabelNumber(providerId, prefix) + 1;
    fresh.forEach((entry, index) => {
      report.credentialIds.push(
        insertCredentialRow({
          providerId,
          apiKey: entry.key,
          label: `${prefix} ${firstNumber + index}`,
          enabled,
          position: basePosition + index,
          fingerprint: entry.fingerprint,
          now,
        }),
      );
    });
    return report;
  });
}

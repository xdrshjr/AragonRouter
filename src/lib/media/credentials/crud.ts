/**
 * Adding, editing and deleting the credentials of an upstream (spec §5.11).
 *
 * Adding is idempotent by HMAC fingerprint: the same key twice is counted as a duplicate,
 * not stored twice and not an error. Deleting is immediate: there is no recycle bin
 * (debt D-3), the console says so in its confirmation. The plaintext key exists only inside
 * these functions' calls and is never part of a return value, an event or an error.
 */

import { newId, seal } from '@/lib/crypto';
import { execute, queryAll, queryOne, withTransaction } from '@/lib/db';
import {
  CredentialValidationError,
  DEFAULT_IMPORT_LABEL_PREFIX,
  IMPORT_INVALID_REPORT_MAX,
  IMPORT_LABEL_PREFIX_MAX,
  fingerprintKey,
  maskKey,
  normalizeCredentialKey,
  normalizeCredentialLabel,
  normalizeCredentialNote,
  normalizeExpiresAt,
  normalizeRpmLimit,
  parseKeyLines,
} from '@/lib/provider-credentials/validation';
import { ProviderValidationError } from '../errors';
import { normalizeEnabledFlag } from '../providers/validation';
import { requireProvider } from '../providers/repository';
import { appendCapabilityEvent } from './events';
import type { CapabilityActionContext } from './events';
import { countCredentials, requireCredential } from './repository';
import type { CapabilityCredentialListRow } from './repository';

/** Credentials one upstream may hold; a larger pool would be a sign of a script gone wrong. */
export const CAPABILITY_CREDENTIALS_MAX = 500;
/** Most keys one batch request may carry. */
export const CREDENTIAL_BATCH_MAX = 500;
const POSITION_LIMIT = 1_000_000;

const DEFAULT_CONTEXT: CapabilityActionContext = { actor: 'system:unknown' };

/** Normalisers of the text pool throw its own error class; the media routes map this one. */
function asValidationError<T>(field: string, work: () => T): T {
  try {
    return work();
  } catch (error) {
    if (error instanceof CredentialValidationError) {
      throw new ProviderValidationError(error.message, field);
    }
    throw error;
  }
}

/** What an add (single or batch) did, in the three counts the console shows. */
export interface CredentialAddReport {
  added: number;
  /** Keys already in the pool, plus repeats inside the pasted list. */
  duplicates: number;
  /** At most {@link IMPORT_INVALID_REPORT_MAX} entries; line numbers and reasons, no content. */
  invalid: Array<{ line: number; reason: string }>;
  invalidTotal: number;
  credentialIds: string[];
}

function emptyReport(): CredentialAddReport {
  return { added: 0, duplicates: 0, invalid: [], invalidTotal: 0, credentialIds: [] };
}

function nextPosition(providerId: string): number {
  const row = queryOne<{ next: number }>(
    `SELECT COALESCE(MAX(position), -1) + 1 AS next
       FROM capability_credentials WHERE provider_id = ?`,
    [providerId],
  );
  return row ? Number(row.next) : 0;
}

function assertRoomFor(providerId: string, additional: number): void {
  const free = CAPABILITY_CREDENTIALS_MAX - countCredentials(providerId);
  if (additional > free) {
    throw new ProviderValidationError(
      `this would exceed the limit of ${CAPABILITY_CREDENTIALS_MAX} credentials per upstream ` +
        `(${Math.max(0, free)} free)`,
      'keys',
    );
  }
}

interface InsertParams {
  providerId: string;
  key: string;
  label: string;
  isEnabled: boolean;
  position: number;
  fingerprint: string;
  now: number;
  note?: string | null;
  expiresAt?: number | null;
  rpmLimit?: number | null;
}

function insertCredentialRow(params: InsertParams): string {
  const id = newId();
  execute(
    `INSERT INTO capability_credentials
       (id, provider_id, label, key_enc, key_hint, key_fingerprint, enabled, position,
        note, expires_at, rpm_limit, created_at, updated_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    [
      id,
      params.providerId,
      params.label,
      seal(params.key),
      maskKey(params.key),
      params.fingerprint,
      params.isEnabled ? 1 : 0,
      params.position,
      params.note ?? null,
      params.expiresAt ?? null,
      params.rpmLimit ?? null,
      params.now,
      params.now,
    ],
  );
  return id;
}

function isFingerprintKnown(providerId: string, fingerprint: string): boolean {
  return (
    queryOne(
      `SELECT 1 AS present FROM capability_credentials
        WHERE provider_id = ? AND key_fingerprint = ?`,
      [providerId, fingerprint],
    ) !== undefined
  );
}

/** Highest `{prefix} {n}` already used, so default labels never repeat after deletions. */
function highestLabelNumber(providerId: string, prefix: string): number {
  const rows = queryAll<{ label: string }>(
    'SELECT label FROM capability_credentials WHERE provider_id = ?',
    [providerId],
  );
  const escaped = prefix.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const pattern = new RegExp(`^${escaped} (\\d+)$`);
  let highest = 0;
  for (const { label } of rows) {
    const match = pattern.exec(label);
    if (match) highest = Math.max(highest, Number(match[1]));
  }
  return highest;
}

/** What a caller may set when adding one credential. */
export interface NewCapabilityCredentialInput {
  key?: unknown;
  label?: unknown;
  note?: unknown;
  expiresAt?: unknown;
  rpmLimit?: unknown;
  enabled?: unknown;
}

/**
 * Add one credential to an upstream's pool. A key already in the pool is not an error: the
 * report says `duplicates: 1` and nothing is written.
 *
 * @throws CapabilityNotFoundError when the upstream does not exist.
 * @throws ProviderValidationError for a bad key / label / note / expiry / limit or a full pool.
 */
export function createCapabilityCredential(
  providerId: string,
  input: NewCapabilityCredentialInput,
  context: CapabilityActionContext = DEFAULT_CONTEXT,
): CredentialAddReport {
  const now = context.now ?? Date.now();
  const key = asValidationError('key', () => normalizeCredentialKey(input.key));
  const label = asValidationError('label', () => normalizeCredentialLabel(input.label));
  const note = asValidationError('note', () => normalizeCredentialNote(input.note));
  const expiresAt = asValidationError('expiresAt', () => normalizeExpiresAt(input.expiresAt, now));
  const rpmLimit = asValidationError('rpmLimit', () => normalizeRpmLimit(input.rpmLimit));
  const isEnabled = normalizeEnabledFlag(input.enabled) ?? true;
  return withTransaction(() => {
    const provider = requireProvider(providerId);
    const fingerprint = fingerprintKey(key);
    if (isFingerprintKnown(providerId, fingerprint)) return { ...emptyReport(), duplicates: 1 };
    assertRoomFor(providerId, 1);
    const position = nextPosition(providerId);
    const prefix = DEFAULT_IMPORT_LABEL_PREFIX;
    const resolvedLabel = label ?? `${prefix} ${highestLabelNumber(providerId, prefix) + 1}`;
    const id = insertCredentialRow({
      providerId,
      key,
      label: resolvedLabel,
      isEnabled,
      position,
      fingerprint,
      now,
      note,
      expiresAt,
      rpmLimit,
    });
    appendCapabilityEvent({
      capabilityId: provider.capability_id,
      providerId,
      credentialId: id,
      label: resolvedLabel,
      kind: 'credential_added',
      actor: context.actor,
      now,
    });
    return { ...emptyReport(), added: 1, credentialIds: [id] };
  });
}

/** A pasted block or a list of keys, one credential per non-blank, non-`#` line. */
export interface BatchCredentialsInput {
  keys?: unknown;
  labelPrefix?: unknown;
  enabled?: unknown;
}

function readBatchText(value: unknown): string {
  if (typeof value === 'string') return value;
  if (Array.isArray(value) && value.every((entry) => typeof entry === 'string')) {
    return value.join('\n');
  }
  throw new ProviderValidationError('keys must be a string or an array of strings', 'keys');
}

function readLabelPrefix(value: unknown): string {
  if (value === undefined || value === null || value === '') return DEFAULT_IMPORT_LABEL_PREFIX;
  if (typeof value !== 'string') {
    throw new ProviderValidationError('labelPrefix must be a string', 'labelPrefix');
  }
  const prefix = asValidationError('labelPrefix', () => normalizeCredentialLabel(value));
  if (!prefix) return DEFAULT_IMPORT_LABEL_PREFIX;
  if (prefix.length > IMPORT_LABEL_PREFIX_MAX) {
    throw new ProviderValidationError(
      `labelPrefix must be at most ${IMPORT_LABEL_PREFIX_MAX} characters`,
      'labelPrefix',
    );
  }
  return prefix;
}

/**
 * Add many credentials at once, all or nothing. De-duplicated by HMAC fingerprint against
 * the pool and inside the pasted list; invalid lines are reported by number and reason,
 * never by content.
 *
 * @throws CapabilityNotFoundError when the upstream does not exist.
 * @throws ProviderValidationError for an unusable request or when the pool would overflow.
 */
export function createCapabilityCredentials(
  providerId: string,
  input: BatchCredentialsInput,
  context: CapabilityActionContext = DEFAULT_CONTEXT,
): CredentialAddReport {
  const now = context.now ?? Date.now();
  const prefix = readLabelPrefix(input.labelPrefix);
  const isEnabled = normalizeEnabledFlag(input.enabled) ?? true;
  const parsed = parseKeyLines(readBatchText(input.keys));
  if (parsed.entries.length > CREDENTIAL_BATCH_MAX) {
    throw new ProviderValidationError(
      `a request may carry at most ${CREDENTIAL_BATCH_MAX} keys`,
      'keys',
    );
  }
  return withTransaction(() => {
    const provider = requireProvider(providerId);
    const fresh = parsed.entries
      .map((entry) => ({ key: entry.key, fingerprint: fingerprintKey(entry.key) }))
      .filter((entry) => !isFingerprintKnown(providerId, entry.fingerprint));
    const knownCount = parsed.entries.length - fresh.length;
    assertRoomFor(providerId, fresh.length);
    const credentialIds = insertBatch({ providerId, fresh, prefix, isEnabled, now });
    if (credentialIds.length > 0) {
      appendCapabilityEvent({
        capabilityId: provider.capability_id,
        providerId,
        label: `${credentialIds.length} keys`,
        kind: 'credential_added',
        detail: `${credentialIds.length} added, ${knownCount + parsed.duplicateInFile} duplicates`,
        actor: context.actor,
        now,
      });
    }
    return {
      added: credentialIds.length,
      duplicates: knownCount + parsed.duplicateInFile,
      invalid: parsed.invalid.slice(0, IMPORT_INVALID_REPORT_MAX),
      invalidTotal: parsed.invalid.length,
      credentialIds,
    };
  });
}

function insertBatch(input: {
  providerId: string;
  fresh: Array<{ key: string; fingerprint: string }>;
  prefix: string;
  isEnabled: boolean;
  now: number;
}): string[] {
  const basePosition = nextPosition(input.providerId);
  const baseNumber = highestLabelNumber(input.providerId, input.prefix);
  return input.fresh.map((entry, index) =>
    insertCredentialRow({
      providerId: input.providerId,
      key: entry.key,
      label: `${input.prefix} ${baseNumber + index + 1}`,
      isEnabled: input.isEnabled,
      position: basePosition + index,
      fingerprint: entry.fingerprint,
      now: input.now,
    }),
  );
}

/** What {@link updateCapabilityCredential} accepts; every field is optional. */
export interface CapabilityCredentialPatch {
  label?: unknown;
  note?: unknown;
  enabled?: unknown;
  expiresAt?: unknown;
  rpmLimit?: unknown;
  position?: unknown;
}

interface Assignments {
  sql: string[];
  params: (string | number | null)[];
  /** Names of the changed fields, for the `credential_updated` event. */
  changed: string[];
}

/** One column of a patch: the stored value, the supplied one (`undefined` = not supplied). */
interface FieldChange {
  column: string;
  name: string;
  next: string | number | null | undefined;
  current: string | number | null;
}

function assign(assignments: Assignments, field: FieldChange, value: string | number | null): void {
  assignments.sql.push(`${field.column} = ?`);
  assignments.params.push(value);
  assignments.changed.push(field.name);
}

function normalizePosition(value: unknown): number | undefined {
  if (value === undefined) return undefined;
  const isValid =
    typeof value === 'number' &&
    Number.isInteger(value) &&
    Math.abs(value) <= POSITION_LIMIT;
  if (!isValid) {
    throw new ProviderValidationError(
      `position must be an integer between -${POSITION_LIMIT} and ${POSITION_LIMIT}`,
      'position',
    );
  }
  return value as number;
}

/** Record a column only when the patch supplies a value that differs from the stored one. */
function assignIfChanged(assignments: Assignments, field: FieldChange): void {
  if (field.next === undefined || field.next === field.current) return;
  assign(assignments, field, field.next);
}

/** Collect the columns a patch really changes; unchanged values do not write or log. */
function collectChanges(
  patch: CapabilityCredentialPatch,
  current: CapabilityCredentialListRow,
  now: number,
): Assignments {
  const assignments: Assignments = { sql: [], params: [], changed: [] };
  const label = asValidationError('label', () => normalizeCredentialLabel(patch.label));
  const note = asValidationError('note', () => normalizeCredentialNote(patch.note));
  const expiresAt = asValidationError('expiresAt', () => normalizeExpiresAt(patch.expiresAt, now));
  const rpmLimit = asValidationError('rpmLimit', () => normalizeRpmLimit(patch.rpmLimit));
  const isEnabled = normalizeEnabledFlag(patch.enabled);
  const fields: FieldChange[] = [
    { column: 'label', name: 'label', next: label, current: current.label },
    { column: 'note', name: 'note', next: note, current: current.note },
    { column: 'expires_at', name: 'expiry', next: expiresAt, current: current.expires_at },
    { column: 'rpm_limit', name: 'rpm limit', next: rpmLimit, current: current.rpm_limit },
    {
      column: 'enabled',
      name: isEnabled ? 'enabled' : 'disabled',
      next: isEnabled === undefined ? undefined : Number(isEnabled),
      current: Number(current.enabled),
    },
    {
      column: 'position',
      name: 'position',
      next: normalizePosition(patch.position),
      current: Number(current.position),
    },
  ];
  fields.forEach((field) => assignIfChanged(assignments, field));
  return assignments;
}

/**
 * Patch one credential. A patch that changes nothing writes nothing and logs nothing.
 *
 * @throws CapabilityNotFoundError when the upstream or the credential does not exist.
 * @throws ProviderValidationError for a malformed field.
 */
export function updateCapabilityCredential(
  providerId: string,
  credentialId: string,
  patch: CapabilityCredentialPatch,
  context: CapabilityActionContext = DEFAULT_CONTEXT,
): CapabilityCredentialListRow {
  const now = context.now ?? Date.now();
  return withTransaction(() => {
    const provider = requireProvider(providerId);
    const current = requireCredential(providerId, credentialId);
    const assignments = collectChanges(patch, current, now);
    if (assignments.sql.length === 0) return current;
    execute(
      `UPDATE capability_credentials SET ${assignments.sql.join(', ')}, updated_at = ?
        WHERE id = ?`,
      [...assignments.params, now, credentialId],
    );
    appendCapabilityEvent({
      capabilityId: provider.capability_id,
      providerId,
      credentialId,
      label: current.label,
      kind: 'credential_updated',
      detail: assignments.changed.join(', '),
      actor: context.actor,
      now,
    });
    return requireCredential(providerId, credentialId);
  });
}

/**
 * Delete one credential. Immediate and final: no recycle bin.
 *
 * @throws CapabilityNotFoundError when the upstream or the credential does not exist.
 */
export function deleteCapabilityCredential(
  providerId: string,
  credentialId: string,
  context: CapabilityActionContext = DEFAULT_CONTEXT,
): void {
  const now = context.now ?? Date.now();
  withTransaction(() => {
    const provider = requireProvider(providerId);
    const row = requireCredential(providerId, credentialId);
    execute('DELETE FROM capability_credentials WHERE id = ?', [credentialId]);
    appendCapabilityEvent({
      capabilityId: provider.capability_id,
      providerId,
      credentialId,
      label: row.label,
      kind: 'credential_removed',
      actor: context.actor,
      now,
    });
  });
}

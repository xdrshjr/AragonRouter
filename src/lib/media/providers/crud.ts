/**
 * Creating, editing, re-ordering and deleting upstream instances (spec §6.1).
 *
 * Deleting is the one operation with reach beyond the row: it is an explicit transaction
 * that first marks the upstream's in-flight jobs `cancelled` (the upstream keeps running
 * them, the gateway just stops waiting), then removes the credentials, the egress binding
 * and the row. Terminal jobs and the event timeline stay as troubleshooting evidence.
 */

import { newId } from '@/lib/crypto';
import { execute, queryOne, withTransaction } from '@/lib/db';
import { KEY_MAX_ATTEMPTS_DEFAULT } from '@/lib/provider-credentials/validation';
import { appendCapabilityEvent } from '../credentials/events';
import type { CapabilityActionContext } from '../credentials/events';
import { countCredentials } from '../credentials/repository';
import { ensureCapabilityCatalog } from '../catalog';
import { CapabilityConflictError, ProviderValidationError } from '../errors';
import { getPreset, normalizePresetParams } from '../presets';
import type { CapabilityId, CapabilityProviderRow, ProviderPreset } from '../types';
import {
  countProviders,
  isProviderNameTaken,
  listProviders,
  parseProviderParams,
  requireProvider,
} from './repository';
import {
  PROVIDERS_PER_CAPABILITY_MAX,
  PROVIDER_TIMEOUT_DEFAULT_MS,
  normalizeCapabilityId,
  normalizeEnabledFlag,
  normalizeKeyMaxAttempts,
  normalizeKeyStrategyName,
  normalizePosition,
  normalizeProviderBaseUrl,
  normalizeProviderName,
  normalizeProviderTimeout,
  resolvePreset,
} from './validation';

const DEFAULT_CONTEXT: CapabilityActionContext = { actor: 'system:unknown' };

/** What a caller may set when creating an upstream; everything is validated here. */
export interface NewProviderInput {
  capabilityId?: unknown;
  preset?: unknown;
  name?: unknown;
  baseUrl?: unknown;
  params?: unknown;
  timeoutMs?: unknown;
  keyStrategy?: unknown;
  keyMaxAttempts?: unknown;
  enabled?: unknown;
}

function nextPosition(capabilityId: CapabilityId): number {
  const row = queryOne<{ next: number }>(
    `SELECT COALESCE(MAX(position), -1) + 1 AS next
       FROM capability_providers WHERE capability_id = ?`,
    [capabilityId],
  );
  return row ? Number(row.next) : 0;
}

function assertNameFree(capabilityId: CapabilityId, name: string, exceptId?: string): void {
  if (isProviderNameTaken(capabilityId, name, exceptId)) {
    throw new CapabilityConflictError(`an upstream named "${name}" already exists here`);
  }
}

/**
 * Create an upstream. It starts with an empty credential pool and a direct egress; the
 * natural set-up flow is "create (not enabled) -> add a key -> test -> enable".
 *
 * @throws ProviderValidationError for a bad field, an unknown preset or a full capability.
 * @throws CapabilityConflictError when the name is taken inside the capability.
 */
export function createProvider(
  input: NewProviderInput,
  context: CapabilityActionContext = DEFAULT_CONTEXT,
): CapabilityProviderRow {
  const now = context.now ?? Date.now();
  const capabilityId = normalizeCapabilityId(input.capabilityId);
  const preset = resolvePreset(capabilityId, input.preset);
  const name = normalizeProviderName(input.name);
  const baseUrl = normalizeProviderBaseUrl(input.baseUrl ?? preset.defaultBaseUrl);
  const params = normalizePresetParams(preset, input.params);
  const timeoutMs = normalizeProviderTimeout(input.timeoutMs) ?? PROVIDER_TIMEOUT_DEFAULT_MS;
  const keyStrategy = normalizeKeyStrategyName(input.keyStrategy) ?? 'failover';
  const keyMaxAttempts = normalizeKeyMaxAttempts(input.keyMaxAttempts) ?? KEY_MAX_ATTEMPTS_DEFAULT;
  const isEnabled = normalizeEnabledFlag(input.enabled) ?? true;
  ensureCapabilityCatalog();
  return withTransaction(() => {
    if (countProviders(capabilityId) >= PROVIDERS_PER_CAPABILITY_MAX) {
      throw new ProviderValidationError(
        `a capability may hold at most ${PROVIDERS_PER_CAPABILITY_MAX} upstreams`,
        'capabilityId',
      );
    }
    assertNameFree(capabilityId, name);
    const id = newId();
    execute(
      `INSERT INTO capability_providers
         (id, capability_id, preset, name, base_url, params_json, enabled, position, timeout_ms,
          key_strategy, key_max_attempts, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [
        id,
        capabilityId,
        preset.id,
        name,
        baseUrl,
        JSON.stringify(params),
        isEnabled ? 1 : 0,
        nextPosition(capabilityId),
        timeoutMs,
        keyStrategy,
        keyMaxAttempts,
        now,
        now,
      ],
    );
    appendCapabilityEvent({
      capabilityId,
      providerId: id,
      label: name,
      kind: 'provider_created',
      detail: preset.id,
      actor: context.actor,
      now,
    });
    return requireProvider(id);
  });
}

/** What {@link updateProvider} accepts; every field is optional. */
export interface ProviderPatch {
  name?: unknown;
  baseUrl?: unknown;
  /** Merged over the stored parameters, then validated against the preset as a whole. */
  params?: unknown;
  timeoutMs?: unknown;
  keyStrategy?: unknown;
  keyMaxAttempts?: unknown;
  enabled?: unknown;
  /** Target 0-based index inside the capability; the others shift to make room. */
  position?: unknown;
}

interface ProviderChanges {
  sql: string[];
  params: (string | number)[];
  /** Field names, for the `provider_updated` event. */
  changed: string[];
  /** The endpoint or its parameters changed, so earlier test results no longer apply. */
  isEndpointChanged: boolean;
}

function addChange(
  changes: ProviderChanges,
  field: { column: string; name: string },
  value: string | number,
): void {
  changes.sql.push(`${field.column} = ?`);
  changes.params.push(value);
  changes.changed.push(field.name);
}

function mergeParams(
  current: CapabilityProviderRow,
  preset: ProviderPreset | undefined,
  patchParams: unknown,
): string | null {
  if (patchParams === null || typeof patchParams !== 'object' || Array.isArray(patchParams)) {
    throw new ProviderValidationError('params must be an object', 'params');
  }
  if (!preset) {
    throw new ProviderValidationError(
      'the preset of this upstream is no longer supported',
      'preset',
    );
  }
  const merged = normalizePresetParams(preset, {
    ...parseProviderParams(current),
    ...(patchParams as Record<string, unknown>),
  });
  const next = JSON.stringify(merged);
  return next === current.params_json ? null : next;
}

/** The columns a patch really changes; a value equal to the stored one is not a change. */
function collectProviderChanges(
  current: CapabilityProviderRow,
  patch: ProviderPatch,
): ProviderChanges {
  const changes: ProviderChanges = { sql: [], params: [], changed: [], isEndpointChanged: false };
  if (patch.name !== undefined) {
    const name = normalizeProviderName(patch.name);
    if (name !== current.name) {
      assertNameFree(current.capability_id, name, current.id);
      addChange(changes, { column: 'name', name: 'name' }, name);
    }
  }
  if (patch.baseUrl !== undefined) {
    const baseUrl = normalizeProviderBaseUrl(patch.baseUrl);
    if (baseUrl !== current.base_url) {
      addChange(changes, { column: 'base_url', name: 'baseUrl' }, baseUrl);
      changes.isEndpointChanged = true;
    }
  }
  if (patch.params !== undefined) {
    const next = mergeParams(current, getPreset(current.preset), patch.params);
    if (next !== null) {
      addChange(changes, { column: 'params_json', name: 'params' }, next);
      changes.isEndpointChanged = true;
    }
  }
  collectPoolSettingChanges(current, patch, changes);
  return changes;
}

function collectPoolSettingChanges(
  current: CapabilityProviderRow,
  patch: ProviderPatch,
  changes: ProviderChanges,
): void {
  const timeoutMs = normalizeProviderTimeout(patch.timeoutMs);
  if (timeoutMs !== undefined && timeoutMs !== Number(current.timeout_ms)) {
    addChange(changes, { column: 'timeout_ms', name: 'timeoutMs' }, timeoutMs);
  }
  const keyStrategy = normalizeKeyStrategyName(patch.keyStrategy);
  if (keyStrategy !== undefined && keyStrategy !== current.key_strategy) {
    addChange(changes, { column: 'key_strategy', name: 'keyStrategy' }, keyStrategy);
  }
  const keyMaxAttempts = normalizeKeyMaxAttempts(patch.keyMaxAttempts);
  if (keyMaxAttempts !== undefined && keyMaxAttempts !== Number(current.key_max_attempts)) {
    addChange(changes, { column: 'key_max_attempts', name: 'keyMaxAttempts' }, keyMaxAttempts);
  }
  const isEnabled = normalizeEnabledFlag(patch.enabled);
  if (isEnabled !== undefined && isEnabled !== (Number(current.enabled) === 1)) {
    const name = isEnabled ? 'enabled' : 'disabled';
    addChange(changes, { column: 'enabled', name }, isEnabled ? 1 : 0);
  }
}

/** Test results describe one endpoint: after it changes they would only mislead. */
const CLEAR_TEST_COLUMNS =
  'last_test_outcome = NULL, last_test_at = NULL, last_test_latency_ms = NULL, ' +
  'last_test_reason = NULL, last_live_ok = NULL, last_live_at = NULL';

/** Renumber a capability's upstreams 0..n-1 in the given order; unchanged rows are skipped. */
function renumberProviders(orderedIds: readonly string[]): void {
  orderedIds.forEach((providerId, index) => {
    execute('UPDATE capability_providers SET position = ? WHERE id = ? AND position != ?', [
      index,
      providerId,
      index,
    ]);
  });
}

/**
 * Move one upstream to index `target` inside its capability; the others shift to make room
 * and positions stay dense whatever was deleted before.
 */
function moveProvider(current: CapabilityProviderRow, target: number): void {
  const ordered = listProviders(current.capability_id)
    .map((row) => row.id)
    .filter((providerId) => providerId !== current.id);
  ordered.splice(Math.min(target, ordered.length), 0, current.id);
  renumberProviders(ordered);
}

/**
 * Patch one upstream. A patch that changes nothing writes nothing and logs nothing.
 *
 * @throws CapabilityNotFoundError when the upstream does not exist.
 * @throws ProviderValidationError for a malformed field.
 * @throws CapabilityConflictError when the new name is taken inside the capability.
 */
export function updateProvider(
  id: string,
  patch: ProviderPatch,
  context: CapabilityActionContext = DEFAULT_CONTEXT,
): CapabilityProviderRow {
  const now = context.now ?? Date.now();
  return withTransaction(() => {
    const current = requireProvider(id);
    const changes = collectProviderChanges(current, patch);
    const position = normalizePosition(patch.position);
    const isMoved = position !== undefined && position !== Number(current.position);
    if (changes.sql.length === 0 && !isMoved) return current;
    if (changes.sql.length > 0) {
      const reset = changes.isEndpointChanged ? `, ${CLEAR_TEST_COLUMNS}` : '';
      execute(
        `UPDATE capability_providers SET ${changes.sql.join(', ')}${reset}, updated_at = ?
          WHERE id = ?`,
        [...changes.params, now, id],
      );
    }
    if (isMoved) {
      moveProvider(current, position);
      changes.changed.push('position');
    }
    appendCapabilityEvent({
      capabilityId: current.capability_id,
      providerId: id,
      label: current.name,
      kind: 'provider_updated',
      detail: changes.changed.join(', '),
      actor: context.actor,
      now,
    });
    return requireProvider(id);
  });
}

/** What deleting an upstream takes with it; the confirmation dialog shows both numbers. */
export interface ProviderDeletionImpact {
  credentialsRemoved: number;
  jobsCancelled: number;
}

function countLiveJobs(providerId: string): number {
  const row = queryOne<{ total: number }>(
    `SELECT COUNT(*) AS total FROM media_jobs
      WHERE provider_id = ? AND status IN ('queued', 'running')`,
    [providerId],
  );
  return row ? Number(row.total) : 0;
}

/**
 * What {@link deleteProvider} would do right now, without doing it.
 *
 * @throws CapabilityNotFoundError when the upstream does not exist.
 */
export function previewProviderDeletion(id: string): ProviderDeletionImpact {
  requireProvider(id);
  return { credentialsRemoved: countCredentials(id), jobsCancelled: countLiveJobs(id) };
}

/**
 * Delete an upstream together with its credentials and egress binding.
 *
 * In-flight jobs are marked `cancelled` first (no error code: nothing went wrong, the
 * administrator removed their upstream); terminal jobs and past events are kept.
 *
 * @throws CapabilityNotFoundError when the upstream does not exist.
 */
export function deleteProvider(
  id: string,
  context: CapabilityActionContext = DEFAULT_CONTEXT,
): ProviderDeletionImpact {
  const now = context.now ?? Date.now();
  return withTransaction(() => {
    const row = requireProvider(id);
    const jobsCancelled = execute(
      `UPDATE media_jobs
          SET status = 'cancelled', phase = NULL, error_code = NULL, next_poll_at = NULL,
              finished_at = ?, updated_at = ?
        WHERE provider_id = ? AND status IN ('queued', 'running')`,
      [now, now, id],
    ).changes;
    execute('DELETE FROM capability_provider_egress_airports WHERE provider_id = ?', [id]);
    execute('DELETE FROM capability_provider_egress WHERE provider_id = ?', [id]);
    const credentialsRemoved = execute(
      'DELETE FROM capability_credentials WHERE provider_id = ?',
      [id],
    ).changes;
    execute('DELETE FROM capability_providers WHERE id = ?', [id]);
    renumberProviders(listProviders(row.capability_id).map((sibling) => sibling.id));
    appendCapabilityEvent({
      capabilityId: row.capability_id,
      providerId: id,
      label: row.name,
      kind: 'provider_removed',
      detail: `${credentialsRemoved} credentials removed, ${jobsCancelled} jobs cancelled`,
      actor: context.actor,
      now,
    });
    return { credentialsRemoved, jobsCancelled };
  });
}

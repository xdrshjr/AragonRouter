/**
 * Bulk actions over an upstream's credential pool (spec §5.11).
 *
 * The target is either explicit `ids` or a `scope` (a status filter). A destructive action
 * over a `scope` must carry the count the administrator confirmed, and the server recounts:
 * if the pool changed since, nothing is touched and the caller learns the real number.
 * This is the same safety pattern as the text pool's "clear failed keys".
 */

import { execute, withTransaction } from '@/lib/db';
import {
  BULK_IDS_MAX,
  PROBE_BATCH_IDS_MAX,
  PROBE_CONCURRENCY_DEFAULT,
} from '@/lib/provider-credentials/validation';
import {
  CapabilityNotFoundError,
  CapabilityScopeChangedError,
  ProbeThrottledError,
  ProviderValidationError,
} from '../errors';
import { requireProvider } from '../providers/repository';
import type { CapabilityProviderRow } from '../types';
import { resetCapabilityHealth } from './booking';
import { appendCapabilityEvent } from './events';
import type { CapabilityActionContext } from './events';
import { probeCredential } from './probe';
import {
  isCapabilityCredentialStatus,
  listCredentialIdsByStatus,
  listCredentialsByIds,
  CAPABILITY_CREDENTIAL_STATUSES,
} from './repository';

export const BULK_CREDENTIAL_ACTIONS = ['enable', 'disable', 'delete', 'reset', 'test'] as const;
/** One of {@link BULK_CREDENTIAL_ACTIONS}. */
export type BulkCredentialAction = (typeof BULK_CREDENTIAL_ACTIONS)[number];

/** Actions that cannot be undone: over a `scope` they need a confirmed `expectedCount`. */
const DESTRUCTIVE_ACTIONS: ReadonlySet<BulkCredentialAction> = new Set(['delete']);
const ID_MAX_LENGTH = 64;

/** The wire body of a bulk request: an action, and exactly one of `ids` or `scope`. */
export interface BulkCredentialRequest {
  action?: unknown;
  ids?: unknown;
  scope?: unknown;
  expectedCount?: unknown;
}

/** What a bulk action did, in credentials. */
export interface BulkCredentialResult {
  /** Credentials the action really changed (or, for `test`, finished testing). */
  affected: number;
  /** Requested credentials left alone: missing, already in the target state, or throttled. */
  skipped: number;
}

/** The context of a bulk action; the seams are only for probes (`test`). */
export interface BulkCredentialContext extends CapabilityActionContext {
  fetchImpl?: typeof fetch;
  signal?: AbortSignal;
}

const DEFAULT_CONTEXT: BulkCredentialContext = { actor: 'system:unknown' };

function parseAction(value: unknown): BulkCredentialAction {
  if (typeof value === 'string' && (BULK_CREDENTIAL_ACTIONS as readonly string[]).includes(value)) {
    return value as BulkCredentialAction;
  }
  throw new ProviderValidationError(
    `action must be one of ${BULK_CREDENTIAL_ACTIONS.join(', ')}`,
    'action',
  );
}

function parseIds(value: unknown): string[] {
  if (!Array.isArray(value) || value.length === 0) {
    throw new ProviderValidationError('ids must be a non-empty array', 'ids');
  }
  if (value.length > BULK_IDS_MAX) {
    throw new ProviderValidationError(`ids must contain at most ${BULK_IDS_MAX} entries`, 'ids');
  }
  const ids = new Set<string>();
  for (const entry of value) {
    if (typeof entry !== 'string' || entry.length === 0 || entry.length > ID_MAX_LENGTH) {
      throw new ProviderValidationError('ids must be non-empty strings', 'ids');
    }
    ids.add(entry);
  }
  return [...ids];
}

function parseExpectedCount(value: unknown): number | undefined {
  if (value === undefined) return undefined;
  if (typeof value !== 'number' || !Number.isInteger(value) || value < 0) {
    throw new ProviderValidationError(
      'expectedCount must be a non-negative integer',
      'expectedCount',
    );
  }
  return value;
}

function parseScopeStatus(scope: unknown): (typeof CAPABILITY_CREDENTIAL_STATUSES)[number] {
  const isObject = scope !== null && typeof scope === 'object';
  const status = isObject ? (scope as { status?: unknown }).status : undefined;
  if (!isCapabilityCredentialStatus(status)) {
    throw new ProviderValidationError(
      `scope.status must be one of ${CAPABILITY_CREDENTIAL_STATUSES.join(', ')}`,
      'scope',
    );
  }
  return status;
}

/**
 * The ids a request addresses. A `scope` is recounted now: a destructive one must match the
 * count the administrator confirmed, any other one only if a count was given.
 */
function resolveTargets(
  providerId: string,
  request: BulkCredentialRequest,
  action: BulkCredentialAction,
  now: number,
): string[] {
  const hasIds = request.ids !== undefined && request.ids !== null;
  const hasScope = request.scope !== undefined && request.scope !== null;
  if (hasIds === hasScope) {
    throw new ProviderValidationError('provide exactly one of ids or scope', 'ids');
  }
  const expected = parseExpectedCount(request.expectedCount);
  if (hasIds) {
    if (expected !== undefined) {
      throw new ProviderValidationError(
        'expectedCount is only accepted with scope',
        'expectedCount',
      );
    }
    return parseIds(request.ids);
  }
  if (expected === undefined && DESTRUCTIVE_ACTIONS.has(action)) {
    throw new ProviderValidationError('expectedCount is required with scope', 'expectedCount');
  }
  const ids = listCredentialIdsByStatus(providerId, parseScopeStatus(request.scope), now);
  if (expected !== undefined && ids.length !== expected) {
    throw new CapabilityScopeChangedError(ids.length);
  }
  return ids;
}

function markers(count: number): string {
  return Array.from({ length: count }, () => '?').join(', ');
}

type Mutation = (providerId: string, ids: readonly string[], now: number) => number;

/** The four writing actions as a lookup table, not a `switch`. */
const MUTATIONS: Readonly<Record<Exclude<BulkCredentialAction, 'test'>, Mutation>> = {
  enable: (providerId, ids, now) => setEnabled(providerId, ids, now, true),
  disable: (providerId, ids, now) => setEnabled(providerId, ids, now, false),
  reset: (_providerId, ids, now) => resetCapabilityHealth(ids, now),
  delete: (providerId, ids) =>
    execute(
      `DELETE FROM capability_credentials WHERE provider_id = ? AND id IN (${markers(ids.length)})`,
      [providerId, ...ids],
    ).changes,
};

/** Only rows that are not already in the target state count as changed. */
function setEnabled(
  providerId: string,
  ids: readonly string[],
  now: number,
  isEnabled: boolean,
): number {
  const flag = isEnabled ? 1 : 0;
  return execute(
    `UPDATE capability_credentials SET enabled = ?, updated_at = ?
      WHERE provider_id = ? AND enabled != ? AND id IN (${markers(ids.length)})`,
    [flag, now, providerId, flag, ...ids],
  ).changes;
}

const SUMMARY_VERBS: Readonly<Record<Exclude<BulkCredentialAction, 'test'>, string>> = {
  enable: 'enabled',
  disable: 'disabled',
  reset: 'reset health of',
  delete: 'deleted',
};

/** One summary event per bulk action; a delete also leaves one event per removed key. */
function recordBulkEvents(input: {
  provider: CapabilityProviderRow;
  action: Exclude<BulkCredentialAction, 'test'>;
  affected: number;
  removed: Array<{ id: string; label: string }>;
  context: BulkCredentialContext;
  now: number;
}): void {
  const { provider, action, context, now } = input;
  const kind = action === 'delete' ? 'credential_removed' : 'credential_updated';
  for (const row of input.removed) {
    appendCapabilityEvent({
      capabilityId: provider.capability_id,
      providerId: provider.id,
      credentialId: row.id,
      label: row.label,
      kind,
      actor: context.actor,
      now,
    });
  }
  const noun = input.affected === 1 ? 'credential' : 'credentials';
  appendCapabilityEvent({
    capabilityId: provider.capability_id,
    providerId: provider.id,
    label: `${input.affected} keys`,
    kind,
    detail: `${SUMMARY_VERBS[action]} ${input.affected} ${noun}`,
    actor: context.actor,
    now,
  });
}

function applyMutation(
  provider: CapabilityProviderRow,
  action: Exclude<BulkCredentialAction, 'test'>,
  ids: readonly string[],
  context: BulkCredentialContext,
  now: number,
): BulkCredentialResult {
  return withTransaction(() => {
    const present = listCredentialsByIds(provider.id, ids);
    const targets = ids.filter((id) => present.has(id));
    if (targets.length === 0) return { affected: 0, skipped: ids.length };
    const affected = MUTATIONS[action](provider.id, targets, now);
    if (affected > 0) {
      const removed =
        action === 'delete'
          ? targets.map((id) => ({ id, label: present.get(id)?.label ?? '' }))
          : [];
      recordBulkEvents({ provider, action, affected, removed, context, now });
    }
    return { affected, skipped: ids.length - affected };
  });
}

/** Run `worker` over `items` with at most `limit` in flight. */
async function runLimited<T>(
  items: readonly T[],
  limit: number,
  worker: (item: T) => Promise<void>,
): Promise<void> {
  let next = 0;
  const lane = async (): Promise<void> => {
    while (next < items.length) {
      const item = items[next] as T;
      next += 1;
      await worker(item);
    }
  };
  await Promise.all(Array.from({ length: Math.min(limit, items.length) }, lane));
}

/**
 * Probe many credentials, a few at a time. A credential that was checked a moment ago or
 * vanished meanwhile is skipped rather than failing the batch.
 */
async function testMany(
  providerId: string,
  ids: readonly string[],
  context: BulkCredentialContext,
): Promise<BulkCredentialResult> {
  if (ids.length > PROBE_BATCH_IDS_MAX) {
    throw new ProviderValidationError(
      `a test batch may name at most ${PROBE_BATCH_IDS_MAX} credentials`,
      'ids',
    );
  }
  const present = listCredentialsByIds(providerId, ids);
  let tested = 0;
  await runLimited(
    ids.filter((id) => present.has(id)),
    PROBE_CONCURRENCY_DEFAULT,
    async (id) => {
      try {
        await probeCredential(id, {
          now: context.now,
          fetchImpl: context.fetchImpl,
          signal: context.signal,
          actor: context.actor,
        });
        tested += 1;
      } catch (error) {
        const isSkippable =
          error instanceof ProbeThrottledError || error instanceof CapabilityNotFoundError;
        if (!isSkippable) throw error;
      }
    },
  );
  return { affected: tested, skipped: ids.length - tested };
}

/**
 * Apply one action to many credentials of an upstream.
 *
 * @throws CapabilityNotFoundError when the upstream does not exist.
 * @throws ProviderValidationError for a malformed request (or a test batch over 25).
 * @throws CapabilityScopeChangedError when a `scope` no longer matches `expectedCount`.
 */
export async function bulkCredentialAction(
  providerId: string,
  request: BulkCredentialRequest,
  context: BulkCredentialContext = DEFAULT_CONTEXT,
): Promise<BulkCredentialResult> {
  const action = parseAction(request.action);
  const provider = requireProvider(providerId);
  const now = context.now ?? Date.now();
  const ids = resolveTargets(providerId, request, action, now);
  if (ids.length === 0) return { affected: 0, skipped: 0 };
  if (action === 'test') return testMany(providerId, ids, context);
  return applyMutation(provider, action, ids, context, now);
}

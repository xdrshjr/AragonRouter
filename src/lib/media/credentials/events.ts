/**
 * The audit / troubleshooting timeline of the capability plane (spec §5.11, §8.7).
 *
 * Events are a side channel: `appendCapabilityEvent` never throws, because the caller has
 * already changed the books and must not be told that the diary failed. There is no foreign
 * key on purpose: deleting an upstream or a credential keeps its history as evidence until
 * the retention prune removes it.
 */

import { newId } from '@/lib/crypto';
import { execute, queryAll } from '@/lib/db';
import { scrubKeyShaped } from '@/lib/provider-credentials/events';
import {
  EVENTS_LIST_LIMIT_DEFAULT,
  EVENTS_LIST_LIMIT_MAX,
  EVENTS_PER_PROVIDER_MAX,
  EVENTS_RETENTION_DAYS,
  EVENT_DETAIL_MAX,
} from '@/lib/provider-credentials/validation';
import { redactSecrets } from '@/lib/upstream';
import { ProviderValidationError } from '../errors';

export const CAPABILITY_EVENT_KINDS = [
  'health_changed',
  'credential_added',
  'credential_updated',
  'credential_removed',
  'credential_tested',
  'provider_created',
  'provider_updated',
  'provider_removed',
  'provider_tested',
  'capability_toggled',
  'grant_changed',
  'quota_changed',
  'alert_sent',
  'alert_failed',
] as const;

/** One of {@link CAPABILITY_EVENT_KINDS}. */
export type CapabilityEventKind = (typeof CAPABILITY_EVENT_KINDS)[number];

/** Who is acting; recorded on the timeline. Routes pass `user:<id>`. */
export interface CapabilityActionContext {
  actor: string;
  /** Clock override for the event timestamps (tests). */
  now?: number;
}

/** Actors that are the gateway's own subsystems rather than a person. */
export const CAPABILITY_SYSTEM_ACTORS = {
  traffic: 'system:traffic',
  probe: 'system:probe',
  scheduler: 'system:scheduler',
  alerts: 'system:alerts',
} as const;

/** Prune once per this many writes: invisible per call, often enough to stay bounded. */
export const EVENT_PRUNE_EVERY_WRITES = 200;
const DAY_MS = 24 * 60 * 60 * 1000;
const LABEL_MAX = 64;

/** One event to append; only `capabilityId`, `kind` and `actor` are mandatory. */
export interface NewCapabilityEvent {
  capabilityId: string;
  /** `''` (the default) marks a capability-level event with no upstream to hang on. */
  providerId?: string;
  /** `''` (the default) marks an upstream-level event. */
  credentialId?: string;
  label?: string;
  kind: CapabilityEventKind;
  fromHealth?: string | null;
  toHealth?: string | null;
  status?: number | null;
  detail?: string | null;
  actor: string;
  /** Secrets that must not survive in `detail`; key-shaped tokens are always scrubbed. */
  secrets?: Array<string | null | undefined>;
  now?: number;
}

interface EventState {
  writes: number;
}

const STATE_KEY = Symbol.for('aragon.capabilityEventState');

/** Process-wide write counter; `globalThis` so duplicated bundles share one. */
function eventState(): EventState {
  const holder = globalThis as unknown as Record<symbol, EventState | undefined>;
  let state = holder[STATE_KEY];
  if (!state) {
    state = { writes: 0 };
    holder[STATE_KEY] = state;
  }
  return state;
}

function cleanDetail(
  detail: string | null | undefined,
  secrets: NewCapabilityEvent['secrets'],
): string | null {
  if (!detail) return null;
  const scrubbed = scrubKeyShaped(redactSecrets(detail, secrets ?? []));
  return scrubbed.replace(/\s+/g, ' ').trim().slice(0, EVENT_DETAIL_MAX) || null;
}

/**
 * Append one event to the timeline. A failed write only warns: the caller's own change has
 * already happened and must not be reported as failed because the diary could not be kept.
 */
export function appendCapabilityEvent(event: NewCapabilityEvent): void {
  try {
    const now = event.now ?? Date.now();
    const providerId = event.providerId ?? '';
    execute(
      `INSERT INTO capability_events
         (id, capability_id, provider_id, credential_id, label, kind, from_health, to_health,
          status, detail, actor, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [
        newId(),
        event.capabilityId,
        providerId,
        event.credentialId ?? '',
        (event.label ?? '').slice(0, LABEL_MAX),
        event.kind,
        event.fromHealth ?? null,
        event.toHealth ?? null,
        event.status ?? null,
        cleanDetail(event.detail, event.secrets),
        event.actor,
        now,
      ],
    );
    const state = eventState();
    state.writes += 1;
    if (state.writes % EVENT_PRUNE_EVERY_WRITES === 0) {
      pruneCapabilityEvents({ providerId, capabilityId: event.capabilityId }, now);
    }
  } catch (error) {
    console.warn('[capability-events] unable to record an event:', error);
  }
}

/** The slice of the timeline one prune looks at. */
export interface EventPruneScope {
  providerId: string;
  capabilityId: string;
}

/**
 * Drop events older than the retention window, then keep only the newest
 * {@link EVENTS_PER_PROVIDER_MAX} of the scope. Returns how many rows went.
 */
export function pruneCapabilityEvents(scope: EventPruneScope, now: number = Date.now()): number {
  const aged = execute(
    'DELETE FROM capability_events WHERE provider_id = ? AND capability_id = ? AND created_at < ?',
    [scope.providerId, scope.capabilityId, now - EVENTS_RETENTION_DAYS * DAY_MS],
  );
  const excess = execute(
    `DELETE FROM capability_events WHERE id IN (
       SELECT id FROM capability_events WHERE provider_id = ? AND capability_id = ?
        ORDER BY created_at DESC, id DESC LIMIT -1 OFFSET ?)`,
    [scope.providerId, scope.capabilityId, EVENTS_PER_PROVIDER_MAX],
  );
  return aged.changes + excess.changes;
}

/**
 * Apply the retention rules to every scope that holds events, the scopes of a deleted upstream
 * and of one nothing writes to any more included. The prune on write only visits the scope it
 * just wrote, so without this sweep those scopes would keep their rows for ever.
 *
 * @returns how many rows went in all.
 */
export function pruneAllCapabilityEvents(now: number = Date.now()): number {
  const scopes = queryAll<{ provider_id: string; capability_id: string }>(
    'SELECT DISTINCT provider_id, capability_id FROM capability_events',
  );
  let removed = 0;
  for (const scope of scopes) {
    removed += pruneCapabilityEvents(
      { providerId: scope.provider_id, capabilityId: scope.capability_id },
      now,
    );
  }
  return removed;
}

/* ------------------------------------------------------------------ reading */

export interface ListCapabilityEventsOptions {
  providerId?: string;
  capabilityId?: string;
  credentialId?: string;
  kind?: string | null;
  limit?: number | string | null;
  cursor?: string | null;
}

/** One timeline row as the console reads it. */
export interface CapabilityEventPublic {
  id: string;
  capabilityId: string;
  providerId: string;
  credentialId: string;
  label: string;
  kind: CapabilityEventKind;
  fromHealth: string | null;
  toHealth: string | null;
  status: number | null;
  detail: string | null;
  actor: string;
  createdAt: string;
}

/** A page of the timeline; `nextCursor` is `null` on the last page. */
export interface ListCapabilityEventsResult {
  data: CapabilityEventPublic[];
  nextCursor: string | null;
}

interface EventRow {
  id: string;
  capability_id: string;
  provider_id: string;
  credential_id: string;
  label: string;
  kind: CapabilityEventKind;
  from_health: string | null;
  to_health: string | null;
  status: number | null;
  detail: string | null;
  actor: string;
  created_at: number;
}

function toEventPublic(row: EventRow): CapabilityEventPublic {
  return {
    id: row.id,
    capabilityId: row.capability_id,
    providerId: row.provider_id,
    credentialId: row.credential_id,
    label: row.label,
    kind: row.kind,
    fromHealth: row.from_health,
    toHealth: row.to_health,
    status: row.status === null ? null : Number(row.status),
    detail: row.detail,
    actor: row.actor,
    createdAt: new Date(Number(row.created_at)).toISOString(),
  };
}

function parseEventLimit(value: ListCapabilityEventsOptions['limit']): number {
  if (value === undefined || value === null || value === '') return EVENTS_LIST_LIMIT_DEFAULT;
  const parsed = typeof value === 'number' ? value : Number(value);
  if (!Number.isInteger(parsed) || parsed < 1 || parsed > EVENTS_LIST_LIMIT_MAX) {
    throw new ProviderValidationError(
      `limit must be an integer between 1 and ${EVENTS_LIST_LIMIT_MAX}`,
      'limit',
    );
  }
  return parsed;
}

function encodeEventCursor(row: EventRow): string {
  return Buffer.from(JSON.stringify([Number(row.created_at), row.id]), 'utf8').toString(
    'base64url',
  );
}

function decodeEventCursor(cursor: string): { at: number; id: string } {
  let parsed: unknown = null;
  try {
    parsed = JSON.parse(Buffer.from(cursor, 'base64url').toString('utf8'));
  } catch {
    // Not base64url / not JSON: reported below as one validation error.
  }
  if (Array.isArray(parsed) && Number.isInteger(parsed[0]) && typeof parsed[1] === 'string') {
    return { at: parsed[0] as number, id: parsed[1] };
  }
  throw new ProviderValidationError('cursor is not valid', 'cursor');
}

interface EventFilter {
  sql: string[];
  params: (string | number)[];
}

function buildEventFilter(options: ListCapabilityEventsOptions): EventFilter {
  const filter: EventFilter = { sql: [], params: [] };
  const equals: Array<[string, string | undefined]> = [
    ['provider_id', options.providerId],
    ['capability_id', options.capabilityId],
    ['credential_id', options.credentialId],
  ];
  for (const [column, value] of equals) {
    if (value === undefined) continue;
    filter.sql.push(`${column} = ?`);
    filter.params.push(value);
  }
  if (options.kind) {
    if (!(CAPABILITY_EVENT_KINDS as readonly string[]).includes(options.kind)) {
      throw new ProviderValidationError(
        `kind must be one of ${CAPABILITY_EVENT_KINDS.join(', ')}`,
        'kind',
      );
    }
    filter.sql.push('kind = ?');
    filter.params.push(options.kind);
  }
  if (options.cursor) {
    const cursor = decodeEventCursor(options.cursor);
    filter.sql.push('(created_at < ? OR (created_at = ? AND id < ?))');
    filter.params.push(cursor.at, cursor.at, cursor.id);
  }
  return filter;
}

/**
 * Newest-first page of the timeline of an upstream, a credential or a whole capability.
 *
 * @throws ProviderValidationError for a bad `limit`, `kind` or `cursor`.
 */
export function listCapabilityEvents(
  options: ListCapabilityEventsOptions = {},
): ListCapabilityEventsResult {
  const limit = parseEventLimit(options.limit);
  const filter = buildEventFilter(options);
  const where = filter.sql.length > 0 ? `WHERE ${filter.sql.join(' AND ')}` : '';
  const rows = queryAll<EventRow>(
    `SELECT * FROM capability_events ${where} ORDER BY created_at DESC, id DESC LIMIT ?`,
    [...filter.params, limit + 1],
  );
  const page = rows.slice(0, limit);
  const last = page[page.length - 1];
  return {
    data: page.map(toEventPublic),
    nextCursor: rows.length > limit && last ? encodeEventCursor(last) : null,
  };
}

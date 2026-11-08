import { newId } from '@/lib/crypto';
import { execute, queryAll } from '@/lib/db';
import type { CredentialEvent, CredentialEventKind, CredentialHealth } from '@/lib/types';
import { redactSecrets } from '@/lib/upstream';
import {
  CredentialValidationError,
  EVENTS_LIST_LIMIT_DEFAULT,
  EVENTS_LIST_LIMIT_MAX,
  EVENTS_PER_PROVIDER_MAX,
  EVENTS_RETENTION_DAYS,
  EVENT_DETAIL_MAX,
  EVENT_FLAP_MAX,
  EVENT_FLAP_WINDOW_MS,
} from './validation';

export const EVENT_KINDS: readonly CredentialEventKind[] = [
  'created',
  'imported',
  'updated',
  'key_replaced',
  'enabled',
  'disabled',
  'deleted',
  'health_changed',
  'reset_health',
  'made_primary',
  'auto_disabled',
  'restored',
  'alert_sent',
  'alert_failed',
];

/** Who caused an event: an admin, or one of the gateway's own subsystems. */
export type EventActor = string;

export const SYSTEM_ACTORS = {
  traffic: 'system:traffic',
  probe: 'system:probe',
  patrol: 'system:patrol',
  import: 'system:import',
  alerts: 'system:alerts',
} as const;

/** Prune once per this many writes: cheap enough to be invisible, often enough to bound. */
const PRUNE_EVERY_WRITES = 200;
const DAY_MS = 24 * 60 * 60 * 1000;
const KEY_SHAPED = /\b(?:sk|pk|rk|key)[-_][A-Za-z0-9_-]{16,}/gi;

export interface NewCredentialEvent {
  providerId: string;
  credentialId: string;
  label: string;
  kind: CredentialEventKind;
  fromHealth?: CredentialHealth | null;
  toHealth?: CredentialHealth | null;
  status?: number | null;
  detail?: string | null;
  actor: EventActor;
  /** Keys that must not survive in `detail`; key-shaped tokens are always scrubbed. */
  secrets?: Array<string | null | undefined>;
  now?: number;
}

interface EventState {
  writes: number;
  /** Dropped `health_changed` events per credential since the last one that was written. */
  suppressed: Map<string, number>;
}

const STATE_KEY = Symbol.for('aragon.credentialEventState');

/** Process-wide counters; `globalThis` so duplicated bundles share one. */
function eventState(): EventState {
  const holder = globalThis as unknown as Record<symbol, EventState | undefined>;
  let state = holder[STATE_KEY];
  if (!state) {
    state = { writes: 0, suppressed: new Map() };
    holder[STATE_KEY] = state;
  }
  return state;
}

/** Replace anything shaped like an API key (`sk-...`, `key_...`) and bearer tokens. */
export function scrubKeyShaped(text: string): string {
  return redactSecrets(text, []).replace(KEY_SHAPED, '[redacted]');
}

function cleanDetail(detail: string | null | undefined, secrets: NewCredentialEvent['secrets']) {
  if (!detail) return null;
  const scrubbed = redactSecrets(detail, secrets ?? []).replace(KEY_SHAPED, '[redacted]');
  return scrubbed.replace(/\s+/g, ' ').trim().slice(0, EVENT_DETAIL_MAX) || null;
}

function recentHealthChanges(credentialId: string, now: number): number {
  const rows = queryAll<{ total: number }>(
    `SELECT COUNT(*) AS total FROM credential_events
      WHERE credential_id = ? AND kind = 'health_changed' AND created_at > ?`,
    [credentialId, now - EVENT_FLAP_WINDOW_MS],
  );
  return rows[0] ? Number(rows[0].total) : 0;
}

/**
 * Flapping guard: a key that flips between `ok` and `rate_limited` on every request must
 * not turn the hot path into one INSERT per request. Returns the text to append to the
 * next written event (`(+N suppressed)`), `null` to write as is, or `false` to drop.
 */
function flapDecision(event: NewCredentialEvent, now: number): string | null | false {
  if (event.kind !== 'health_changed') return null;
  const state = eventState();
  if (recentHealthChanges(event.credentialId, now) >= EVENT_FLAP_MAX) {
    state.suppressed.set(event.credentialId, (state.suppressed.get(event.credentialId) ?? 0) + 1);
    return false;
  }
  const dropped = state.suppressed.get(event.credentialId) ?? 0;
  if (dropped === 0) return null;
  state.suppressed.delete(event.credentialId);
  return ` (+${dropped} suppressed)`;
}

/**
 * Append one event to the timeline.
 *
 * Events are a side channel for auditing, so a failure here is logged and swallowed: the
 * caller already changed the credential and must not be told that the books failed.
 */
export function appendCredentialEvent(event: NewCredentialEvent): void {
  try {
    const now = event.now ?? Date.now();
    const suffix = flapDecision(event, now);
    if (suffix === false) return;
    const detail = cleanDetail(event.detail, event.secrets);
    const stored = suffix ? `${detail ?? ''}${suffix}`.trim() : detail;
    execute(
      `INSERT INTO credential_events
         (id, provider_id, credential_id, label, kind, from_health, to_health, status,
          detail, actor, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [
        newId(),
        event.providerId,
        event.credentialId,
        event.label.slice(0, 64),
        event.kind,
        event.fromHealth ?? null,
        event.toHealth ?? null,
        event.status ?? null,
        stored,
        event.actor,
        now,
      ],
    );
    const state = eventState();
    state.writes += 1;
    if (state.writes % PRUNE_EVERY_WRITES === 0) pruneCredentialEvents(event.providerId, now);
  } catch (error) {
    console.warn('[credential-events] unable to record an event:', error);
  }
}

/** Drop events older than the retention window, then keep only the newest N. */
export function pruneCredentialEvents(providerId: string, now: number = Date.now()): number {
  const aged = execute('DELETE FROM credential_events WHERE provider_id = ? AND created_at < ?', [
    providerId,
    now - EVENTS_RETENTION_DAYS * DAY_MS,
  ]);
  const excess = execute(
    `DELETE FROM credential_events WHERE provider_id = ? AND id IN (
       SELECT id FROM credential_events WHERE provider_id = ?
        ORDER BY created_at DESC, id DESC LIMIT -1 OFFSET ?)`,
    [providerId, providerId, EVENTS_PER_PROVIDER_MAX],
  );
  return aged.changes + excess.changes;
}

/* ------------------------------------------------------------------ reading */

export interface EventScope {
  providerId: string;
  /** Omit for the whole pool's timeline. */
  credentialId?: string;
}

export interface ListEventsOptions {
  limit?: number | string | null;
  cursor?: string | null;
  kind?: string | null;
}

export interface ListEventsResult {
  data: CredentialEvent[];
  nextCursor: string | null;
}

interface EventRow {
  id: string;
  credential_id: string;
  label: string;
  kind: CredentialEventKind;
  from_health: CredentialHealth | null;
  to_health: CredentialHealth | null;
  status: number | null;
  detail: string | null;
  actor: string;
  created_at: number;
}

function toEvent(row: EventRow): CredentialEvent {
  return {
    id: row.id,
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

function parseEventLimit(value: ListEventsOptions['limit']): number {
  if (value === undefined || value === null || value === '') return EVENTS_LIST_LIMIT_DEFAULT;
  const parsed = typeof value === 'number' ? value : Number(value);
  if (!Number.isInteger(parsed) || parsed < 1 || parsed > EVENTS_LIST_LIMIT_MAX) {
    throw new CredentialValidationError(
      `limit must be an integer between 1 and ${EVENTS_LIST_LIMIT_MAX}`,
    );
  }
  return parsed;
}

function decodeEventCursor(cursor: string): { at: number; id: string } {
  try {
    const parsed: unknown = JSON.parse(Buffer.from(cursor, 'base64url').toString('utf8'));
    if (Array.isArray(parsed) && Number.isInteger(parsed[0]) && typeof parsed[1] === 'string') {
      return { at: parsed[0] as number, id: parsed[1] };
    }
  } catch {
    // fall through to the validation error below
  }
  throw new CredentialValidationError('cursor is not valid');
}

/**
 * Newest-first page of the timeline of one credential or of a whole pool.
 *
 * @throws CredentialValidationError for a bad `limit`, `kind` or `cursor`.
 */
export function listCredentialEvents(
  scope: EventScope,
  options: ListEventsOptions = {},
): ListEventsResult {
  const limit = parseEventLimit(options.limit);
  const conditions = ['provider_id = ?'];
  const params: (string | number)[] = [scope.providerId];
  if (scope.credentialId) {
    conditions.push('credential_id = ?');
    params.push(scope.credentialId);
  }
  if (options.kind) {
    if (!(EVENT_KINDS as readonly string[]).includes(options.kind)) {
      throw new CredentialValidationError(`kind must be one of ${EVENT_KINDS.join(', ')}`);
    }
    conditions.push('kind = ?');
    params.push(options.kind);
  }
  if (options.cursor) {
    const cursor = decodeEventCursor(options.cursor);
    conditions.push('(created_at < ? OR (created_at = ? AND id < ?))');
    params.push(cursor.at, cursor.at, cursor.id);
  }
  const rows = queryAll<EventRow>(
    `SELECT * FROM credential_events WHERE ${conditions.join(' AND ')}
      ORDER BY created_at DESC, id DESC LIMIT ?`,
    [...params, limit + 1],
  );
  const page = rows.slice(0, limit);
  const last = page[page.length - 1];
  const encode = (row: EventRow): string =>
    Buffer.from(JSON.stringify([Number(row.created_at), row.id]), 'utf8').toString('base64url');
  const nextCursor = rows.length > limit && last ? encode(last) : null;
  return { data: page.map(toEvent), nextCursor };
}

/** Hard cap on one CSV export, newest events first. */
export const EVENTS_EXPORT_MAX = 2000;

/**
 * Events for a CSV export: the same scope and `kind` filter as the list, but one bounded
 * page with no cursor. The provider id is always part of the query, so a `credentialId`
 * from another pool matches nothing instead of leaking that pool's timeline.
 */
export function listEventsForExport(
  scope: EventScope,
  options: { kind?: string | null } = {},
): CredentialEvent[] {
  const conditions = ['provider_id = ?'];
  const params: (string | number)[] = [scope.providerId];
  if (scope.credentialId) {
    conditions.push('credential_id = ?');
    params.push(scope.credentialId);
  }
  if (options.kind) {
    if (!(EVENT_KINDS as readonly string[]).includes(options.kind)) {
      throw new CredentialValidationError(`kind must be one of ${EVENT_KINDS.join(', ')}`);
    }
    conditions.push('kind = ?');
    params.push(options.kind);
  }
  const rows = queryAll<EventRow>(
    `SELECT * FROM credential_events WHERE ${conditions.join(' AND ')}
      ORDER BY created_at DESC, id DESC LIMIT ?`,
    [...params, EVENTS_EXPORT_MAX],
  );
  return rows.map(toEvent);
}

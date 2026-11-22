import { newId } from '@/lib/crypto';
import { execute, nullable, queryAll } from '@/lib/db';
import { scrubSecrets } from './redact';
import type { SubscriptionEvent, SubscriptionEventKind } from './types';

const DETAIL_MAX = 500;
const DAY = 86_400_000;
export const EVENT_RETENTION_DAYS = 730;

export interface AppendEventInput {
  userId?: string | null;
  kind: SubscriptionEventKind;
  fromPlan?: string | null;
  toPlan?: string | null;
  periodEnd?: number | null;
  orderId?: string | null;
  /** `system` | `user:<id>` | `admin:<id>` | `zpay`. */
  actor: string;
  detail?: string | null;
}

/** Strip control characters and bound the length: an event detail is audit text, not data. */
function cleanDetail(detail: string | null | undefined): string | null {
  if (!detail) return null;
  // eslint-disable-next-line no-control-regex
  const cleaned = scrubSecrets(detail)
    .replace(/[\u0000-\u001f\u007f]/g, ' ')
    .trim();
  return cleaned.length === 0 ? null : cleaned.slice(0, DETAIL_MAX);
}

/** Append one audit row. Runs inside the caller's transaction when there is one. */
export function appendEvent(input: AppendEventInput, now: number = Date.now()): string {
  const id = newId();
  execute(
    `INSERT INTO subscription_events
       (id, user_id, kind, from_plan, to_plan, period_end, order_id, actor, detail, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    [
      id,
      nullable(input.userId),
      input.kind,
      nullable(input.fromPlan),
      nullable(input.toPlan),
      nullable(input.periodEnd),
      nullable(input.orderId),
      input.actor,
      nullable(cleanDetail(input.detail)),
      Math.trunc(now),
    ],
  );
  return id;
}

interface EventRow {
  id: string;
  user_id: string | null;
  kind: SubscriptionEventKind;
  from_plan: string | null;
  to_plan: string | null;
  period_end: number | null;
  order_id: string | null;
  actor: string;
  detail: string | null;
  created_at: number;
}

function toEvent(row: EventRow): SubscriptionEvent {
  return {
    id: String(row.id),
    userId: row.user_id === null ? null : String(row.user_id),
    kind: row.kind,
    fromPlan: row.from_plan,
    toPlan: row.to_plan,
    periodEnd: row.period_end === null ? null : Number(row.period_end),
    orderId: row.order_id,
    actor: String(row.actor),
    detail: row.detail,
    createdAt: Number(row.created_at),
  };
}

export interface ListEventsFilter {
  kind?: string;
  userId?: string;
  orderId?: string;
  limit?: number;
  /** Opaque cursor from the previous page: `<createdAt>|<id>`. */
  cursor?: string | null;
}

export interface EventPage {
  events: SubscriptionEvent[];
  nextCursor: string | null;
}

function parseCursor(cursor: string | null | undefined): { at: number; id: string } | null {
  if (!cursor) return null;
  const [at, id] = cursor.split('|');
  const parsed = Number(at);
  return Number.isFinite(parsed) && id ? { at: parsed, id } : null;
}

/** Newest first, keyset-paginated; `limit` is clamped to 1..100 (default 50). */
export function listEvents(filter: ListEventsFilter = {}): EventPage {
  const limit = Math.min(100, Math.max(1, Math.trunc(filter.limit ?? 50)));
  const where: string[] = [];
  const params: (string | number)[] = [];
  if (filter.kind) {
    where.push('kind = ?');
    params.push(filter.kind);
  }
  if (filter.userId) {
    where.push('user_id = ?');
    params.push(filter.userId);
  }
  if (filter.orderId) {
    where.push('order_id = ?');
    params.push(filter.orderId);
  }
  const cursor = parseCursor(filter.cursor);
  if (cursor) {
    where.push('(created_at < ? OR (created_at = ? AND id < ?))');
    params.push(cursor.at, cursor.at, cursor.id);
  }
  const clause = where.length > 0 ? `WHERE ${where.join(' AND ')}` : '';
  const rows = queryAll<EventRow>(
    `SELECT * FROM subscription_events ${clause} ORDER BY created_at DESC, id DESC LIMIT ?`,
    [...params, limit + 1],
  );
  const page = rows.slice(0, limit);
  const last = page[page.length - 1];
  return {
    events: page.map(toEvent),
    nextCursor: rows.length > limit && last ? `${Number(last.created_at)}|${last.id}` : null,
  };
}

/** Delete events older than the retention window; returns the number removed. */
export function pruneEvents(now: number = Date.now()): number {
  return execute('DELETE FROM subscription_events WHERE created_at < ?', [
    now - EVENT_RETENTION_DAYS * DAY,
  ]).changes;
}

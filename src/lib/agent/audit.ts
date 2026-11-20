import { execute, queryAll } from '@/lib/db';
import { newAuditId } from '@/lib/agent/ids';
import type { AgentAuditAction } from '@/lib/agent/types';

export interface AuditEntry {
  id: string;
  at: number;
  actorUserId: string;
  action: AgentAuditAction;
  targetUserId: string | null;
  detail: string;
}

interface AuditRow {
  id: string;
  at: number;
  actor_user_id: string;
  action: AgentAuditAction;
  target_user_id: string | null;
  detail: string;
}

function toEntry(row: AuditRow): AuditEntry {
  return {
    id: row.id,
    at: Number(row.at),
    actorUserId: row.actor_user_id,
    action: row.action,
    targetUserId: row.target_user_id,
    detail: row.detail,
  };
}

/** Write one audit row. `detail` records changed keys and counts, never content. */
export function writeAudit(
  actorUserId: string,
  action: AgentAuditAction,
  targetUserId: string | null,
  detail = '',
  now: number = Date.now(),
): string {
  const id = newAuditId();
  execute(
    'INSERT INTO agent_audit (id, at, actor_user_id, action, target_user_id, detail) VALUES (?, ?, ?, ?, ?, ?)',
    [id, now, actorUserId, action, targetUserId, detail.slice(0, 500)],
  );
  return id;
}

/** Times an administrator revealed this user's content (no identity: spec 7.3). */
export function listReveals(userId: string, limit = 10): number[] {
  return queryAll<{ at: number }>(
    "SELECT at FROM agent_audit WHERE target_user_id = ? AND action = 'content_reveal' ORDER BY at DESC LIMIT ?",
    [userId, limit],
  ).map((row) => Number(row.at));
}

export function listAuditFor(userId: string, limit = 50): AuditEntry[] {
  return queryAll<AuditRow>(
    'SELECT * FROM agent_audit WHERE target_user_id = ? ORDER BY at DESC LIMIT ?',
    [userId, limit],
  ).map(toEntry);
}

export function pruneAudit(retentionDays: number, now: number = Date.now()): number {
  return execute('DELETE FROM agent_audit WHERE at < ?', [now - retentionDays * 86_400_000]).changes;
}

import { execute, queryAll, withTransaction, type SqliteValue } from '@/lib/db';
import { reconcileInstallationRecord } from './key-lifecycle';

interface ReconcileOptions {
  now?: number; ownerUserId?: string; installationId?: string; limit?: number; cursor?: string;
}

/** Bounded keyset pagination avoids starving records after an active first page. */
export function reconcileInstallations(options: ReconcileOptions = {}) {
  const now = options.now ?? Date.now();
  const conditions = ['id > ?'];
  const values: SqliteValue[] = [options.cursor ?? ''];
  if (options.ownerUserId) { conditions.push('owner_user_id=?'); values.push(options.ownerUserId); }
  if (options.installationId) { conditions.push('id=?'); values.push(options.installationId); }
  const limit = Math.max(1, Math.min(100, options.limit ?? 100));
  return withTransaction(() => {
    const rows = queryAll<{ id: string }>(`SELECT id FROM skill_installations
      WHERE ${conditions.join(' AND ')} ORDER BY id LIMIT ?`, [...values, limit]);
    for (const row of rows) reconcileInstallationRecord(row.id, now);
    execute(`DELETE FROM skill_installations WHERE id IN (
      SELECT id FROM skill_installations WHERE ${conditions.join(' AND ')}
      AND ((state='completed' AND confirmed_at<?)
        OR (state IN ('expired','revoked') AND ended_at<?)) ORDER BY id LIMIT ?)`,
    [...values, now - 30 * 86400_000, now - 30 * 86400_000, limit]);
    return { processed: rows.length,
      nextCursor: rows.length === limit ? rows[rows.length - 1]!.id : undefined };
  });
}

const MAINTENANCE = Symbol.for('aragon.skill-install.maintenance');
interface MaintenanceState { timer?: ReturnType<typeof setTimeout>; stopped: boolean }
const globals = globalThis as typeof globalThis & { [MAINTENANCE]?: MaintenanceState };

/** Start the independent, unref'd maintenance heartbeat once per Node process. */
export function startSkillInstallMaintenance(): void {
  if (process.env.NEXT_PHASE === 'phase-production-build' || globals[MAINTENANCE]) return;
  const state: MaintenanceState = { stopped: false };
  globals[MAINTENANCE] = state;
  const tick = (cursor?: string) => {
    if (state.stopped) return;
    let nextCursor: string | undefined;
    try { nextCursor = reconcileInstallations({ cursor }).nextCursor; }
    catch (error) {
      console.error('[skill-install] maintenance failed',
        error instanceof Error ? error.name : 'unknown');
    }
    state.timer = setTimeout(() => tick(nextCursor), nextCursor ? 0 : 30_000);
    state.timer.unref?.();
  };
  state.timer = setTimeout(() => tick(), 30_000);
  state.timer.unref?.();
}

/** Explicit shutdown for tests and process lifecycle. */
export function stopSkillInstallMaintenance(): void {
  const state = globals[MAINTENANCE];
  if (!state) return;
  state.stopped = true;
  clearTimeout(state.timer);
  delete globals[MAINTENANCE];
}

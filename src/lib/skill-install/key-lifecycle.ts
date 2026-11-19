import { execute, queryOne, withTransaction } from '@/lib/db';

/** Reconcile one record without importing the key repository or HTTP authentication. */
export function reconcileInstallationRecord(id: string, now: number): void {
  const row = queryOne<{ state: string; expires_at: number; api_key_id: string | null;
    session_valid: number; owner_valid: number; revoked_at: number | null }>(`
    SELECT i.state, i.expires_at, i.api_key_id, k.revoked_at,
      EXISTS(SELECT 1 FROM user_sessions s WHERE s.id=i.session_id
        AND s.user_id=i.owner_user_id AND s.revoked_at IS NULL AND s.expires_at>?)
        AS session_valid,
      EXISTS(SELECT 1 FROM users u WHERE u.id=i.owner_user_id AND u.status='active')
        AS owner_valid
    FROM skill_installations i LEFT JOIN api_keys k ON k.id=i.api_key_id WHERE i.id=?`,
  [now, id]);
  if (!row || ['expired', 'revoked'].includes(row.state)) return;
  if (row.api_key_id && row.revoked_at !== null) {
    endInstallationRecord(id, row.api_key_id, 'revoked', now);
  } else if (row.state !== 'completed'
    && (row.expires_at <= now || !row.session_valid || !row.owner_valid)) {
    endInstallationRecord(id, row.api_key_id, 'expired', now);
  }
}

/** End the installation and its dedicated key in the caller's transaction. */
export function endInstallationRecord(
  id: string, keyId: string | null, state: 'expired' | 'revoked', now: number,
): void {
  if (keyId) execute('UPDATE api_keys SET revoked_at=? WHERE id=? AND revoked_at IS NULL',
    [now, keyId]);
  execute(`UPDATE skill_installations SET state=?, credential_enc=NULL, ended_at=?
    WHERE id=? AND state NOT IN ('expired','revoked')`, [state, now, id]);
}

/** Synchronous auth gate remains effective when maintenance is stopped. */
export function expireUnconfirmedInstallKey(keyId: string, now: number): boolean {
  const associated = queryOne<{ id: string; state: string }>(
    'SELECT id, state FROM skill_installations WHERE api_key_id=?', [keyId]);
  if (!associated || associated.state === 'completed') return false;
  return withTransaction(() => {
    const row = queryOne<{ id: string; state: string }>(
      'SELECT id, state FROM skill_installations WHERE api_key_id=?', [keyId]);
    if (!row || row.state === 'completed') return false;
    reconcileInstallationRecord(row.id, now);
    const current = queryOne<{ state: string }>(
      'SELECT state FROM skill_installations WHERE id=?', [row.id]);
    return current?.state !== 'claimed';
  });
}

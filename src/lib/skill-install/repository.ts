import { randomBytes } from 'node:crypto';
import { queryAll, queryOne, execute, withTransaction } from '@/lib/db';
import { newId, open, seal, sha256Hex, timingSafeEqualString } from '@/lib/crypto';
import { createApiKeyForActor } from '@/lib/apikeys';
import { endInstallationRecord, reconcileInstallationRecord } from './key-lifecycle';
import { InstallError, validateInstallInput, validateInstallId,
  validateTicket } from './validation';
import { INSTALL_TTL_MS, type InstallConnection, type InstallInput,
  type InstallStatus, type InstallSummary } from '@/shared/skill-install/types';

interface InstallationRow {
  id: string; owner_user_id: string; session_id: string; token_hash: string;
  target: InstallInput['target']; locale: InstallInput['locale']; base_url: string; name: string;
  state: InstallStatus; api_key_id: string | null; credential_enc: string | null;
  created_at: number; expires_at: number; claimed_at: number | null;
  confirmed_at: number | null; ended_at: number | null;
}
interface OwnerInput { ownerUserId: string; now?: number }
interface OwnRecordInput extends OwnerInput { id: string }
interface IssueInput extends OwnerInput, InstallInput { sessionId: string }
interface RedeemInput extends Omit<InstallInput, 'name'> { ticket: string; now?: number }
interface CompleteInput extends OwnerInput { installationId: string; keyId: string }
const HISTORY_MS = 30 * 86400_000;
const iso = (value: number) => new Date(value).toISOString();
const optionalIso = (value: number | null) => value === null ? null : iso(value);

function readRow(id: string): InstallationRow | undefined {
  return queryOne<InstallationRow>('SELECT * FROM skill_installations WHERE id=?', [id]);
}

function ownRow(input: OwnRecordInput): InstallationRow {
  const row = readRow(validateInstallId(input.id));
  if (!row || row.owner_user_id !== input.ownerUserId) {
    throw new InstallError('installation_not_found');
  }
  return row;
}

function summarize(row: InstallationRow, now: number): InstallSummary {
  const key = row.api_key_id ? queryOne<{ id: string; key_prefix: string;
    revoked_at: number | null }>('SELECT id,key_prefix,revoked_at FROM api_keys WHERE id=?',
  [row.api_key_id]) : undefined;
  return { id: row.id, target: row.target, locale: row.locale, baseUrl: row.base_url,
    name: row.name, status: row.state, serverNow: iso(now), createdAt: iso(row.created_at),
    expiresAt: iso(row.expires_at), claimedAt: optionalIso(row.claimed_at),
    confirmedAt: optionalIso(row.confirmed_at),
    key: key ? { id: key.id, prefix: key.key_prefix,
      revokedAt: optionalIso(key.revoked_at) } : null };
}

function assertSession(owner: string, session: string, now: number): void {
  const row = queryOne(`SELECT s.id FROM user_sessions s JOIN users u ON u.id=s.user_id
    WHERE s.id=? AND s.user_id=? AND s.revoked_at IS NULL AND s.expires_at>?
      AND u.status='active'`, [session, owner, now]);
  if (!row) throw new InstallError('installation_unavailable');
}

/** Issue a ten-minute ticket without creating a key. Throws InstallError on invalid input. */
export function issueInstallation(input: IssueInput) {
  const binding = validateInstallInput({ target: input.target, locale: input.locale,
    baseUrl: input.baseUrl, ...(input.name === undefined ? {} : { name: input.name }) });
  const now = input.now ?? Date.now();
  return withTransaction(() => {
    assertSession(input.ownerUserId, input.sessionId, now);
    const active = queryAll<{ expires_at: number }>(`SELECT i.expires_at
      FROM skill_installations i JOIN user_sessions s ON s.id=i.session_id
      LEFT JOIN api_keys k ON k.id=i.api_key_id
      WHERE i.owner_user_id=? AND i.state IN ('issued','claimed') AND i.expires_at>?
        AND (i.api_key_id IS NULL OR (k.id IS NOT NULL AND k.revoked_at IS NULL))
        AND s.revoked_at IS NULL AND s.expires_at>?`, [input.ownerUserId, now, now]);
    if (active.length >= 5) throw new InstallError('install_limit_reached',
      Math.max(1, Math.ceil((Math.min(...active.map((row) => row.expires_at)) - now) / 1000)));
    const id = newId();
    const ticket = `${id}.${randomBytes(32).toString('base64url')}`;
    execute(`INSERT INTO skill_installations (id,owner_user_id,session_id,token_hash,
      target,locale,base_url,name,state,created_at,expires_at)
      VALUES (?,?,?,?,?,?,?,?,'issued',?,?)`, [id, input.ownerUserId, input.sessionId,
      sha256Hex(ticket), binding.target, binding.locale, binding.baseUrl,
      binding.name!, now, now + INSTALL_TTL_MS]);
    return { installation: summarize(readRow(id)!, now), ticket };
  });
}

/** Read only this owner's recent history; reconciliation is owner scoped. */
export function listOwnInstallations(input: OwnerInput): InstallSummary[] {
  const now = input.now ?? Date.now();
  return withTransaction(() => {
    const active = queryAll<{ id: string }>(`SELECT id FROM skill_installations
      WHERE owner_user_id=? AND state IN ('issued','claimed','completed')`, [input.ownerUserId]);
    for (const row of active) reconcileInstallationRecord(row.id, now);
    return queryAll<InstallationRow>(`SELECT * FROM skill_installations WHERE owner_user_id=?
      AND ((state IN ('issued','claimed') AND expires_at>?)
        OR (state='completed' AND confirmed_at>=?)
        OR (state IN ('expired','revoked') AND ended_at>=?))
      ORDER BY created_at DESC,id DESC LIMIT 20`,
    [input.ownerUserId, now, now - HISTORY_MS, now - HISTORY_MS]).map((row) => summarize(row, now));
  });
}

/** Foreign and missing ids return the same error before reconciliation. */
export function getOwnInstallation(input: OwnRecordInput): InstallSummary {
  const now = input.now ?? Date.now();
  return withTransaction(() => {
    const row = ownRow(input);
    reconcileInstallationRecord(row.id, now);
    return summarize(readRow(row.id)!, now);
  });
}

/** Idempotently cancel a ticket or revoke its one dedicated key. */
export function revokeOwnInstallation(input: OwnRecordInput): { ok: true } {
  return withTransaction(() => {
    const row = ownRow(input);
    endInstallationRecord(row.id, row.api_key_id, 'revoked', input.now ?? Date.now());
    return { ok: true };
  });
}

function readTicket(ticket: string): InstallationRow {
  const row = readRow(ticket.split('.')[0]!);
  if (!row || !timingSafeEqualString(row.token_hash, sha256Hex(ticket))) {
    throw new InstallError('invalid_install_ticket');
  }
  return row;
}

function unavailable(row: InstallationRow, now: number): InstallError | null {
  if (row.state === 'expired') return new InstallError(row.expires_at <= now
    ? 'installation_expired' : 'installation_unavailable');
  if (row.state === 'revoked') return new InstallError('installation_unavailable');
  return null;
}

/** Redeem atomically and replay the same encrypted key until confirmation. */
export function redeemInstallation(input: RedeemInput): InstallConnection {
  const ticket = validateTicket(input.ticket);
  const binding = validateInstallInput({ target: input.target, locale: input.locale,
    baseUrl: input.baseUrl }, false);
  readTicket(ticket);
  const result = withTransaction(() => {
    const initial = readTicket(ticket);
    const now = input.now ?? Date.now();
    reconcileInstallationRecord(initial.id, now);
    const row = readRow(initial.id)!;
    const ended = unavailable(row, now);
    if (ended) return ended;
    if (row.state === 'completed') return new InstallError('installation_unavailable');
    if (row.base_url !== binding.baseUrl) return new InstallError('origin_mismatch');
    if (row.target !== binding.target || row.locale !== binding.locale) {
      return new InstallError('installation_mismatch');
    }
    if (row.state === 'issued') {
      const key = createApiKeyForActor(row.name, { userId: row.owner_user_id, role: 'member' },
        newId(), {}, now);
      execute(`UPDATE skill_installations SET state='claimed', api_key_id=?,
        credential_enc=?, claimed_at=? WHERE id=? AND state='issued'`,
      [key.public.id, seal(key.key), now, row.id]);
    }
    const claimed = readRow(row.id)!;
    const apiKey = open(claimed.credential_enc!);
    return { installationId: row.id, target: row.target, locale: row.locale,
      baseUrl: row.base_url, apiKey, keyId: claimed.api_key_id!,
      keyPrefix: apiKey.slice(0, 10), expiresAt: iso(row.expires_at) };
  });
  if (result instanceof InstallError) throw result;
  return result;
}

/** Confirm with this record's dedicated key; terminal failures commit reconciliation. */
export function completeInstallation(input: CompleteInput) {
  const result = withTransaction(() => {
    const row = readRow(validateInstallId(input.installationId));
    if (!row || row.owner_user_id !== input.ownerUserId || row.api_key_id !== input.keyId) {
      return new InstallError('installation_not_found');
    }
    const now = input.now ?? Date.now();
    reconcileInstallationRecord(row.id, now);
    const current = readRow(row.id)!;
    const ended = unavailable(current, now);
    if (ended) return ended;
    const key = queryOne(`SELECT k.id FROM api_keys k JOIN users u ON u.id=k.owner_user_id
      WHERE k.id=? AND k.owner_user_id=? AND k.revoked_at IS NULL AND u.status='active'`,
    [input.keyId, input.ownerUserId]);
    if (!key) return new InstallError('authentication_error');
    if (current.state === 'claimed') execute(`UPDATE skill_installations
      SET state='completed', credential_enc=NULL, confirmed_at=? WHERE id=?`, [now, row.id]);
    return { status: 'completed' as const, confirmedAt: iso(readRow(row.id)!.confirmed_at!) };
  });
  if (result instanceof InstallError) throw result;
  return result;
}

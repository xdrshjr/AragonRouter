import { beforeEach, describe, expect, it, vi } from 'vitest';
import { mkdirSync, mkdtempSync, rmSync } from 'node:fs';
import { resolve } from 'node:path';
import { prepareTestEnv, createMemberUser, bootstrapAdmin } from '../test-helpers';
import { createSession, revokeSession } from '@/lib/sessions';
import { execute, queryAll, queryOne, closeDb } from '@/lib/db';
import { findActiveApiKeyRecord, revokeApiKeyForActor } from '@/lib/apikeys';
import { DELETE as deleteInstallation } from '@/app/api/me/skill-installs/[id]/route';
import { POST as confirmInstallation } from '@/app/api/skill/install/complete/route';
import {
  issueInstallation, redeemInstallation, completeInstallation,
  listOwnInstallations, getOwnInstallation, revokeOwnInstallation,
} from '@/lib/skill-install/repository';

beforeEach(prepareTestEnv);
const baseUrl = 'https://router.example';
function setup(admin = false) {
  const ownerUserId = admin ? bootstrapAdmin().id : createMemberUser().id;
  const session = createSession(ownerUserId);
  const issued = issueInstallation({ ownerUserId, sessionId: session.sessionId,
    target: 'codex', locale: 'en', baseUrl });
  return { ownerUserId, session, ...issued };
}
function redeem(ticket: string, now?: number) {
  return redeemInstallation({ ticket, target: 'codex', locale: 'en', baseUrl, now });
}
describe('installation lifecycle', () => {
  it('preserves authentication infrastructure failures as private 500 responses', async () => {
    setup();
    const log=vi.spyOn(console,'error').mockImplementation(()=>undefined);
    execute('ALTER TABLE api_keys RENAME TO temporarily_unavailable_keys');
    try {
      const response=await confirmInstallation(new Request('https://router.example/api/skill/install/complete',
        {method:'POST',headers:{authorization:'Bearer ar-'+'0'.repeat(32),
          'content-type':'application/json'},body:JSON.stringify({installationId:'0'.repeat(32)})}));
      expect(response.status).toBe(500);
      expect(response.headers.get('cache-control')).toBe('no-store');
      expect(await response.json()).toMatchObject({error:{code:'installation_failed'}});
    } finally {
      execute('ALTER TABLE temporarily_unavailable_keys RENAME TO api_keys');log.mockRestore();
    }
  });
  it('accepts a bodyless DELETE when Next supplies an empty ReadableStream', async () => {
    const issued=setup();
    const request=new Request('https://router.example/api/me/skill-installs/'+issued.installation.id,
      {method:'DELETE',headers:{cookie:'aragon_session='+issued.session.token,'content-length':'0'},
        body:new ReadableStream({start(controller){controller.close();}}),
        duplex:'half'} as RequestInit);
    const response=await deleteInstallation(request,
      {params:Promise.resolve({id:issued.installation.id})});
    expect(response.status).toBe(200);
  });
  it('rejects an invalid public ticket without competing for a database writer lock', () => {
    mkdirSync('docs/plans/agent-skill-onboarding/verify',{recursive:true});
    const folder = mkdtempSync(resolve('docs/plans/agent-skill-onboarding/verify/locked-'));
    const path = resolve(folder,'test.db');
    closeDb(); process.env.DATABASE_PATH = path;
    const issued = setup();
    const { DatabaseSync } = process.getBuiltinModule('node:sqlite');
    const other = new DatabaseSync(path);
    try {
      other.exec('BEGIN IMMEDIATE');
      expect(() => redeem(issued.ticket.slice(0,33)+'x'.repeat(43)))
        .toThrow('invalid_install_ticket');
    } finally {
      other.exec('ROLLBACK'); other.close(); closeDb();
      process.env.DATABASE_PATH = ':memory:';
      rmSync(folder,{recursive:true,force:true});
    }
  });
  it('issues no key, then replays exactly one personal key even for admins', () => {
    const setupResult = setup(true);
    expect(queryAll('SELECT * FROM api_keys')).toHaveLength(0);
    const first = redeem(setupResult.ticket);
    expect(redeem(setupResult.ticket)).toEqual(first);
    expect(queryAll('SELECT * FROM api_keys')).toHaveLength(1);
    expect(findActiveApiKeyRecord(first.apiKey)?.ownerUserId).toBe(setupResult.ownerUserId);
    expect(JSON.stringify(listOwnInstallations({ ownerUserId: setupResult.ownerUserId })))
      .not.toContain(first.apiKey);
  });
  it('confirms idempotently, clears ciphertext and permanently closes redemption', () => {
    const issued = setup();
    const key = redeem(issued.ticket);
    const input = { installationId: key.installationId, keyId: key.keyId,
      ownerUserId: issued.ownerUserId };
    const confirmed = completeInstallation(input);
    expect(completeInstallation(input)).toEqual(confirmed);
    expect(queryOne<{ credential_enc: string | null }>(
      'SELECT credential_enc FROM skill_installations')?.credential_enc).toBeNull();
    expect(() => redeem(issued.ticket)).toThrow('installation_unavailable');
    revokeSession(issued.session.sessionId);
    expect(completeInstallation(input)).toEqual(confirmed);
  });
  it('commits expiry and revocation when redemption returns 410', () => {
    const issued = setup();
    const key = redeem(issued.ticket);
    const now = Date.parse(issued.installation.expiresAt);
    expect(() => redeem(issued.ticket, now)).toThrow('installation_expired');
    expect(findActiveApiKeyRecord(key.apiKey, now)).toBeNull();
    expect(queryOne<{ state: string }>('SELECT state FROM skill_installations')?.state)
      .toBe('expired');
  });
  it('rejects unconfirmed keys synchronously when their issuing session ends', () => {
    const issued = setup();
    const key = redeem(issued.ticket);
    revokeSession(issued.session.sessionId);
    expect(findActiveApiKeyRecord(key.apiKey)).toBeNull();
  });
  it('scopes all reads and revocations to the caller', () => {
    const issued = setup();
    const other = createMemberUser('other-user').id;
    expect(listOwnInstallations({ ownerUserId: other })).toEqual([]);
    expect(() => getOwnInstallation({ ownerUserId: other, id: issued.installation.id }))
      .toThrow('installation_not_found');
    expect(() => revokeOwnInstallation({ ownerUserId: other, id: issued.installation.id }))
      .toThrow('installation_not_found');
    const key = redeem(issued.ticket);
    revokeOwnInstallation({ ownerUserId: issued.ownerUserId, id: issued.installation.id });
    expect(findActiveApiKeyRecord(key.apiKey)).toBeNull();
  });
  it('enforces the five-active limit transactionally and releases expired slots', () => {
    const issued = setup();
    const input = { ownerUserId: issued.ownerUserId, sessionId: issued.session.sessionId,
      target: 'codex' as const, locale: 'en' as const, baseUrl };
    for (let i = 0; i < 4; i++) issueInstallation(input);
    expect(() => issueInstallation(input)).toThrow('install_limit_reached');
    expect(issueInstallation({ ...input, now: Date.now() + 600001 }).ticket).toBeTruthy();
  });
  it('releases slots immediately when dedicated keys are revoked outside the install page', () => {
    const issued = setup();
    const input = { ownerUserId: issued.ownerUserId, sessionId: issued.session.sessionId,
      target: 'codex' as const, locale: 'en' as const, baseUrl };
    const tickets = [issued.ticket];
    for (let index = 0; index < 4; index++) tickets.push(issueInstallation(input).ticket);
    for (const ticket of tickets) {
      const key = redeem(ticket);
      revokeApiKeyForActor(key.keyId, { userId: issued.ownerUserId, role: 'member' });
    }
    expect(issueInstallation(input).ticket).toBeTruthy();
  });
  it('validates names and secure origins before issuing anything', () => {
    const issued = setup();
    const input = { ownerUserId: issued.ownerUserId, sessionId: issued.session.sessionId,
      target: 'codex' as const, locale: 'en' as const, baseUrl };
    expect(issueInstallation({ ...input, name: 'a'.repeat(64) }).installation.name.length)
      .toBe(64);
    expect(() => issueInstallation({ ...input, name: 'a'.repeat(65) }))
      .toThrow('invalid_request');
    expect(() => issueInstallation({ ...input, baseUrl: 'http://remote.example' }))
      .toThrow('insecure_origin');
  });
  it('cannot revive a cancelled or externally revoked key', () => {
    const issued = setup();
    const key = redeem(issued.ticket);
    execute('UPDATE api_keys SET revoked_at = ? WHERE id = ?', [Date.now(), key.keyId]);
    expect(() => completeInstallation({ installationId: key.installationId,
      keyId: key.keyId, ownerUserId: issued.ownerUserId })).toThrow();
    expect(getOwnInstallation({ ownerUserId: issued.ownerUserId,
      id: issued.installation.id }).status).toBe('revoked');
  });
});

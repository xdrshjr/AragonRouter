import { beforeEach, describe, expect, it } from 'vitest';
import { authorizeClientRequest, authorizeMediaCaller } from '@/lib/api-helpers';
import {
  createApiKey,
  createApiKeyForActor,
  findActiveApiKeyRecord,
  findActiveApiKeyRecordById,
  revokeApiKey,
} from '@/lib/apikeys';
import { execute } from '@/lib/db';
import { mintCapabilityPass } from '@/lib/media/pass';
import { deleteUser, updateUser } from '@/lib/users';
import { bootstrapAdmin, createMemberUser, prepareTestEnv } from '../test-helpers';

let seq = 0;

function memberKey(userId: string): { id: string; key: string } {
  seq += 1;
  const id = `pass-key-${seq}`;
  const created = createApiKeyForActor('pass test', { userId, role: 'member' }, id);
  return { id, key: created.key };
}

function passFor(keyId: string, capabilities: Parameters<typeof mintCapabilityPass>[0]['capabilities'] = ['ai_image']): string {
  return mintCapabilityPass({ keyId, capabilities, ttlSec: 1200, now: Date.now() });
}

function bearer(token: string, method = 'GET'): Request {
  return new Request('http://localhost/api/v1/capabilities', {
    method,
    headers: { authorization: `Bearer ${token}` },
  });
}

async function statusOf(result: ReturnType<typeof authorizeMediaCaller>): Promise<number | 'ok'> {
  return result.ok ? 'ok' : result.response.status;
}

beforeEach(() => prepareTestEnv());

describe('authorizeMediaCaller and a capability pass (AC-CA-7)', () => {
  it('refuses a pass on every route that did not opt in (default deny)', async () => {
    const member = createMemberUser('carol');
    const { id } = memberKey(member.id);
    expect(await statusOf(authorizeMediaCaller(bearer(passFor(id))))).toBe(401);
    expect(await statusOf(authorizeMediaCaller(bearer(passFor(id)), { allowPass: false }))).toBe(401);
  });

  it('accepts a valid pass where allowed and builds the key-equivalent caller', () => {
    const member = createMemberUser('carol');
    const { id, key } = memberKey(member.id);
    const viaPass = authorizeMediaCaller(bearer(passFor(id, ['ai_image', 'tts'])), { allowPass: true });
    const viaKey = authorizeMediaCaller(bearer(key), { allowPass: true });
    expect(viaPass.ok && viaKey.ok).toBe(true);
    if (!viaPass.ok || !viaKey.ok) return;
    expect(viaPass.caller).toEqual({ ...viaKey.caller, via: 'pass', passCaps: ['ai_image', 'tts'] });
  });

  it('answers every failure with the same 401 (no oracle)', async () => {
    const member = createMemberUser('carol');
    const { id } = memberKey(member.id);
    const good = passFor(id);
    const bodies = new Set<string>();
    for (const token of [`${good}x`, good.replace('arp1.', 'arp1.A'), 'arp1.', passFor('no-such-key')]) {
      const result = authorizeMediaCaller(bearer(token), { allowPass: true });
      expect(await statusOf(result)).toBe(401);
      if (!result.ok) bodies.add(await result.response.text());
    }
    expect(bodies.size).toBe(1);
  });

  it('stops working when the key is revoked, the owner disabled or deleted', async () => {
    const member = createMemberUser('carol');
    const revoked = memberKey(member.id);
    expect(revokeApiKey(revoked.id)).toBe(true);
    expect(await statusOf(authorizeMediaCaller(bearer(passFor(revoked.id)), { allowPass: true }))).toBe(401);

    const disabledOwner = createMemberUser('dave');
    const disabledKey = memberKey(disabledOwner.id);
    expect(authorizeMediaCaller(bearer(passFor(disabledKey.id)), { allowPass: true }).ok).toBe(true);
    updateUser(disabledOwner.id, { status: 'disabled' });
    expect(await statusOf(authorizeMediaCaller(bearer(passFor(disabledKey.id)), { allowPass: true }))).toBe(401);

    const removedOwner = createMemberUser('erin');
    const removedKey = memberKey(removedOwner.id);
    deleteUser(removedOwner.id);
    expect(await statusOf(authorizeMediaCaller(bearer(passFor(removedKey.id)), { allowPass: true }))).toBe(401);
  });

  it('is refused for a system-level key, which never has a pass', async () => {
    createApiKey('system', 'system-key-1');
    expect(await statusOf(authorizeMediaCaller(bearer(passFor('system-key-1')), { allowPass: true }))).toBe(401);
  });

  it('is not an ar- credential anywhere else: the LLM relay refuses it', () => {
    const member = createMemberUser('carol');
    const { id } = memberKey(member.id);
    const result = authorizeClientRequest(bearer(passFor(id), 'POST'));
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.response.status).toBe(401);
  });

  it('still lets an ar- key win over cookies and keeps the old key path unchanged', () => {
    const member = createMemberUser('carol');
    const { key } = memberKey(member.id);
    const keyed = authorizeMediaCaller(bearer(key));
    expect(keyed.ok && keyed.caller.via === 'key').toBe(true);
    expect(authorizeMediaCaller(bearer('ar-not-a-real-key-0123456789')).ok).toBe(false);
  });

  it('keeps the two key lookups in agreement (RV-3: one rule, two entry points)', () => {
    const member = createMemberUser('carol');
    const live = memberKey(member.id);
    expect(findActiveApiKeyRecordById(live.id)).toEqual(findActiveApiKeyRecord(live.key));

    const revoked = memberKey(member.id);
    revokeApiKey(revoked.id);
    expect(findActiveApiKeyRecordById(revoked.id)).toBeNull();
    expect(findActiveApiKeyRecord(revoked.key)).toBeNull();

    const install = memberKey(member.id);
    const now = Date.now();
    execute(
      `INSERT INTO skill_installations
         (id, owner_user_id, session_id, token_hash, target, locale, base_url, name, state,
          api_key_id, credential_enc, created_at, expires_at)
       VALUES ('inst-1', ?, 'no-session', 'hash-1', 'codex', 'en', 'http://localhost', 'x',
               'claimed', ?, 'enc', ?, ?)`,
      [member.id, install.id, now - 120_000, now - 60_000],
    );
    expect(findActiveApiKeyRecordById(install.id)).toBeNull();
    expect(findActiveApiKeyRecord(install.key)).toBeNull();

    const admin = bootstrapAdmin();
    const adminKey = memberKey(admin.id);
    expect(findActiveApiKeyRecordById(adminKey.id)?.ownerUserId).toBe(admin.id);
  });
});

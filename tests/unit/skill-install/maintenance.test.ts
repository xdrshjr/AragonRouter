import { beforeEach, afterEach, expect, it } from 'vitest';
import { prepareTestEnv, createMemberUser } from '../test-helpers';
import { createSession } from '@/lib/sessions';
import { execute, queryAll } from '@/lib/db';
import { issueInstallation, redeemInstallation, completeInstallation } from '@/lib/skill-install/repository';
import { reconcileInstallations, startSkillInstallMaintenance,
  stopSkillInstallMaintenance } from '@/lib/skill-install/maintenance';

beforeEach(prepareTestEnv);
afterEach(stopSkillInstallMaintenance);
it('visits records after the first hundred and only purges old terminal metadata', () => {
  const ownerUserId = createMemberUser().id;
  const sessionId = createSession(ownerUserId).sessionId;
  const binding = { target: 'codex' as const, locale: 'en' as const,
    baseUrl: 'https://router.example' };
  const first = issueInstallation({ ownerUserId, sessionId, ...binding });
  const key = redeemInstallation({ ticket: first.ticket, ...binding });
  completeInstallation({ ownerUserId, installationId: key.installationId, keyId: key.keyId });
  execute('UPDATE skill_installations SET confirmed_at=0 WHERE id=?', [first.installation.id]);
  for (let index = 0; index < 125; index++) {
    const issued = issueInstallation({ ownerUserId, sessionId, ...binding,
      now: Date.now() - 60_000 });
    execute('UPDATE skill_installations SET created_at=0, expires_at=1 WHERE id=?',
      [issued.installation.id]);
  }
  let cursor: string | undefined;
  do { cursor = reconcileInstallations({ now: Date.now() + 1000, limit: 100, cursor }).nextCursor; }
  while (cursor);
  expect(queryAll("SELECT * FROM skill_installations WHERE state='issued'")).toHaveLength(0);
  expect(queryAll('SELECT * FROM api_keys WHERE id=? AND revoked_at IS NULL', [key.keyId]))
    .toHaveLength(1);
  startSkillInstallMaintenance();
  startSkillInstallMaintenance();
  stopSkillInstallMaintenance();
  stopSkillInstallMaintenance();
});

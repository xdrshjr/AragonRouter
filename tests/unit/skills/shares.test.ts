import { beforeEach, describe, expect, it } from 'vitest';
import { setupStore } from '../agent/helpers/store';
import { resetSkillCacheForTests } from '@/lib/agent/skills/cache';
import { createMemberSkill, setMemberSkillState } from '@/lib/agent/skills/service';
import { createShare, listShares, resolveShareToken, revokeShare, pruneShareLinks } from '@/lib/agent/skills/shares';
import { queryOne } from '@/lib/db';
import { SkillError } from '@/lib/agent/skills/errors';

let users: { a: string; b: string };
const actor = () => ({ userId: users.a, isAdmin: false });

function published(name = 'Report weekly') {
  const created = createMemberSkill(actor(), {
    name,
    description: 'Writes the weekly report',
    body: '## Steps\n1. read the template',
  });
  setMemberSkillState(actor(), created.id, 'published');
  return created;
}

beforeEach(() => {
  users = setupStore();
  resetSkillCacheForTests();
});

describe('share links (AC-SK-19)', () => {
  it('returns the token once and stores only its hash', () => {
    const skill = published();
    const minted = createShare(users.a, skill.id, { expiresInDays: 7 }, users.a);
    expect(minted.token).toMatch(/^arsk_[0-9a-f]{32}$/);
    expect(minted.share.tokenHint.endsWith(minted.token.slice(-4))).toBe(true);
    const row = queryOne<{ token_hash: string }>('SELECT token_hash FROM skill_share_links WHERE id = ?', [
      minted.share.id,
    ]);
    expect(row?.token_hash).not.toBe(minted.token);
    expect(row?.token_hash).toHaveLength(64);
    const listed = listShares(users.a, skill.id);
    expect(JSON.stringify(listed)).not.toContain(minted.token);
  });

  it('resolves a live link and counts the use', () => {
    const skill = published();
    const minted = createShare(users.a, skill.id, {}, users.a);
    const resolved = resolveShareToken(minted.token);
    expect(resolved?.skill.slug).toBe(skill.slug);
    expect(resolved?.share.uses).toBe(1);
    expect(resolveShareToken(minted.token)?.share.uses).toBe(2);
  });

  it('stops a capped link exactly at the cap, because the write decides (AC-SK-19)', () => {
    const skill = published();
    const minted = createShare(users.a, skill.id, { maxUses: 2 }, users.a);
    // The cap is enforced by the conditional UPDATE, so the third read finds zero rows even
    // though the row it read a moment earlier still said `uses = 1`.
    expect(resolveShareToken(minted.token)?.share.uses).toBe(1);
    expect(resolveShareToken(minted.token)?.share.uses).toBe(2);
    expect(resolveShareToken(minted.token)).toBeNull();
    const row = queryOne<{ uses: number }>('SELECT uses FROM skill_share_links WHERE id = ?', [minted.share.id]);
    expect(Number(row?.uses)).toBe(2);
  });

  it('answers null for expired, revoked, exhausted and archived links alike', () => {
    const skill = published();
    const expired = createShare(users.a, skill.id, { expiresInDays: 1 }, users.a, Date.now() - 2 * 86_400_000);
    expect(resolveShareToken(expired.token)).toBeNull();

    const revoked = createShare(users.a, skill.id, {}, users.a);
    revokeShare(users.a, skill.id, revoked.share.id);
    expect(resolveShareToken(revoked.token)).toBeNull();

    const limited = createShare(users.a, skill.id, { maxUses: 1 }, users.a);
    expect(resolveShareToken(limited.token)).not.toBeNull();
    expect(resolveShareToken(limited.token)).toBeNull();

    const archived = createShare(users.a, skill.id, {}, users.a);
    setMemberSkillState(actor(), skill.id, 'archived');
    expect(resolveShareToken(archived.token)).toBeNull();
  });

  it('refuses to share an unpublished skill or a foreign one', () => {
    const draft = createMemberSkill(actor(), { name: 'Draft only', body: '## Steps\n1. x' });
    expect(() => createShare(users.a, draft.id, {}, users.a)).toThrow(SkillError);
    const skill = published();
    expect(() => createShare(users.b, skill.id, {}, users.b)).toThrow(SkillError);
  });

  it('validates the ttl and the use cap', () => {
    const skill = published();
    expect(() => createShare(users.a, skill.id, { expiresInDays: 0 }, users.a)).toThrow(SkillError);
    expect(() => createShare(users.a, skill.id, { expiresInDays: 31 }, users.a)).toThrow(SkillError);
    expect(() => createShare(users.a, skill.id, { maxUses: 1001 }, users.a)).toThrow(SkillError);
  });

  it('prunes links that stopped working more than a week ago', () => {
    const skill = published();
    const old = Date.now() - 40 * 86_400_000;
    createShare(users.a, skill.id, { expiresInDays: 1 }, users.a, old);
    createShare(users.a, skill.id, { expiresInDays: 30 }, users.a);
    const removed = pruneShareLinks();
    expect(removed).toBeGreaterThanOrEqual(1);
    expect(listShares(users.a, skill.id)).toHaveLength(1);
  });
});

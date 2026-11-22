import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { ownsRecord, type OwnableRecord } from '@/lib/media/ownership';
import type { MediaCaller } from '@/lib/media/types';
import { adminCaller, memberKeyCaller } from './caller-fixtures';

function passOf(caller: MediaCaller): MediaCaller {
  return { ...caller, via: 'pass', passCaps: ['ai_image'] };
}

const MEMBER_KEY = 'key-member-1';
const ADMIN_KEY = 'key-admin-1';

describe('a pass sees only what its own key produced (spec CA RV-1, CA-INV-10)', () => {
  const memberPass = passOf(memberKeyCaller({ userId: 'user-1', apiKeyId: MEMBER_KEY }));
  const adminPass = passOf({ ...adminCaller('admin-1'), via: 'key', apiKeyId: ADMIN_KEY });

  it('reads an asset produced by the same key (owner_api_key_id)', () => {
    const asset: OwnableRecord = { user_id: 'user-1', owner_api_key_id: MEMBER_KEY };
    expect(ownsRecord(memberPass, asset)).toBe(true);
  });

  it('reads a job submitted by the same key (api_key_id)', () => {
    const job: OwnableRecord = { user_id: 'user-1', api_key_id: MEMBER_KEY };
    expect(ownsRecord(memberPass, job)).toBe(true);
  });

  it('does not read what the same member made in Studio (no key) or with another key', () => {
    expect(ownsRecord(memberPass, { user_id: 'user-1', owner_api_key_id: null })).toBe(false);
    expect(ownsRecord(memberPass, { user_id: 'user-1', owner_api_key_id: 'key-member-2' })).toBe(false);
  });

  it('does not read another account, and an unowned record needs the producing key', () => {
    expect(ownsRecord(memberPass, { user_id: 'user-2', owner_api_key_id: 'key-other' })).toBe(false);
    expect(ownsRecord(memberPass, { user_id: null, owner_api_key_id: null, api_key_id: null })).toBe(false);
  });

  it('an administrator key mints a pass that is no administrator for ownership', () => {
    const others: OwnableRecord[] = [
      { user_id: 'user-1', owner_api_key_id: MEMBER_KEY },
      { user_id: 'user-2', api_key_id: 'key-user-2' },
      { user_id: null, owner_api_key_id: 'key-system-1' },
      { user_id: 'admin-1', owner_api_key_id: null },
    ];
    for (const record of others) expect(ownsRecord(adminPass, record)).toBe(false);
    expect(ownsRecord(adminPass, { user_id: 'admin-1', owner_api_key_id: ADMIN_KEY })).toBe(true);
    // The same administrator calling with the key itself keeps the old, wider reach.
    const direct: MediaCaller = { ...adminPass, via: 'key', passCaps: undefined };
    expect(ownsRecord(direct, others[0] as OwnableRecord)).toBe(true);
  });

  it('puts the pass branch before the administrator shortcut in the source (guards a refactor)', () => {
    const source = readFileSync('src/lib/media/ownership.ts', 'utf8');
    expect(source.indexOf("caller.via === 'pass'")).toBeGreaterThan(-1);
    expect(source.indexOf("caller.via === 'pass'")).toBeLessThan(source.indexOf('if (caller.isAdmin)'));
    expect(source).toContain('owner_api_key_id ?? row.api_key_id');
  });
});

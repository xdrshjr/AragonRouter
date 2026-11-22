import { beforeEach, describe, expect, it } from 'vitest';
import { execute, queryAll, queryOne } from '@/lib/db';
import { setCapabilityDefaultLimit } from '@/lib/media/catalog';
import { ProviderValidationError } from '@/lib/media/errors';
import {
  DAY_MS,
  clearQuotaOverride,
  dayStartOf,
  getQuotaView,
  listQuotaOverrides,
  pruneQuotaRows,
  quotaScopeOf,
  releaseQuota,
  reserveQuota,
  resolveDailyLimit,
  secondsUntilQuotaReset,
  setQuotaOverride,
  type QuotaScope,
} from '@/lib/media/quota';
import { quotaUnitsFor } from '@/lib/media/registry';
import { prepareTestEnv, useDefaultMediaQuota } from '../test-helpers';
import { NOW, adminCaller, memberCaller, systemKeyCaller } from './caller-fixtures';

const USER: QuotaScope = { scopeType: 'user', scopeId: 'user-1' };
const OTHER_USER: QuotaScope = { scopeType: 'user', scopeId: 'user-2' };
const KEY: QuotaScope = { scopeType: 'key', scopeId: 'key-system-1' };
const DAY = dayStartOf(NOW);

interface CounterRow {
  daily_limit: number | null;
  used_today: number;
  window_started_at: number;
}

function readRow(scope: QuotaScope, capabilityId = 'ai_image'): CounterRow | undefined {
  return queryOne<CounterRow>(
    `SELECT daily_limit, used_today, window_started_at FROM capability_quotas
      WHERE scope_type = ? AND scope_id = ? AND capability_id = ?`,
    [scope.scopeType, scope.scopeId, capabilityId],
  );
}

function usedOf(scope: QuotaScope, capabilityId = 'ai_image'): number {
  return Number(readRow(scope, capabilityId)?.used_today ?? 0);
}

function reserve(scope: QuotaScope, units: number, limit: number, now: number = NOW) {
  return reserveQuota({ scope, capabilityId: 'ai_image', units, limit, now });
}

function quotaEvents(): string[] {
  return queryAll<{ detail: string }>(
    "SELECT detail FROM capability_events WHERE kind = 'quota_changed' ORDER BY created_at, id",
  ).map((row) => row.detail);
}

beforeEach(() => {
  prepareTestEnv();
  useDefaultMediaQuota();
});

describe('dayStartOf and the reset hint', () => {
  it('floors to the UTC midnight', () => {
    expect(dayStartOf(0)).toBe(0);
    expect(dayStartOf(DAY_MS - 1)).toBe(0);
    expect(dayStartOf(DAY_MS)).toBe(DAY_MS);
    expect(dayStartOf(NOW)).toBe(Math.floor(NOW / DAY_MS) * DAY_MS);
    expect(dayStartOf(NOW) % DAY_MS).toBe(0);
  });

  it('counts the seconds to the next midnight, never below one', () => {
    expect(secondsUntilQuotaReset(DAY)).toBe(86_400);
    expect(secondsUntilQuotaReset(DAY + DAY_MS - 1)).toBe(1);
    expect(secondsUntilQuotaReset(DAY + DAY_MS - 1_000)).toBe(1);
    expect(secondsUntilQuotaReset(DAY + DAY_MS - 1_001)).toBe(2);
    expect(secondsUntilQuotaReset(NOW)).toBe(Math.ceil((DAY + DAY_MS - NOW) / 1000));
  });
});

describe('quotaScopeOf', () => {
  it('charges an account when there is one and a system-level key otherwise', () => {
    expect(quotaScopeOf(memberCaller({ userId: 'user-9', apiKeyId: 'key-9' }))).toEqual({
      scopeType: 'user',
      scopeId: 'user-9',
    });
    expect(quotaScopeOf(systemKeyCaller('key-sys'))).toEqual({
      scopeType: 'key',
      scopeId: 'key-sys',
    });
  });

  it('refuses a caller with nobody to charge', () => {
    expect(() => quotaScopeOf({ userId: null, apiKeyId: null })).toThrow(/user or an API key/);
  });
});

describe('reserveQuota (AC-6)', () => {
  it('admits exactly the limit when 50 calls race for 10 units', async () => {
    const outcomes = await Promise.all(
      Array.from({ length: 50 }, async () => reserve(USER, 1, 10)),
    );
    expect(outcomes.filter((reservation) => reservation !== null)).toHaveLength(10);
    expect(usedOf(USER)).toBe(10);
  });

  it('refuses a request that does not fit and changes nothing', () => {
    expect(reserve(USER, 8, 10)).not.toBeNull();
    expect(reserve(USER, 3, 10)).toBeNull();
    expect(usedOf(USER)).toBe(8);
    expect(reserve(USER, 2, 10)).not.toBeNull();
    expect(usedOf(USER)).toBe(10);
    expect(reserve(USER, 1, 10)).toBeNull();
  });

  it('admits a request larger than the whole limit never', () => {
    expect(reserve(USER, 11, 10)).toBeNull();
    expect(readRow(USER)?.used_today).toBe(0);
  });

  it('counts units for an unlimited scope without ever refusing', () => {
    for (let index = 0; index < 25; index += 1) expect(reserve(USER, 4, 0)).not.toBeNull();
    expect(usedOf(USER)).toBe(100);
  });

  it('keeps accounts, keys and capabilities apart', () => {
    expect(reserve(USER, 5, 5)).not.toBeNull();
    expect(reserve(USER, 1, 5)).toBeNull();
    expect(reserve(OTHER_USER, 5, 5)).not.toBeNull();
    expect(reserve(KEY, 5, 5)).not.toBeNull();
    expect(
      reserveQuota({ scope: USER, capabilityId: 'tts', units: 5, limit: 5, now: NOW }),
    ).not.toBeNull();
  });

  it('starts a new day from zero', () => {
    expect(reserve(USER, 5, 5)).not.toBeNull();
    expect(reserve(USER, 1, 5)).toBeNull();
    const tomorrow = NOW + DAY_MS;
    expect(reserve(USER, 5, 5, tomorrow)).not.toBeNull();
    expect(readRow(USER)).toMatchObject({
      used_today: 5,
      window_started_at: dayStartOf(tomorrow),
    });
  });

  it('counts a search as one unit', () => {
    const units = quotaUnitsFor('image_search');
    expect(units).toBe(1);
    const reservation = reserveQuota({
      scope: USER,
      capabilityId: 'image_search',
      units,
      limit: 200,
      now: NOW,
    });
    expect(reservation?.units).toBe(1);
    expect(usedOf(USER, 'image_search')).toBe(1);
  });

  it('rejects a unit count that is not a positive integer', () => {
    for (const units of [0, -1, 1.5, Number.NaN]) {
      expect(() => reserve(USER, units, 10)).toThrow(/positive integer/);
    }
    expect(readRow(USER)).toBeUndefined();
  });

  it('remembers what a refund needs', () => {
    const reservation = reserve(USER, 3, 10);
    expect(reservation).toEqual({ scope: USER, capabilityId: 'ai_image', units: 3, day: DAY });
  });
});

describe('releaseQuota (AC-6)', () => {
  it('gives the units back on the same day', () => {
    const reservation = reserve(USER, 4, 10);
    expect(reservation).not.toBeNull();
    if (!reservation) return;
    releaseQuota(reservation, { now: NOW });
    expect(usedOf(USER)).toBe(0);
    expect(reserve(USER, 10, 10)).not.toBeNull();
  });

  it('refunds only the unused part of a partial success, then the rest', () => {
    const reservation = reserve(USER, 4, 10);
    if (!reservation) throw new Error('reservation expected');
    releaseQuota(reservation, { units: 3 });
    expect(usedOf(USER)).toBe(1);
    releaseQuota(reservation);
    expect(usedOf(USER)).toBe(0);
  });

  it('refunds at most what was reserved, however often it is called', () => {
    const first = reserve(USER, 3, 10);
    expect(reserve(USER, 2, 10)).not.toBeNull();
    if (!first) throw new Error('reservation expected');
    releaseQuota(first);
    releaseQuota(first);
    releaseQuota(first, { units: 99 });
    expect(usedOf(USER)).toBe(2);
  });

  it('does not touch the counter of a later day when a rollback crosses UTC midnight', () => {
    const lateEvening = reserve(USER, 3, 10, DAY + DAY_MS - 1_000);
    const nextMorning = reserve(USER, 2, 10, DAY + DAY_MS + 1_000);
    expect(nextMorning).not.toBeNull();
    if (!lateEvening) throw new Error('reservation expected');
    releaseQuota(lateEvening, { now: DAY + DAY_MS + 2_000 });
    expect(usedOf(USER)).toBe(2);
    expect(readRow(USER)?.window_started_at).toBe(DAY + DAY_MS);
  });

  it('never takes the counter below zero', () => {
    const reservation = reserve(USER, 3, 10);
    if (!reservation) throw new Error('reservation expected');
    execute("UPDATE capability_quotas SET used_today = 1 WHERE scope_id = 'user-1'");
    releaseQuota(reservation);
    expect(usedOf(USER)).toBe(0);
  });

  it('ignores a release for zero units', () => {
    const reservation = reserve(USER, 3, 10);
    if (!reservation) throw new Error('reservation expected');
    releaseQuota(reservation, { units: 0 });
    expect(usedOf(USER)).toBe(3);
  });
});

describe('resolveDailyLimit', () => {
  it('uses the capability default and follows a change of it', () => {
    expect(resolveDailyLimit(USER, 'ai_image')).toBe(20);
    expect(resolveDailyLimit(USER, 'ai_video')).toBe(5);
    expect(resolveDailyLimit(USER, 'tts')).toBe(50);
    expect(resolveDailyLimit(USER, 'audio_search')).toBe(200);
    setCapabilityDefaultLimit('ai_image', 7, 'admin', NOW);
    expect(resolveDailyLimit(USER, 'ai_image')).toBe(7);
  });

  it('prefers an override over the default, for that scope only', () => {
    setQuotaOverride({ scope: USER, capabilityId: 'ai_image', dailyLimit: 3, actor: 'admin' });
    expect(resolveDailyLimit(USER, 'ai_image')).toBe(3);
    expect(resolveDailyLimit(OTHER_USER, 'ai_image')).toBe(20);
    expect(resolveDailyLimit(USER, 'ai_video')).toBe(5);
    expect(resolveDailyLimit(KEY, 'ai_image')).toBe(20);
  });

  it('reads an override of 0 as unlimited, not as "inherit"', () => {
    setCapabilityDefaultLimit('ai_image', 7, 'admin', NOW);
    setQuotaOverride({ scope: USER, capabilityId: 'ai_image', dailyLimit: 0, actor: 'admin' });
    expect(resolveDailyLimit(USER, 'ai_image')).toBe(0);
  });

  it('ignores a day-counter row that has no override', () => {
    reserve(USER, 1, 20);
    expect(readRow(USER)?.daily_limit).toBeNull();
    expect(resolveDailyLimit(USER, 'ai_image')).toBe(20);
  });
});

describe('the override list and "restore inheritance" (RV-7)', () => {
  it('creates an override that starts with an empty counter', () => {
    setQuotaOverride({ scope: USER, capabilityId: 'ai_image', dailyLimit: 12, actor: 'admin' });
    expect(readRow(USER)).toEqual({ daily_limit: 12, used_today: 0, window_started_at: 0 });
  });

  it('changes the limit without touching the counter that already exists', () => {
    reserve(USER, 4, 20);
    setQuotaOverride({ scope: USER, capabilityId: 'ai_image', dailyLimit: 9, actor: 'admin' });
    expect(readRow(USER)).toEqual({ daily_limit: 9, used_today: 4, window_started_at: DAY });
  });

  it('keeps today\'s counter when the override is set, used up and cleared', () => {
    setQuotaOverride({ scope: USER, capabilityId: 'ai_image', dailyLimit: 5, actor: 'admin' });
    expect(reserve(USER, 5, resolveDailyLimit(USER, 'ai_image'))).not.toBeNull();
    const target = { scope: USER, capabilityId: 'ai_image' as const, actor: 'admin' };
    expect(clearQuotaOverride(target)).toBe(true);
    expect(readRow(USER)).toEqual({ daily_limit: null, used_today: 5, window_started_at: DAY });
    expect(resolveDailyLimit(USER, 'ai_image')).toBe(20);
    expect(getQuotaView(memberCaller(), 'ai_image', NOW).used).toBe(5);
  });

  it('lists only the rows that carry an override', () => {
    reserve(OTHER_USER, 1, 20);
    setQuotaOverride({ scope: USER, capabilityId: 'ai_image', dailyLimit: 5, actor: 'admin' });
    setQuotaOverride({ scope: USER, capabilityId: 'tts', dailyLimit: 0, actor: 'admin' });
    const listed = listQuotaOverrides({ scopeType: 'user', now: NOW });
    expect(listed.map((row) => [row.scope.scopeId, row.capabilityId, row.dailyLimit])).toEqual([
      ['user-1', 'ai_image', 5],
      ['user-1', 'tts', 0],
    ]);
  });

  it('separates user overrides from key overrides', () => {
    setQuotaOverride({ scope: USER, capabilityId: 'ai_image', dailyLimit: 5, actor: 'admin' });
    setQuotaOverride({ scope: KEY, capabilityId: 'ai_image', dailyLimit: 8, actor: 'admin' });
    expect(listQuotaOverrides({ scopeType: 'key', now: NOW })).toEqual([
      {
        scope: KEY,
        capabilityId: 'ai_image',
        dailyLimit: 8,
        used: 0,
        updatedAt: expect.any(Number),
      },
    ]);
    expect(listQuotaOverrides({ scopeType: 'user', now: NOW })).toHaveLength(1);
  });

  it('shows today\'s use next to an override and zero for a stale counter', () => {
    setQuotaOverride({ scope: USER, capabilityId: 'ai_image', dailyLimit: 9, actor: 'admin' });
    reserve(USER, 4, 9);
    expect(listQuotaOverrides({ scopeType: 'user', now: NOW })[0]?.used).toBe(4);
    expect(listQuotaOverrides({ scopeType: 'user', now: NOW + DAY_MS })[0]?.used).toBe(0);
  });

  it('drops a cleared override from the list but keeps its row', () => {
    setQuotaOverride({ scope: USER, capabilityId: 'ai_image', dailyLimit: 9, actor: 'admin' });
    reserve(USER, 2, 9);
    clearQuotaOverride({ scope: USER, capabilityId: 'ai_image', actor: 'admin' });
    expect(listQuotaOverrides({ scopeType: 'user', now: NOW })).toEqual([]);
    expect(readRow(USER)).not.toBeUndefined();
  });

  it('reports whether there was an override to clear', () => {
    const target = { scope: USER, capabilityId: 'ai_image' as const, actor: 'admin' };
    expect(clearQuotaOverride(target)).toBe(false);
    reserve(USER, 1, 20);
    expect(clearQuotaOverride(target)).toBe(false);
    setQuotaOverride({ ...target, dailyLimit: 3 });
    expect(clearQuotaOverride(target)).toBe(true);
    expect(clearQuotaOverride(target)).toBe(false);
  });

  it.each([-1, 100_001, 2.5, Number.NaN])('rejects the override %s and writes nothing', (limit) => {
    const target = { scope: USER, capabilityId: 'ai_image' as const, actor: 'admin' };
    expect(() => setQuotaOverride({ ...target, dailyLimit: limit })).toThrow(
      ProviderValidationError,
    );
    expect(readRow(USER)).toBeUndefined();
    expect(quotaEvents()).toEqual([]);
  });

  it('accepts both ends of the range', () => {
    const target = { scope: USER, capabilityId: 'ai_image' as const, actor: 'admin' };
    setQuotaOverride({ ...target, dailyLimit: 0 });
    setQuotaOverride({ ...target, dailyLimit: 100_000 });
    expect(readRow(USER)?.daily_limit).toBe(100_000);
  });

  it('records each override change on the audit timeline', () => {
    const target = { scope: USER, capabilityId: 'ai_image' as const, actor: 'admin-a' };
    setQuotaOverride({ ...target, dailyLimit: 5, now: NOW });
    setQuotaOverride({ ...target, dailyLimit: 0, now: NOW + 1 });
    clearQuotaOverride({ ...target, now: NOW + 2 });
    expect(quotaEvents()).toEqual([
      'override user:user-1 inherited -> 5',
      'override user:user-1 5 -> unlimited',
      'override user:user-1 unlimited -> inherited',
    ]);
  });
});

describe('pruneQuotaRows (RV-7, §8.10)', () => {
  const YESTERDAY = NOW - DAY_MS;

  it('removes only rows without an override whose day has passed', () => {
    reserve(USER, 1, 20, YESTERDAY);
    reserve(OTHER_USER, 1, 20, NOW);
    setQuotaOverride({ scope: KEY, capabilityId: 'ai_image', dailyLimit: 3, actor: 'admin' });
    reserve(KEY, 1, 3, YESTERDAY);
    expect(pruneQuotaRows(NOW)).toBe(1);
    expect(readRow(USER)).toBeUndefined();
    expect(readRow(OTHER_USER)).not.toBeUndefined();
    expect(readRow(KEY)).toMatchObject({ daily_limit: 3 });
  });

  it('removes a cleared override once its counter is stale', () => {
    setQuotaOverride({ scope: USER, capabilityId: 'ai_image', dailyLimit: 3, actor: 'admin' });
    clearQuotaOverride({ scope: USER, capabilityId: 'ai_image', actor: 'admin' });
    expect(pruneQuotaRows(NOW)).toBe(1);
    expect(readRow(USER)).toBeUndefined();
  });

  it('keeps every row of today, and every override however old', () => {
    reserve(USER, 1, 20, NOW);
    const target = { scope: OTHER_USER, capabilityId: 'ai_image' as const, actor: 'admin' };
    setQuotaOverride({ ...target, dailyLimit: 0 });
    expect(pruneQuotaRows(NOW + 30 * DAY_MS)).toBe(1);
    expect(readRow(OTHER_USER)).not.toBeUndefined();
  });

  it('removes a row the moment the next UTC day starts', () => {
    reserve(USER, 1, 20, NOW);
    expect(pruneQuotaRows(DAY + DAY_MS - 1)).toBe(0);
    expect(pruneQuotaRows(DAY + DAY_MS)).toBe(1);
  });
});

describe('getQuotaView', () => {
  it('reports the unit, the limit, the use, the remainder and the next reset', () => {
    reserve(USER, 3, 20);
    expect(getQuotaView(memberCaller(), 'ai_image', NOW)).toEqual({
      unit: 'image',
      dailyLimit: 20,
      used: 3,
      remaining: 17,
      resetsAt: DAY + DAY_MS,
    });
  });

  it('reads the unit of each capability from the registry', () => {
    const unitOf = (id: 'ai_video' | 'tts' | 'video_search') =>
      getQuotaView(memberCaller(), id, NOW).unit;
    expect(unitOf('ai_video')).toBe('video');
    expect(unitOf('tts')).toBe('thousand_chars');
    expect(unitOf('video_search')).toBe('search');
  });

  it('reports no remainder when the scope is unlimited', () => {
    setQuotaOverride({ scope: USER, capabilityId: 'ai_image', dailyLimit: 0, actor: 'admin' });
    const view = getQuotaView(memberCaller(), 'ai_image', NOW);
    expect(view).toMatchObject({ dailyLimit: 0, remaining: null });
  });

  it('shows an administrator as unlimited whatever the default says', () => {
    expect(getQuotaView(adminCaller(), 'ai_image', NOW)).toMatchObject({
      dailyLimit: 0,
      used: 0,
      remaining: null,
    });
  });

  it('charges a system-level key to the key, not to an account', () => {
    reserve(KEY, 2, 20);
    expect(getQuotaView(systemKeyCaller('key-system-1'), 'ai_image', NOW).used).toBe(2);
    expect(getQuotaView(memberCaller(), 'ai_image', NOW).used).toBe(0);
  });

  it('reads a counter from an earlier day as zero and never reports a negative remainder', () => {
    reserve(USER, 3, 20, NOW - DAY_MS);
    expect(getQuotaView(memberCaller(), 'ai_image', NOW).used).toBe(0);
    reserve(USER, 3, 20, NOW);
    setCapabilityDefaultLimit('ai_image', 1, 'admin', NOW);
    expect(getQuotaView(memberCaller(), 'ai_image', NOW).remaining).toBe(0);
  });
});

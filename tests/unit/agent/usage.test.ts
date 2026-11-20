import { beforeEach, describe, expect, it } from 'vitest';
import { queryOne } from '@/lib/db';
import { refundCall, reserveCall, todayCalls, utcDay } from '@/lib/agent/usage';
import { createMemberUser, prepareTestEnv } from '../test-helpers';

let userId = '';

beforeEach(() => {
  prepareTestEnv();
  userId = createMemberUser('usage-user').id;
});

describe('usage reservations (AC-45)', () => {
  it('lets exactly `limit` of 50 concurrent reservations succeed', async () => {
    const outcomes = await Promise.all(
      Array.from({ length: 50 }, async () => reserveCall(userId, 'fast', 10)),
    );
    expect(outcomes.filter(Boolean)).toHaveLength(10);
    expect(todayCalls(userId, 'fast')).toBe(10);
  });

  it('treats limit 0 as unlimited without writing', () => {
    for (let i = 0; i < 5; i += 1) expect(reserveCall(userId, 'fast', 0)).toBe(true);
    expect(todayCalls(userId, 'fast')).toBe(0);
  });

  it('keeps fast and learn allowances separate and refunds a reservation', () => {
    expect(reserveCall(userId, 'fast', 1)).toBe(true);
    expect(reserveCall(userId, 'fast', 1)).toBe(false);
    expect(reserveCall(userId, 'learn', 1)).toBe(true);
    refundCall(userId, 'fast');
    expect(reserveCall(userId, 'fast', 1)).toBe(true);
    refundCall(userId, 'fast');
    refundCall(userId, 'fast');
    expect(todayCalls(userId, 'fast')).toBe(0);
  });

  it('starts a new allowance on the next UTC day', () => {
    const today = Date.UTC(2026, 10, 20, 23, 59, 0);
    expect(reserveCall(userId, 'fast', 1, today)).toBe(true);
    expect(reserveCall(userId, 'fast', 1, today)).toBe(false);
    expect(reserveCall(userId, 'fast', 1, today + 120_000)).toBe(true);
    expect(utcDay(today + 120_000)).toBe('2026-11-21');
    const rows = queryOne<{ n: number }>(
      'SELECT COUNT(*) AS n FROM agent_usage_daily WHERE user_id = ?',
      [userId],
    );
    expect(Number(rows?.n)).toBe(2);
  });
});

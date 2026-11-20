import { beforeEach, describe, expect, it } from 'vitest';
import { GET as getEffect } from '@/app/api/admin/agent/effect/route';
import { compareArms, tokensPerAvoidedFailure, type ArmTotals } from '@/lib/agent/effect/stats';
import {
  adminHeaders,
  createMemberUser,
  jsonRequest,
  memberHeaders,
  prepareTestEnv,
  readJson,
} from '../test-helpers';

const GATE = { minResults: 300, minConversations: 30, designEffect: 4 };

function arm(toolResults: number, errorRate: number, conversations = 100): ArmTotals {
  return {
    requests: toolResults,
    conversations,
    toolResults,
    toolErrors: Math.round(toolResults * errorRate),
    repeatCalls: 0,
  };
}

describe('compareArms (AC-76)', () => {
  it('is insufficient when either arm lacks results or conversations', () => {
    expect(compareArms(arm(299, 0.05), arm(2000, 0.1), GATE).verdict).toBe('insufficient');
    expect(compareArms(arm(2000, 0.05, 29), arm(2000, 0.1), GATE).verdict).toBe('insufficient');
    expect(compareArms(arm(2000, 0.05), arm(2000, 0.1, 10), GATE).verdict).toBe('insufficient');
    expect(compareArms(arm(0, 0, 0), arm(0, 0, 0), GATE).verdict).toBe('insufficient');
  });

  it('calls a clear gap better, the reverse worse and a small one no difference', () => {
    const better = compareArms(arm(2000, 0.05), arm(2000, 0.1), GATE);
    expect(better.verdict).toBe('better');
    expect(better.errorRate.diff).toBeCloseTo(0.05, 5);
    expect(compareArms(arm(2000, 0.1), arm(2000, 0.05), GATE).verdict).toBe('worse');
    expect(compareArms(arm(2000, 0.1), arm(2000, 0.102), GATE).verdict).toBe('no_difference');
  });

  it('the design effect really widens the interval (6% vs 9%)', () => {
    const naive = compareArms(arm(2000, 0.06), arm(2000, 0.09), { ...GATE, designEffect: 1 });
    const careful = compareArms(arm(2000, 0.06), arm(2000, 0.09), GATE);
    expect(naive.verdict).toBe('better');
    expect(careful.verdict).toBe('no_difference');
    const naiveWidth = (naive.errorRate.high ?? 0) - (naive.errorRate.low ?? 0);
    const carefulWidth = (careful.errorRate.high ?? 0) - (careful.errorRate.low ?? 0);
    expect(carefulWidth / naiveWidth).toBeCloseTo(2, 5);
  });

  it('uses the repeat rate for display only', () => {
    const treated = { ...arm(2000, 0.05), repeatCalls: 10 };
    const holdout = { ...arm(2000, 0.05), repeatCalls: 900 };
    const result = compareArms(treated, holdout, GATE);
    expect(result.repeatRate.diff).toBeGreaterThan(0.4);
    expect(result.verdict).toBe('no_difference');
  });
});

describe('tokensPerAvoidedFailure', () => {
  it('only appears when reflection was shown to help', () => {
    const better = compareArms(arm(2000, 0.05), arm(2000, 0.1), GATE);
    expect(tokensPerAvoidedFailure(better, 50_000)).toBe(500);
    const same = compareArms(arm(2000, 0.1), arm(2000, 0.102), GATE);
    expect(tokensPerAvoidedFailure(same, 50_000)).toBeNull();
    const thin = compareArms(arm(10, 0.05), arm(10, 0.1), GATE);
    expect(tokensPerAvoidedFailure(thin, 50_000)).toBeNull();
  });
});

describe('GET /api/admin/agent/effect', () => {
  beforeEach(() => {
    prepareTestEnv();
  });

  it('answers the admin with an insufficient empty comparison and rejects bad days', async () => {
    const headers = adminHeaders();
    const url = 'http://localhost/api/admin/agent/effect';
    const res = await getEffect(jsonRequest(`${url}?days=14`, { method: 'GET', headers }));
    expect(res.status).toBe(200);
    const body = await readJson<{ data: { comparison: { verdict: string }; days: number } }>(res);
    expect(body.data.comparison.verdict).toBe('insufficient');
    expect(body.data.days).toBe(14);
    for (const days of ['0', '91', 'x', '1.5']) {
      const bad = await getEffect(jsonRequest(`${url}?days=${days}`, { method: 'GET', headers }));
      expect(bad.status).toBe(400);
    }
  });

  it('refuses members and visitors', async () => {
    const url = 'http://localhost/api/admin/agent/effect';
    const member = await getEffect(
      jsonRequest(url, { method: 'GET', headers: memberHeaders(createMemberUser('fx-member')) }),
    );
    expect(member.status).toBe(403);
    expect((await getEffect(jsonRequest(url, { method: 'GET' }))).status).toBe(401);
  });
});

import { beforeEach, describe, expect, it } from 'vitest';

import { authorizePlanUsage, finalizePlanRequest } from '@/lib/billing/entitlement';
import { updatePlan } from '@/lib/billing/plans';
import { keyFor, member, setupBilling } from './fixtures';

/**
 * Cost of the plan gate on the hot path (spec 5.6, target < 0.3 ms p95). Opt in with
 * `BILLING_BENCH=1 npx vitest run tests/unit/billing/gate-bench.test.ts`; it only prints numbers
 * and asserts nothing about speed, so a slow CI host can never fail the suite.
 */
const run = process.env.BILLING_BENCH === '1' ? describe : describe.skip;

beforeEach(() => {
  setupBilling();
});

run('plan gate overhead', () => {
  it('reports p50 / p95 of an admitted request', () => {
    const user = member();
    const key = keyFor(user.id);
    updatePlan('free', { monthlyRequestLimit: 0, monthlyTokenLimit: 0, rpmLimit: 0 }, 'bench');
    const request = new Request('http://x.test/api/v1/messages');
    const samples: number[] = [];
    for (let i = 0; i < 400; i += 1) {
      const started = performance.now();
      const gate = authorizePlanUsage(request, { id: key.id, ownerUserId: user.id }, 'm');
      samples.push(performance.now() - started);
      if (gate.ok) finalizePlanRequest(gate.reservation, 200);
    }
    samples.sort((a, b) => a - b);
    const at = (fraction: number): number => samples[Math.floor(samples.length * fraction)] ?? 0;
    console.log(`[billing-bench] gate p50=${at(0.5).toFixed(3)}ms p95=${at(0.95).toFixed(3)}ms`);
    expect(samples).toHaveLength(400);
  });
});

import { beforeEach, describe, expect, it } from 'vitest';

import { createApiKeyForActor } from '@/lib/apikeys';
import { updateBillingConfig } from '@/lib/billing/config';
import {
  authorizePlanUsage,
  finalizePlanRequest,
  resolveMediaQuotaPct,
  type PlanReservation,
} from '@/lib/billing/entitlement';
import { getKeyAllowanceViolation } from '@/lib/billing/key-allowance';
import { updatePlan } from '@/lib/billing/plans';
import { applySubscriptionChange } from '@/lib/billing/subscriptions';
import { recordPlanTokens } from '@/lib/billing/token-metering';
import { getUsage } from '@/lib/billing/usage';
import { windowStartOf } from '@/lib/billing/pricing';
import { newId } from '@/lib/crypto';
import { execute, queryAll, queryOne } from '@/lib/db';
import { persistLog, draftFor } from '@/lib/logs';
import { revokeApiKey } from '@/lib/apikeys';
import { resolveDailyLimit } from '@/lib/media/quota';
import { ensureCapabilityCatalog } from '@/lib/media/catalog';
import { keyFor, member, setupBilling } from './fixtures';

let adminId = '';
beforeEach(() => {
  adminId = setupBilling().adminId;
});

const URL_MESSAGES = 'http://x.test/api/v1/messages';
const gate = (
  key: { id: string },
  userId: string | null,
  now = Date.now(),
  model: unknown = 'claude-x',
) => authorizePlanUsage(new Request(URL_MESSAGES), { id: key.id, ownerUserId: userId }, model, now);

function windowNow(userId: string, now = Date.now()) {
  return resolveStart(userId, now);
}
function resolveStart(userId: string, now: number): number {
  const sub = queryOne<{ period_start: number; period_end: number | null; plan_id: string }>(
    'SELECT * FROM subscriptions WHERE user_id = ?',
    [userId],
  );
  return windowStartOf(
    sub
      ? {
          userId,
          planId: sub.plan_id as never,
          source: 'admin',
          periodStart: sub.period_start,
          periodEnd: sub.period_end,
          pricePaidCents: 0,
          lastOrderId: null,
          note: null,
          createdAt: 0,
          updatedAt: 0,
        }
      : null,
    now,
  );
}

describe('exemptions', () => {
  it('lets system keys, administrators and enforcement-off through without a reservation', () => {
    const admin = keyFor(adminId, 'admin-key');
    expect(gate({ id: 'sys' }, null)).toEqual({ ok: true, reservation: null });
    expect(gate(admin, adminId)).toEqual({ ok: true, reservation: null });
  });

  it('enforcement off ignores limits but still counts requests', () => {
    const user = member();
    const key = keyFor(user.id);
    updatePlan('free', { monthlyRequestLimit: 1 }, 'a');
    updateBillingConfig({ enforcement: 'off' }, adminId);
    for (let i = 0; i < 3; i += 1) expect(gate(key, user.id).ok).toBe(true);
    expect(getUsage(user.id, windowNow(user.id)).requests).toBe(3);
  });
});

describe('monthly request limit', () => {
  it('admits exactly M of 50 attempts (B-9)', () => {
    const user = member();
    const key = keyFor(user.id);
    updatePlan('free', { monthlyRequestLimit: 7, rpmLimit: 0 }, 'a');
    const results = Array.from({ length: 50 }, () => gate(key, user.id));
    expect(results.filter((r) => r.ok)).toHaveLength(7);
    expect(getUsage(user.id, windowNow(user.id)).requests).toBe(7);
  });

  it('refuses with a 429 carrying the stable message, plan header, and writes an audit row (B-8)', async () => {
    const user = member();
    const key = keyFor(user.id);
    updatePlan('free', { monthlyRequestLimit: 1, rpmLimit: 0 }, 'a');
    expect(gate(key, user.id).ok).toBe(true);
    const refused = gate(key, user.id, Date.now(), 'claude-3');
    expect(refused.ok).toBe(false);
    if (refused.ok) return;
    expect(refused.response.status).toBe(429);
    expect(refused.response.headers.get('x-aragon-plan')).toBe('free');
    const body = (await refused.response.json()) as {
      type: string;
      error: { type: string; message: string };
    };
    expect(body).toMatchObject({ type: 'error', error: { type: 'rate_limit_error' } });
    expect(body.error.message).toMatch(/^plan_quota_exceeded: monthly request limit of 1 reached/);
    const row = queryOne<{
      status: number;
      error: string;
      model: string;
      input_tokens: number | null;
    }>(
      "SELECT status, error, model, input_tokens FROM request_logs WHERE error = 'plan_quota_exceeded'",
    );
    expect(row).toMatchObject({ status: 429, model: 'claude-3', input_tokens: null });
    expect(getUsage(user.id, windowNow(user.id)).requests).toBe(1);
  });
});

describe('structured 429 bodies (W2-4)', () => {
  interface DeniedBody {
    error: Record<string, unknown> & { message: string };
  }
  async function refusal(result: ReturnType<typeof gate>) {
    expect(result.ok).toBe(false);
    if (result.ok) throw new Error('expected a refusal');
    return { headers: result.response.headers, body: (await result.response.json()) as DeniedBody };
  }

  it('quota exhaustion carries code, plan, limit, window, resets_at and upgrade_url (RW2-3)', async () => {
    const user = member();
    const key = keyFor(user.id);
    updatePlan('free', { monthlyRequestLimit: 1, rpmLimit: 0 }, 'a');
    gate(key, user.id);
    const { headers, body } = await refusal(gate(key, user.id));
    expect(body.error).toMatchObject({
      type: 'rate_limit_error',
      code: 'plan_quota_exceeded',
      plan: 'free',
      limit: 1,
      window: 'cycle',
      upgrade_url: '/console/billing',
    });
    expect(body.error.message).toMatch(/^plan_quota_exceeded: monthly request limit of 1 reached/);
    expect(new Date(String(body.error.resets_at)).toISOString()).toBe(body.error.resets_at);
    expect(headers.get('x-aragon-plan-resets-at')).toBe(body.error.resets_at);
    expect(headers.get('x-should-retry')).toBe('false');
    expect(headers.get('retry-after')).toBeNull();
  });

  it('reports the token limit that triggered the refusal', async () => {
    const user = member();
    const key = keyFor(user.id);
    updatePlan('free', { monthlyTokenLimit: 100, monthlyRequestLimit: 0, rpmLimit: 0 }, 'a');
    execute(
      'INSERT INTO plan_usage (user_id, window_start, requests, input_tokens, output_tokens, updated_at) VALUES (?, ?, 1, 60, 60, 0)',
      [user.id, windowNow(user.id)],
    );
    const { body } = await refusal(gate(key, user.id));
    expect(body.error).toMatchObject({ code: 'plan_quota_exceeded', limit: 100 });
  });

  it('RPM carries retry_after_s, keeps Retry-After and never sets x-should-retry', async () => {
    const user = member();
    const key = keyFor(user.id);
    updatePlan('free', { rpmLimit: 1, monthlyRequestLimit: 0 }, 'a');
    const t = 1_000_000_000_000;
    gate(key, user.id, t);
    const { headers, body } = await refusal(gate(key, user.id, t + 1000));
    expect(body.error).toMatchObject({
      code: 'plan_rate_limited',
      plan: 'free',
      limit: 1,
      window: 'minute',
      retry_after_s: 59,
    });
    expect(headers.get('retry-after')).toBe('59');
    expect(headers.get('x-should-retry')).toBeNull();
    expect(body.error.message).toMatch(/^plan_rate_limited: your plan allows 1 requests per minute/);
  });

  it('builds upgrade_url from the configured site URL', async () => {
    updateBillingConfig({ siteUrl: 'https://router.example.com' }, adminId);
    const user = member();
    const key = keyFor(user.id);
    updatePlan('free', { monthlyRequestLimit: 1, rpmLimit: 0 }, 'a');
    gate(key, user.id);
    const { body } = await refusal(gate(key, user.id));
    expect(body.error.upgrade_url).toBe('https://router.example.com/console/billing');
  });

  it('names the free plan when the entitlement lookup failed closed', async () => {
    const user = member();
    const key = keyFor(user.id);
    execute('ALTER TABLE billing_plans RENAME TO plans_hidden');
    try {
      for (let i = 0; i < 10; i += 1) gate(key, user.id, 1_000_000_000_000 + i);
      const { body } = await refusal(gate(key, user.id, 1_000_000_000_100));
      expect(body.error).toMatchObject({ plan: 'free', code: 'plan_rate_limited' });
    } finally {
      execute('ALTER TABLE plans_hidden RENAME TO billing_plans');
    }
  });
});

describe('monthly token limit', () => {
  it('refuses once the window has reached the limit, counting only successful calls', () => {
    const user = member();
    const key = keyFor(user.id);
    updatePlan('free', { monthlyTokenLimit: 100, rpmLimit: 0 }, 'a');
    expect(gate(key, user.id).ok).toBe(true);
    persistLog(
      draftFor(
        {
          protocol: 'anthropic',
          path: '/v1/messages',
          model: 'm',
          apiKeyId: key.id,
          stream: false,
        },
        { status: 200, inputTokens: 60, outputTokens: 50 },
      ),
    );
    persistLog(
      draftFor(
        {
          protocol: 'anthropic',
          path: '/v1/messages',
          model: 'm',
          apiKeyId: key.id,
          stream: false,
        },
        { status: 500, inputTokens: 999, outputTokens: 999 },
      ),
    );
    expect(getUsage(user.id, windowNow(user.id))).toMatchObject({
      inputTokens: 60,
      outputTokens: 50,
    });
    const refused = gate(key, user.id);
    expect(refused.ok).toBe(false);
  });
});

describe('RPM', () => {
  it('limits per minute with Retry-After, and rejected requests do not consume the window (RV-7)', () => {
    const user = member();
    const key = keyFor(user.id);
    updatePlan('free', { rpmLimit: 2, monthlyRequestLimit: 3 }, 'a');
    const t = 1_000_000_000_000;
    expect(gate(key, user.id, t).ok).toBe(true);
    expect(gate(key, user.id, t + 1000).ok).toBe(true);
    const limited = gate(key, user.id, t + 2000);
    expect(limited.ok).toBe(false);
    if (limited.ok) return;
    expect(limited.response.headers.get('retry-after')).toBe('58');
    expect(gate(key, user.id, t + 61_000).ok).toBe(true);
    // monthly quota (3) is now spent; the refused call must not occupy the RPM window
    expect(gate(key, user.id, t + 62_000).ok).toBe(false);
    updatePlan('free', { monthlyRequestLimit: 10 }, 'a');
    expect(gate(key, user.id, t + 63_000).ok).toBe(true);
  });
});

describe('refunds', () => {
  it('returns the slot on 5xx but not on 4xx', () => {
    const user = member();
    const key = keyFor(user.id);
    const first = gate(key, user.id);
    const reservation = (first.ok ? first.reservation : null) as PlanReservation;
    finalizePlanRequest(reservation, 400);
    expect(getUsage(user.id, reservation.windowStart).requests).toBe(1);
    finalizePlanRequest(reservation, 502);
    expect(getUsage(user.id, reservation.windowStart).requests).toBe(0);
    finalizePlanRequest(reservation, 500);
    expect(getUsage(user.id, reservation.windowStart).requests).toBe(0);
  });
});

describe('fail closed (B-7)', () => {
  it('applies the free limits when the plan lookup throws, and a 500 if the reservation cannot be made', () => {
    const user = member();
    const key = keyFor(user.id);
    execute('ALTER TABLE billing_plans RENAME TO plans_hidden');
    const result = gate(key, user.id);
    expect(result.ok).toBe(true);
    execute('ALTER TABLE plan_usage RENAME TO usage_hidden');
    const broken = gate(key, user.id);
    expect(broken.ok).toBe(false);
    if (broken.ok) return;
    expect(broken.response.status).toBe(500);
    execute('ALTER TABLE usage_hidden RENAME TO plan_usage');
    execute('ALTER TABLE plans_hidden RENAME TO billing_plans');
  });

  it('never throws out of token metering', () => {
    execute('ALTER TABLE plan_usage RENAME TO usage_hidden');
    expect(() =>
      recordPlanTokens('nonexistent', { inputTokens: 1, outputTokens: 1, status: 200 }),
    ).not.toThrow();
    const user = member();
    const key = keyFor(user.id);
    expect(() =>
      recordPlanTokens(key.id, { inputTokens: 1, outputTokens: 1, status: 200 }),
    ).not.toThrow();
    execute('ALTER TABLE usage_hidden RENAME TO plan_usage');
  });
});

describe('token metering', () => {
  it('skips system keys, administrators and token-less rows', () => {
    const sys = createApiKeyForActor('sys', { userId: adminId, role: 'admin' }, newId(), {
      ownerUserId: null,
    });
    const adminKey = keyFor(adminId, 'a');
    recordPlanTokens(sys.public.id, { inputTokens: 5, outputTokens: 5, status: 200 });
    recordPlanTokens(adminKey.id, { inputTokens: 5, outputTokens: 5, status: 200 });
    const user = member();
    const key = keyFor(user.id);
    recordPlanTokens(key.id, { inputTokens: null, outputTokens: null, status: 200 });
    expect(queryAll('SELECT * FROM plan_usage')).toHaveLength(0);
  });
});

describe('key allowance', () => {
  it('stops at the plan limit, allows again after a revoke, and leaves admin and system keys alone', () => {
    const user = member();
    updatePlan('free', { maxActiveKeys: 2 }, 'a');
    const a = keyFor(user.id, 'a');
    keyFor(user.id, 'b');
    expect(() => keyFor(user.id, 'c')).toThrow(/^plan_key_limit:/);
    revokeApiKey(a.id);
    expect(() => keyFor(user.id, 'c')).not.toThrow();
    expect(() =>
      createApiKeyForActor('for-user', { userId: adminId, role: 'admin' }, newId(), {
        ownerUserId: user.id,
      }),
    ).not.toThrow();
    // the admin-created key counts toward the member's total
    expect(getKeyAllowanceViolation(user.id)).toMatch(/plan_key_limit/);
    expect(() =>
      createApiKeyForActor('sys', { userId: adminId, role: 'admin' }, newId(), {
        ownerUserId: null,
      }),
    ).not.toThrow();
    expect(getKeyAllowanceViolation(adminId)).toBeNull();
  });

  it('keeps existing keys after a downgrade but blocks new ones', () => {
    const user = member();
    applySubscriptionChange({
      userId: user.id,
      next: {
        planId: 'enterprise',
        source: 'admin',
        periodStart: Date.now(),
        periodEnd: null,
        pricePaidCents: 0,
      },
      event: 'admin_grant',
      actor: 't',
    });
    for (let i = 0; i < 4; i += 1) keyFor(user.id, `k${i}`);
    applySubscriptionChange({ userId: user.id, next: null, event: 'admin_revoke', actor: 't' });
    expect(
      queryAll('SELECT id FROM api_keys WHERE owner_user_id = ? AND revoked_at IS NULL', [user.id]),
    ).toHaveLength(4);
    expect(() => keyFor(user.id, 'k5')).toThrow(/plan_key_limit/);
  });
});

describe('media quota multiplier', () => {
  it('scales the capability default by the plan percentage, keeps unlimited unlimited, personal override wins', () => {
    ensureCapabilityCatalog();
    const user = member();
    const capability = queryOne<{ id: string; default_daily_limit: number }>(
      'SELECT id, default_daily_limit FROM capabilities WHERE default_daily_limit > 0 LIMIT 1',
    );
    expect(capability).toBeTruthy();
    const base = Number(capability!.default_daily_limit);
    const scope = { scopeType: 'user' as const, scopeId: user.id };
    expect(resolveDailyLimit(scope, capability!.id as never)).toBe(Math.ceil((base * 50) / 100));
    updatePlan('free', { mediaQuotaPct: 333 }, 'a');
    expect(resolveMediaQuotaPct(user.id)).toBe(333);
    expect(resolveDailyLimit(scope, capability!.id as never)).toBe(Math.ceil((base * 333) / 100));
    execute('UPDATE capabilities SET default_daily_limit = 0 WHERE id = ?', [capability!.id]);
    expect(resolveDailyLimit(scope, capability!.id as never)).toBe(0);
    expect(resolveDailyLimit({ scopeType: 'key', scopeId: 'sys' }, capability!.id as never)).toBe(
      0,
    );
    updateBillingConfig({ enforcement: 'off' }, adminId);
    expect(resolveMediaQuotaPct(user.id)).toBe(100);
  });
});

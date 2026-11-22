import { execute, queryOne } from '@/lib/db';
import { insertRequestLog } from '@/lib/logs';
import { RELAY_PATHS } from '@/lib/upstream';
import type { Protocol } from '@/lib/types';
import { isEnforcementOn, readBillingConfig } from './config';
import { monthStartUtc, nextMonthStartUtc, windowStartOf } from './pricing';
import { resolveEntitlement } from './subscriptions';
import { ensureUsageRow } from './usage';
import type { BillingPlan, Entitlement } from './types';

/**
 * The plan gate (spec 5.6): the point where a subscription becomes an API limit. It runs
 * between model authorisation and `relay`, fails closed (B-7) and never touches an upstream
 * for a refused request (B-8).
 */

/** What a successful gate hands back so the route can refund a failed call. */
export interface PlanReservation {
  userId: string;
  windowStart: number;
}

export type PlanGateResult =
  | { ok: true; reservation: PlanReservation | null }
  | { ok: false; response: Response };

/** Limits applied when the real plan cannot be read (B-7): the default free-plan numbers. */
const FAILED_CLOSED_LIMITS = { requests: 1000, tokens: 200_000, rpm: 10 } as const;

const RPM_WINDOW_MS = 60_000;
const RPM_MAP_CAP = 10_000;
const rpmWindows = new Map<string, number[]>();

/** Test hook: forget every RPM window. */
export function resetRpmWindowsForTests(): void {
  rpmWindows.clear();
}

function recentHits(userId: string, now: number): number[] {
  const hits = (rpmWindows.get(userId) ?? []).filter((at) => now - at < RPM_WINDOW_MS);
  if (hits.length === 0) rpmWindows.delete(userId);
  return hits;
}

function recordHit(userId: string, now: number): void {
  const hits = recentHits(userId, now);
  hits.push(now);
  rpmWindows.delete(userId);
  rpmWindows.set(userId, hits);
  if (rpmWindows.size > RPM_MAP_CAP) {
    const oldest = rpmWindows.keys().next().value;
    if (oldest !== undefined) rpmWindows.delete(oldest);
  }
}

interface EffectiveLimits {
  requests: number;
  tokens: number;
  rpm: number;
}

function limitsOf(plan: BillingPlan | null): EffectiveLimits {
  if (!plan) return { ...FAILED_CLOSED_LIMITS };
  return { requests: plan.monthlyRequestLimit, tokens: plan.monthlyTokenLimit, rpm: plan.rpmLimit };
}

/** Machine-readable part of a 429 (spec 15.3 W2-4); `message` keeps its legacy prefix. */
interface DenyFields {
  code: 'plan_quota_exceeded' | 'plan_rate_limited';
  plan: string;
  limit: number;
  window: 'cycle' | 'minute';
  resets_at?: string;
  retry_after_s?: number;
}

/** Where a refused caller should go to change plan: absolute when `siteUrl` is configured. */
function upgradeUrl(): string {
  try {
    const siteUrl = readBillingConfig().siteUrl;
    return siteUrl ? `${siteUrl}/console/billing` : '/console/billing';
  } catch {
    return '/console/billing';
  }
}

function deny(
  message: string,
  headers: Record<string, string>,
  type = 'rate_limit_error',
  fields?: DenyFields,
): Response {
  const error = fields
    ? { type, message, ...fields, upgrade_url: upgradeUrl() }
    : { type, message };
  return new Response(JSON.stringify({ type: 'error', error }), {
    status: type === 'api_error' ? 500 : 429,
    headers: {
      'content-type': 'application/json; charset=utf-8',
      'cache-control': 'no-store',
      ...headers,
    },
  });
}

function protocolOf(request: Request): Protocol {
  return new URL(request.url).pathname.endsWith('/chat/completions') ? 'openai' : 'anthropic';
}

/** Best-effort audit row for a refused request (same shape as `tier_denied`). */
function recordPlanDenial(
  request: Request,
  apiKeyId: string,
  model: unknown,
  reason: 'plan_rate_limited' | 'plan_quota_exceeded',
): void {
  const protocol = protocolOf(request);
  try {
    insertRequestLog({
      protocol,
      path: RELAY_PATHS[protocol],
      model: typeof model === 'string' ? model.slice(0, 200) : '',
      upstream: null,
      status: 429,
      latencyMs: 0,
      inputTokens: null,
      outputTokens: null,
      apiKeyId,
      error: reason,
      stream: false,
    });
  } catch (error) {
    console.error('[billing] unable to persist the plan denial log:', error);
  }
}

/** Atomically take one request slot; `null` = taken, otherwise why it was refused. */
function reserveRequest(
  userId: string,
  windowStart: number,
  limits: EffectiveLimits,
  now: number,
): 'requests' | 'tokens' | null {
  ensureUsageRow(userId, windowStart, now);
  const taken = execute(
    `UPDATE plan_usage SET requests = requests + 1, updated_at = ?
      WHERE user_id = ? AND window_start = ?
        AND (? = 0 OR requests + 1 <= ?)
        AND (? = 0 OR input_tokens + output_tokens < ?)`,
    [now, userId, windowStart, limits.requests, limits.requests, limits.tokens, limits.tokens],
  ).changes;
  if (taken === 1) return null;
  const row = queryOne<{ requests: number }>(
    'SELECT requests FROM plan_usage WHERE user_id = ? AND window_start = ?',
    [userId, windowStart],
  );
  const used = row ? Number(row.requests) : 0;
  return limits.requests > 0 && used + 1 > limits.requests ? 'requests' : 'tokens';
}

function resolveOrFailClosed(userId: string, now: number): Entitlement {
  try {
    return resolveEntitlement(userId, now);
  } catch (error) {
    console.error('[billing] entitlement lookup failed; applying free limits:', error);
    return {
      plan: null as never,
      subscription: null,
      exempt: false,
      windowStart: monthStartUtc(now),
      failedClosed: true,
    };
  }
}

function resetIso(entitlement: Entitlement, now: number): string {
  const sub = entitlement.subscription;
  const end = sub ? windowStartOf(sub, now) + 30 * 86_400_000 : nextMonthStartUtc(now);
  return new Date(end).toISOString();
}

function rpmDenial(userId: string, limit: number, planId: string, now: number): Response | null {
  const hits = recentHits(userId, now);
  if (limit <= 0 || hits.length < limit) return null;
  const oldest = Math.min(...hits);
  const retry = Math.max(1, Math.ceil((oldest + RPM_WINDOW_MS - now) / 1000));
  return deny(
    `plan_rate_limited: your plan allows ${limit} requests per minute`,
    { 'retry-after': String(retry) },
    'rate_limit_error',
    { code: 'plan_rate_limited', plan: planId, limit, window: 'minute', retry_after_s: retry },
  );
}

/**
 * Decide whether a key's owner may make one more LLM request. Order matters: the only
 * database write (the atomic reservation) comes last, so a refused request costs nothing.
 *
 * @param request the inbound request (path is read for the audit row).
 * @param apiKey the authenticated key; `ownerUserId === null` is a system key (exempt).
 * @param model the parsed `body.model`, for the audit row only.
 */
export function authorizePlanUsage(
  request: Request,
  apiKey: { id: string; ownerUserId: string | null },
  model: unknown,
  now: number = Date.now(),
): PlanGateResult {
  if (apiKey.ownerUserId === null) return { ok: true, reservation: null };
  const userId = apiKey.ownerUserId;
  const enforcing = isEnforcementOn();
  const entitlement = resolveOrFailClosed(userId, now);
  if (entitlement.exempt) return { ok: true, reservation: null };
  const limits = enforcing
    ? limitsOf(entitlement.failedClosed ? null : entitlement.plan)
    : { requests: 0, tokens: 0, rpm: 0 };

  const planId = entitlement.failedClosed ? 'free' : entitlement.plan.id;
  const rpmResponse = rpmDenial(userId, limits.rpm, planId, now);
  if (rpmResponse) {
    recordPlanDenial(request, apiKey.id, model, 'plan_rate_limited');
    return { ok: false, response: rpmResponse };
  }
  let refusal: 'requests' | 'tokens' | null;
  try {
    refusal = reserveRequest(userId, entitlement.windowStart, limits, now);
  } catch (error) {
    console.error('[billing] unable to reserve plan usage:', error);
    return { ok: false, response: deny('internal error while checking the plan', {}, 'api_error') };
  }
  if (refusal) {
    recordPlanDenial(request, apiKey.id, model, 'plan_quota_exceeded');
    const limit = refusal === 'requests' ? limits.requests : limits.tokens;
    const what = refusal === 'requests' ? `request limit of ${limit}` : `token limit of ${limit}`;
    const resetsAt = resetIso(entitlement, now);
    return {
      ok: false,
      response: deny(
        `plan_quota_exceeded: monthly ${what} reached; upgrade or wait until ${resetsAt}`,
        {
          'x-aragon-plan': planId,
          'x-aragon-plan-resets-at': resetsAt,
          // Official SDKs retry 429 by default whether or not Retry-After is present.
          'x-should-retry': 'false',
        },
        'rate_limit_error',
        { code: 'plan_quota_exceeded', plan: planId, limit, window: 'cycle', resets_at: resetsAt },
      ),
    };
  }
  recordHit(userId, now);
  return { ok: true, reservation: { userId, windowStart: entitlement.windowStart } };
}

/** Give the request slot back when the upstream or the gateway failed (5xx). */
export function finalizePlanRequest(reservation: PlanReservation | null, status: number): void {
  if (!reservation || status < 500) return;
  try {
    execute(
      'UPDATE plan_usage SET requests = requests - 1 ' +
        'WHERE user_id = ? AND window_start = ? AND requests > 0',
      [reservation.userId, reservation.windowStart],
    );
  } catch (error) {
    console.warn('[billing] unable to refund a plan request:', error);
  }
}

/**
 * Plan multiplier of the media daily quota for an account (100 = the capability default).
 * Any failure reads as 100 so a billing problem can never shrink or break the media plane.
 */
export function resolveMediaQuotaPct(userId: string, now: number = Date.now()): number {
  try {
    if (!isEnforcementOn()) return 100;
    const entitlement = resolveEntitlement(userId, now);
    return entitlement.exempt ? 100 : entitlement.plan.mediaQuotaPct;
  } catch {
    return 100;
  }
}

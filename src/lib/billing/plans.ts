import { execute, getDb, queryAll, queryOne, withTransaction } from '@/lib/db';
import { isUserTier, DEFAULT_USER_TIER, USER_TIERS, type UserTier } from '@/lib/types';
import { BILLING_SEED_SQL } from './schema';
import { appendEvent } from './events';
import { BillingError, badRequest } from './errors';
import { isPlanId, type BillingPlan, type PlanId } from './types';

/** Plan catalogue repository (spec 3.1, 7.3). The four ids are fixed; attributes are data. */

interface PlanRow {
  id: PlanId;
  name_zh: string;
  name_en: string;
  description_zh: string;
  description_en: string;
  price_cents: number;
  period_days: number;
  tier: string;
  monthly_request_limit: number;
  monthly_token_limit: number;
  rpm_limit: number;
  max_active_keys: number;
  media_quota_pct: number;
  highlight: number;
  enabled: number;
  is_default: number;
  sort_order: number;
  created_at: number;
  updated_at: number;
}

function toPlan(row: PlanRow): BillingPlan {
  return {
    id: row.id,
    nameZh: String(row.name_zh),
    nameEn: String(row.name_en),
    descriptionZh: String(row.description_zh),
    descriptionEn: String(row.description_en),
    priceCents: Number(row.price_cents),
    periodDays: Number(row.period_days),
    tier: isUserTier(row.tier) ? row.tier : DEFAULT_USER_TIER,
    monthlyRequestLimit: Number(row.monthly_request_limit),
    monthlyTokenLimit: Number(row.monthly_token_limit),
    rpmLimit: Number(row.rpm_limit),
    maxActiveKeys: Number(row.max_active_keys),
    mediaQuotaPct: Number(row.media_quota_pct),
    highlight: Number(row.highlight) === 1,
    enabled: Number(row.enabled) === 1,
    isDefault: Number(row.is_default) === 1,
    sortOrder: Number(row.sort_order),
    createdAt: Number(row.created_at),
    updatedAt: Number(row.updated_at),
  };
}

/** Insert the four default plans that are missing. Idempotent: never overwrites an edit. */
export function ensureBillingSeed(): void {
  getDb().exec(BILLING_SEED_SQL);
}

/** All plans, cheapest first. */
export function listPlans(): BillingPlan[] {
  return queryAll<PlanRow>(
    'SELECT * FROM billing_plans ORDER BY sort_order ASC, price_cents ASC',
  ).map(toPlan);
}

/** One plan, or `null` for an unknown id. */
export function getPlan(id: string): BillingPlan | null {
  if (!isPlanId(id)) return null;
  const row = queryOne<PlanRow>('SELECT * FROM billing_plans WHERE id = ?', [id]);
  return row ? toPlan(row) : null;
}

/** The plan a user without a subscription is on. */
export function getDefaultPlan(): BillingPlan | null {
  const row = queryOne<PlanRow>('SELECT * FROM billing_plans WHERE is_default = 1 LIMIT 1');
  return row ? toPlan(row) : null;
}

/** Initial `users.tier` of a new account: the free plan's tier, `basic` if unseeded. */
export function getDefaultPlanTier(): UserTier {
  const row = queryOne<{ tier: string }>(
    'SELECT tier FROM billing_plans WHERE is_default = 1 LIMIT 1',
  );
  return row && isUserTier(row.tier) ? row.tier : DEFAULT_USER_TIER;
}

/** Number of non-admin users currently on each plan (cheap, one GROUP BY). */
export function countSubscribersByPlan(): Record<PlanId, number> {
  const counts: Record<PlanId, number> = { free: 0, basic: 0, advanced: 0, enterprise: 0 };
  const rows = queryAll<{ plan_id: PlanId; n: number }>(
    'SELECT plan_id, COUNT(*) AS n FROM subscriptions GROUP BY plan_id',
  );
  for (const row of rows) if (isPlanId(row.plan_id)) counts[row.plan_id] = Number(row.n);
  return counts;
}

export interface PlanPatch {
  nameZh?: unknown;
  nameEn?: unknown;
  descriptionZh?: unknown;
  descriptionEn?: unknown;
  priceCents?: unknown;
  periodDays?: unknown;
  tier?: unknown;
  monthlyRequestLimit?: unknown;
  monthlyTokenLimit?: unknown;
  rpmLimit?: unknown;
  maxActiveKeys?: unknown;
  mediaQuotaPct?: unknown;
  highlight?: unknown;
  enabled?: unknown;
  sortOrder?: unknown;
}

const MAX_PRICE_CENTS = 100_000_00;
const MAX_LIMIT = 2 ** 31 - 1;
const TEXT_MAX = 200;
const DESCRIPTION_MAX = 400;

function intIn(value: unknown, field: string, min: number, max: number): number {
  if (typeof value !== 'number' || !Number.isInteger(value) || value < min || value > max) {
    throw badRequest('invalid_request', `${field} must be an integer between ${min} and ${max}`);
  }
  return value;
}

function textIn(value: unknown, field: string, max: number, required: boolean): string {
  if (typeof value !== 'string') throw badRequest('invalid_request', `${field} must be a string`);
  // eslint-disable-next-line no-control-regex
  const cleaned = value.replace(/[\u0000-\u001f\u007f]/g, '').trim();
  if (required && cleaned.length === 0) {
    throw badRequest('invalid_request', `${field} must not be empty`);
  }
  if (cleaned.length > max) {
    throw badRequest('invalid_request', `${field} must be at most ${max} characters`);
  }
  return cleaned;
}

function boolIn(value: unknown, field: string): boolean {
  if (typeof value !== 'boolean') throw badRequest('invalid_request', `${field} must be a boolean`);
  return value;
}

type Column = [column: string, value: string | number];

/** Validate the patch against `current` and return the column assignments it implies. */
function buildAssignments(current: BillingPlan, patch: PlanPatch): Column[] {
  const out: Column[] = [];
  const isFree = current.id === 'free';
  const lockedForFree = (field: string): never => {
    throw badRequest('free_plan_immutable_field', `${field} cannot be changed on the free plan`);
  };
  const set = <T extends string | number>(column: string, value: T): void => {
    out.push([column, value]);
  };
  if (patch.nameZh !== undefined) set('name_zh', textIn(patch.nameZh, 'nameZh', TEXT_MAX, true));
  if (patch.nameEn !== undefined) set('name_en', textIn(patch.nameEn, 'nameEn', TEXT_MAX, true));
  if (patch.descriptionZh !== undefined) {
    set('description_zh', textIn(patch.descriptionZh, 'descriptionZh', DESCRIPTION_MAX, false));
  }
  if (patch.descriptionEn !== undefined) {
    set('description_en', textIn(patch.descriptionEn, 'descriptionEn', DESCRIPTION_MAX, false));
  }
  if (patch.priceCents !== undefined) {
    if (isFree && patch.priceCents !== 0) lockedForFree('priceCents');
    set('price_cents', intIn(patch.priceCents, 'priceCents', isFree ? 0 : 1, MAX_PRICE_CENTS));
  }
  if (patch.enabled !== undefined) {
    const enabled = boolIn(patch.enabled, 'enabled');
    if (isFree && enabled) lockedForFree('enabled');
    set('enabled', enabled ? 1 : 0);
  }
  if (patch.periodDays !== undefined)
    set('period_days', intIn(patch.periodDays, 'periodDays', 1, 366));
  if (patch.tier !== undefined) {
    if (!isUserTier(patch.tier)) {
      throw badRequest('invalid_request', `tier must be one of ${USER_TIERS.join(', ')}`);
    }
    set('tier', patch.tier);
  }
  const limits: [keyof PlanPatch, string][] = [
    ['monthlyRequestLimit', 'monthly_request_limit'],
    ['monthlyTokenLimit', 'monthly_token_limit'],
    ['rpmLimit', 'rpm_limit'],
    ['maxActiveKeys', 'max_active_keys'],
  ];
  for (const [field, column] of limits) {
    if (patch[field] !== undefined) set(column, intIn(patch[field], field, 0, MAX_LIMIT));
  }
  if (patch.mediaQuotaPct !== undefined) {
    set('media_quota_pct', intIn(patch.mediaQuotaPct, 'mediaQuotaPct', 1, 10_000));
  }
  if (patch.highlight !== undefined) set('highlight', boolIn(patch.highlight, 'highlight') ? 1 : 0);
  if (patch.sortOrder !== undefined)
    set('sort_order', intIn(patch.sortOrder, 'sortOrder', 0, 1000));
  return out;
}

const NUMERIC_AUDIT_COLUMNS = new Set([
  'price_cents',
  'period_days',
  'monthly_request_limit',
  'monthly_token_limit',
  'rpm_limit',
  'max_active_keys',
  'media_quota_pct',
  'highlight',
  'enabled',
  'sort_order',
  'tier',
]);

function describeChanges(before: BillingPlan, assignments: Column[]): string {
  const prior: Record<string, string | number> = {
    price_cents: before.priceCents,
    period_days: before.periodDays,
    monthly_request_limit: before.monthlyRequestLimit,
    monthly_token_limit: before.monthlyTokenLimit,
    rpm_limit: before.rpmLimit,
    max_active_keys: before.maxActiveKeys,
    media_quota_pct: before.mediaQuotaPct,
    highlight: before.highlight ? 1 : 0,
    enabled: before.enabled ? 1 : 0,
    sort_order: before.sortOrder,
    tier: before.tier,
  };
  const parts = assignments.map(([column, value]) =>
    NUMERIC_AUDIT_COLUMNS.has(column) ? `${column}: ${prior[column]}->${value}` : column,
  );
  return parts.join(', ');
}

/** Re-project `users.tier` for everyone on `planId` after the plan's tier changed (5.4/5.5). */
function reprojectTier(planId: PlanId, tier: UserTier, now: number): void {
  if (planId === 'free') {
    execute(
      `UPDATE users SET tier = ?, updated_at = ?
         WHERE role != 'admin' AND tier != ?
           AND id NOT IN (SELECT user_id FROM subscriptions WHERE plan_id != 'free')`,
      [tier, now, tier],
    );
    return;
  }
  execute(
    `UPDATE users SET tier = ?, updated_at = ?
       WHERE role != 'admin' AND tier != ?
         AND id IN (SELECT user_id FROM subscriptions WHERE plan_id = ?)`,
    [tier, now, tier, planId],
  );
}

/**
 * Edit one plan. A price change never touches running subscriptions (the order snapshot and
 * `price_paid_cents` carry them); a limit change applies at once (the gate reads the row each
 * time); a tier change re-projects `users.tier` of everyone on the plan, atomically.
 *
 * @throws BillingError `invalid_request` / `free_plan_immutable_field` (400), `not_found` (404).
 */
export function updatePlan(
  id: string,
  patch: PlanPatch,
  actor: string,
  now: number = Date.now(),
): BillingPlan {
  const current = getPlan(id);
  if (!current) throw new BillingError('not_found', 'plan not found', 404);
  const assignments = buildAssignments(current, patch);
  if (assignments.length === 0) return current;
  return withTransaction(() => {
    if (patch.highlight === true)
      execute('UPDATE billing_plans SET highlight = 0 WHERE id != ?', [id]);
    const sets = assignments.map(([column]) => `${column} = ?`).join(', ');
    execute(`UPDATE billing_plans SET ${sets}, updated_at = ? WHERE id = ?`, [
      ...assignments.map(([, value]) => value),
      now,
      id,
    ]);
    const updated = getPlan(id) as BillingPlan;
    if (updated.tier !== current.tier) reprojectTier(updated.id, updated.tier, now);
    appendEvent(
      { kind: 'plan_updated', toPlan: id, actor, detail: describeChanges(current, assignments) },
      now,
    );
    return updated;
  });
}

/** Feature bullets generated from the limits, so copy can never drift from enforcement. */
export function planFeatureLines(plan: BillingPlan): { zh: string[]; en: string[] } {
  const num = (value: number): string => value.toLocaleString('en-US');
  const unlimited = (value: number, zh: string, en: string): [string, string] =>
    value === 0 ? [`${zh}不限`, `Unlimited ${en}`] : [`${zh} ${num(value)}`, `${num(value)} ${en}`];
  const [reqZh, reqEn] = unlimited(plan.monthlyRequestLimit, '每月请求数', 'requests / month');
  const [tokZh, tokEn] = unlimited(plan.monthlyTokenLimit, '每月 Token', 'tokens / month');
  const [rpmZh, rpmEn] = unlimited(plan.rpmLimit, '每分钟请求', 'requests / minute');
  const tierZh = { basic: '基础', standard: '标准', premium: '高级' }[plan.tier];
  const keysZh = plan.maxActiveKeys === 0 ? '密钥数量不限' : `最多 ${plan.maxActiveKeys} 个密钥`;
  const keysEn = plan.maxActiveKeys === 0 ? 'Unlimited keys' : `Up to ${plan.maxActiveKeys} keys`;
  return {
    zh: [`${tierZh}档模型`, reqZh, tokZh, rpmZh, keysZh, `媒体配额 ×${plan.mediaQuotaPct / 100}`],
    en: [
      `${plan.tier} model tier`,
      reqEn,
      tokEn,
      rpmEn,
      keysEn,
      `Media quota ×${plan.mediaQuotaPct / 100}`,
    ],
  };
}

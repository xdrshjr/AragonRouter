import {
  MODEL_TIERS,
  type AdminPlan,
  type AdminPlanPatch,
  type ModelTier,
} from '@/components/console/api';
import {
  centsToYuanText,
  parseYuanToCents,
} from '@/components/console/billing/billing-format';
import type { MessageKey } from '@/i18n/types';

/**
 * One plan's editable draft and the partial update it produces.
 *
 * The draft holds text (a half-typed number must be representable), the validation mirrors the
 * server's bounds so a bad value is explained before a request is made, and the patch contains
 * only the fields that changed - which is also what lets the save button stay off until there
 * is something to save. The free plan's price and "purchasable" flag are fixed by the server
 * and are never part of a patch.
 */

export const PRICE_MAX_CENTS = 10_000_000;
export const LIMIT_MAX = 2_147_483_647;
export const MEDIA_PCT_MIN = 1;
export const MEDIA_PCT_MAX = 10_000;
export const PERIOD_DAYS_MIN = 1;
export const PERIOD_DAYS_MAX = 366;
export const NAME_MAX_LENGTH = 40;
export const DESCRIPTION_MAX_LENGTH = 200;

export interface PlanDraft {
  nameZh: string;
  nameEn: string;
  descriptionZh: string;
  descriptionEn: string;
  /** Price in yuan as typed (`0.10`). */
  price: string;
  periodDays: string;
  tier: ModelTier;
  monthlyRequestLimit: string;
  monthlyTokenLimit: string;
  rpmLimit: string;
  maxActiveKeys: string;
  mediaQuotaPct: string;
  highlight: boolean;
  enabled: boolean;
}

export function draftOf(plan: AdminPlan): PlanDraft {
  return {
    nameZh: plan.nameZh,
    nameEn: plan.nameEn,
    descriptionZh: plan.descriptionZh,
    descriptionEn: plan.descriptionEn,
    price: centsToYuanText(plan.priceCents),
    periodDays: String(plan.periodDays),
    tier: plan.tier,
    monthlyRequestLimit: String(plan.monthlyRequestLimit),
    monthlyTokenLimit: String(plan.monthlyTokenLimit),
    rpmLimit: String(plan.rpmLimit),
    maxActiveKeys: String(plan.maxActiveKeys),
    mediaQuotaPct: String(plan.mediaQuotaPct),
    highlight: plan.highlight,
    enabled: plan.enabled,
  };
}

export type PlanDraftField = keyof PlanDraft;
export type PlanDraftErrors = Partial<Record<PlanDraftField, MessageKey>>;

function wholeNumber(text: string): number | null {
  const trimmed = text.trim();
  return /^\d{1,10}$/.test(trimmed) ? Number(trimmed) : null;
}

function inRange(text: string, min: number, max: number): boolean {
  const value = wholeNumber(text);
  return value !== null && value >= min && value <= max;
}

type NumericField =
  | 'periodDays'
  | 'monthlyRequestLimit'
  | 'monthlyTokenLimit'
  | 'rpmLimit'
  | 'maxActiveKeys'
  | 'mediaQuotaPct';

const LIMIT_FIELDS = [
  'monthlyRequestLimit',
  'monthlyTokenLimit',
  'rpmLimit',
  'maxActiveKeys',
] as const;

/** The server's bounds, mirrored. The free plan's price is not validated: it is not editable. */
export function validateDraft(draft: PlanDraft, isFree: boolean): PlanDraftErrors {
  const errors: PlanDraftErrors = {};
  if (draft.nameZh.trim().length === 0 || draft.nameZh.length > NAME_MAX_LENGTH) {
    errors.nameZh = 'billing.admin.plans.errName';
  }
  if (draft.nameEn.trim().length === 0 || draft.nameEn.length > NAME_MAX_LENGTH) {
    errors.nameEn = 'billing.admin.plans.errName';
  }
  if (draft.descriptionZh.length > DESCRIPTION_MAX_LENGTH) {
    errors.descriptionZh = 'billing.admin.plans.errDescription';
  }
  if (draft.descriptionEn.length > DESCRIPTION_MAX_LENGTH) {
    errors.descriptionEn = 'billing.admin.plans.errDescription';
  }
  if (!isFree) {
    const cents = parseYuanToCents(draft.price);
    if (cents === null || cents < 1 || cents > PRICE_MAX_CENTS) {
      errors.price = 'billing.admin.plans.errPrice';
    }
  }
  if (!inRange(draft.periodDays, PERIOD_DAYS_MIN, PERIOD_DAYS_MAX)) {
    errors.periodDays = 'billing.admin.plans.errPeriod';
  }
  for (const field of LIMIT_FIELDS) {
    if (!inRange(draft[field], 0, LIMIT_MAX)) errors[field] = 'billing.admin.plans.errLimit';
  }
  if (!inRange(draft.mediaQuotaPct, MEDIA_PCT_MIN, MEDIA_PCT_MAX)) {
    errors.mediaQuotaPct = 'billing.admin.plans.errMedia';
  }
  if (!(MODEL_TIERS as readonly string[]).includes(draft.tier)) {
    errors.tier = 'billing.admin.plans.errTier';
  }
  return errors;
}

/**
 * The partial update for the fields of `draft` that differ from `plan`. Numeric text is
 * converted here (price to integer cents); invalid text is skipped, because validation has
 * already refused it before the save button is allowed.
 */
export function buildPlanPatch(draft: PlanDraft, plan: AdminPlan): AdminPlanPatch {
  const patch: AdminPlanPatch = {};
  const text = (field: 'nameZh' | 'nameEn' | 'descriptionZh' | 'descriptionEn'): void => {
    if (draft[field] !== plan[field]) patch[field] = draft[field].trim();
  };
  text('nameZh');
  text('nameEn');
  text('descriptionZh');
  text('descriptionEn');
  if (plan.id !== 'free') {
    const cents = parseYuanToCents(draft.price);
    if (cents !== null && cents !== plan.priceCents) patch.priceCents = cents;
    if (draft.enabled !== plan.enabled) patch.enabled = draft.enabled;
  }
  const numbers: ReadonlyArray<readonly [NumericField, string]> = [
    ['periodDays', draft.periodDays],
    ['monthlyRequestLimit', draft.monthlyRequestLimit],
    ['monthlyTokenLimit', draft.monthlyTokenLimit],
    ['rpmLimit', draft.rpmLimit],
    ['maxActiveKeys', draft.maxActiveKeys],
    ['mediaQuotaPct', draft.mediaQuotaPct],
  ];
  for (const [field, raw] of numbers) {
    const value = wholeNumber(raw);
    if (value !== null && value !== plan[field]) patch[field] = value;
  }
  if (draft.tier !== plan.tier) patch.tier = draft.tier;
  if (draft.highlight !== plan.highlight) patch.highlight = draft.highlight;
  return patch;
}

/** True when saving would send something. */
export function isDraftDirty(draft: PlanDraft, plan: AdminPlan): boolean {
  return Object.keys(buildPlanPatch(draft, plan)).length > 0;
}

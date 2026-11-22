import type {
  AdminSubscriptionRow,
  GrantSubscriptionInput,
  PlanId,
  UpdateSubscriptionInput,
} from '@/components/console/api';
import {
  dateInputToEpoch,
  epochToDateInput,
} from '@/components/console/billing/billing-format';
import type { MessageKey } from '@/i18n/types';

/**
 * The drawer's form as a value, and how it turns into the one request the API understands.
 *
 * `PATCH` takes a *subset* (plan, end, extension, usage reset, note), and two of its fields
 * exclude each other, so the builder sends only what the operator actually changed and reports
 * a contradiction (an end date *and* an extension) before any request is made.
 */

/** The server's bounds for a signed extension, in days. */
export const EXTEND_DAYS_MIN = -3650;
export const EXTEND_DAYS_MAX = 3650;
export const NOTE_MAX_LENGTH = 200;

export interface SubscriptionFormValues {
  planId: PlanId;
  /** "Never expires": the end date is ignored. */
  isPermanent: boolean;
  /** `YYYY-MM-DD`, or empty. */
  endDate: string;
  /** Text, signed whole days; empty = no extension. */
  extendDays: string;
  resetUsage: boolean;
  note: string;
}

/** The form a row opens with. A user without a subscription starts on the first paid plan. */
export function formValuesFromRow(
  row: AdminSubscriptionRow,
  fallbackPlan: PlanId = 'basic',
): SubscriptionFormValues {
  const isFree = row.status === 'free' || row.planId === 'free';
  return {
    planId: isFree ? fallbackPlan : row.planId,
    isPermanent: isFree ? true : row.periodEnd === null,
    endDate: epochToDateInput(row.periodEnd),
    extendDays: '',
    resetUsage: false,
    note: '',
  };
}

export type FormProblem =
  | 'billing.admin.form.endInPast'
  | 'billing.admin.form.endRequired'
  | 'billing.admin.form.extendInvalid'
  | 'billing.admin.form.extendConflict'
  | 'billing.admin.form.noteTooLong'
  | 'billing.admin.form.freePlan';

type Built<T> = { ok: true; value: T } | { ok: false; problem: FormProblem & MessageKey };

function parseExtendDays(text: string): number | null | 'invalid' {
  const trimmed = text.trim();
  if (trimmed === '') return null;
  if (!/^[+-]?\d{1,4}$/.test(trimmed)) return 'invalid';
  const value = Number(trimmed);
  return value >= EXTEND_DAYS_MIN && value <= EXTEND_DAYS_MAX ? value : 'invalid';
}

/** The end instant the form names, or the problem with it. `null` = never expires. */
function resolveEnd(values: SubscriptionFormValues, now: number): Built<number | null> {
  if (values.isPermanent) return { ok: true, value: null };
  const end = dateInputToEpoch(values.endDate);
  if (end === null) return { ok: false, problem: 'billing.admin.form.endRequired' };
  if (end <= now) return { ok: false, problem: 'billing.admin.form.endInPast' };
  return { ok: true, value: end };
}

/**
 * The `PATCH` body for the changes in `values`, or `null` when there is nothing to save.
 * Only changed fields are included; `periodEnd` and `extendDays` never travel together.
 */
export function buildUpdatePatch(
  values: SubscriptionFormValues,
  row: AdminSubscriptionRow,
  now: number,
): Built<UpdateSubscriptionInput | null> {
  const patch: UpdateSubscriptionInput = {};
  if (values.planId !== row.planId) patch.planId = values.planId;

  const endChanged = values.isPermanent
    ? row.periodEnd !== null
    : values.endDate !== epochToDateInput(row.periodEnd);
  if (endChanged) {
    const end = resolveEnd(values, now);
    if (!end.ok) return end;
    patch.periodEnd = end.value;
  }

  const extension = parseExtendDays(values.extendDays);
  if (extension === 'invalid') return { ok: false, problem: 'billing.admin.form.extendInvalid' };
  if (extension !== null && extension !== 0) {
    if (patch.periodEnd !== undefined) {
      return { ok: false, problem: 'billing.admin.form.extendConflict' };
    }
    patch.extendDays = extension;
  }

  if (values.resetUsage) patch.resetUsage = true;
  const note = values.note.trim();
  if (note.length > NOTE_MAX_LENGTH) {
    return { ok: false, problem: 'billing.admin.form.noteTooLong' };
  }
  if (note.length > 0) patch.note = note;
  return { ok: true, value: Object.keys(patch).length === 0 ? null : patch };
}

/** The `POST` body that grants a subscription to a user who has none. */
export function buildGrantInput(
  userId: string,
  values: SubscriptionFormValues,
  now: number,
): Built<GrantSubscriptionInput> {
  if (values.planId === 'free') return { ok: false, problem: 'billing.admin.form.freePlan' };
  const end = resolveEnd(values, now);
  if (!end.ok) return end;
  const note = values.note.trim();
  if (note.length > NOTE_MAX_LENGTH) {
    return { ok: false, problem: 'billing.admin.form.noteTooLong' };
  }
  const input: GrantSubscriptionInput = { userId, planId: values.planId, periodEnd: end.value };
  if (note.length > 0) input.note = note;
  return { ok: true, value: input };
}

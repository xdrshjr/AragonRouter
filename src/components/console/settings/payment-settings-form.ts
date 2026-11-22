import {
  PAY_TYPES,
  type BillingConfigPatch,
  type BillingConfigView,
  type PayType,
} from '@/components/console/api';
import type { MessageKey } from '@/i18n/types';

/**
 * The pure half of the "Payment and subscriptions" settings card: what the form holds, what
 * counts as a change, what a save sends, and what is still missing before real payment can be
 * switched on.
 *
 * One rule shapes all of it: **the merchant secret never comes back from the server**, so the
 * form never holds one except the replacement the operator is typing. `formValuesOf` always
 * starts it empty, a save sends `zpay.key` only when something was typed, and an empty field
 * therefore means "keep the stored secret".
 */

/** What the operator types to confirm real payment (the API's `confirm` value). */
export const ZPAY_CONFIRM_WORD = 'ZPAY';

export interface PaymentFormValues {
  paymentMode: 'mock' | 'zpay';
  enforcement: 'on' | 'off';
  siteUrl: string;
  /** Text, so a half-typed number is representable. */
  orderTtlMinutes: string;
  apiUrl: string;
  pid: string;
  /** The replacement secret being typed; empty = keep the stored one. */
  key: string;
  channels: PayType[];
  verifyWithQuery: boolean;
}

export const DEFAULT_PAYMENT_FORM: PaymentFormValues = {
  paymentMode: 'mock',
  enforcement: 'on',
  siteUrl: '',
  orderTtlMinutes: '30',
  apiUrl: '',
  pid: '',
  key: '',
  channels: [...PAY_TYPES],
  verifyWithQuery: true,
};

/** The form for a stored configuration; the secret field is always empty. */
export function formValuesOf(config: BillingConfigView | null): PaymentFormValues {
  if (config === null) return { ...DEFAULT_PAYMENT_FORM };
  return {
    paymentMode: config.paymentMode,
    enforcement: config.enforcement,
    siteUrl: config.siteUrl,
    orderTtlMinutes: String(config.orderTtlMinutes),
    apiUrl: config.zpay.apiUrl,
    pid: config.zpay.pid,
    key: '',
    channels: [...config.zpay.channels],
    verifyWithQuery: config.zpay.verifyWithQuery,
  };
}

function sameChannels(a: readonly PayType[], b: readonly PayType[]): boolean {
  return a.length === b.length && a.every((channel) => b.includes(channel));
}

/** True when the form differs from what is stored (a typed secret counts). */
export function isPaymentFormDirty(
  values: PaymentFormValues,
  config: BillingConfigView | null,
): boolean {
  if (config === null) return false;
  const stored = formValuesOf(config);
  return (
    values.key.length > 0 ||
    values.paymentMode !== stored.paymentMode ||
    values.enforcement !== stored.enforcement ||
    values.siteUrl.trim() !== stored.siteUrl ||
    values.orderTtlMinutes.trim() !== stored.orderTtlMinutes ||
    values.apiUrl.trim() !== stored.apiUrl ||
    values.pid.trim() !== stored.pid ||
    values.verifyWithQuery !== stored.verifyWithQuery ||
    !sameChannels(values.channels, stored.channels)
  );
}

/** Switching from simulated to real payment is the one change that needs the `ZPAY` word. */
export function needsZpayConfirmation(
  values: PaymentFormValues,
  config: BillingConfigView | null,
): boolean {
  return values.paymentMode === 'zpay' && config?.paymentMode !== 'zpay';
}

/** Leaving real payment: orders already in flight are still settled by their callbacks. */
export function isLeavingZpay(
  values: PaymentFormValues,
  config: BillingConfigView | null,
): boolean {
  return values.paymentMode === 'mock' && config?.paymentMode === 'zpay';
}

/** The typed confirmation, compared exactly (after trimming the edges). */
export function isConfirmWordMatch(typed: string): boolean {
  return typed.trim() === ZPAY_CONFIRM_WORD;
}

/** What real payment still lacks. `key` counts as present when one is stored or being typed. */
export type MissingField = 'siteUrl' | 'apiUrl' | 'pid' | 'key';

export const MISSING_FIELD_KEYS: Readonly<Record<MissingField, MessageKey>> = {
  siteUrl: 'billing.settings.missingSiteUrl',
  apiUrl: 'billing.settings.missingApiUrl',
  pid: 'billing.settings.missingPid',
  key: 'billing.settings.missingKey',
};

export function missingZpayFields(
  values: PaymentFormValues,
  config: BillingConfigView | null,
): MissingField[] {
  const missing: MissingField[] = [];
  if (values.siteUrl.trim().length === 0) missing.push('siteUrl');
  if (values.apiUrl.trim().length === 0) missing.push('apiUrl');
  if (values.pid.trim().length === 0) missing.push('pid');
  if (values.key.length === 0 && config?.zpay.keyConfigured !== true) missing.push('key');
  return missing;
}

export type PaymentFormErrors = Partial<
  Record<'siteUrl' | 'apiUrl' | 'pid' | 'orderTtlMinutes' | 'channels', MessageKey>
>;

const HTTP_URL = /^https?:\/\/[^\s/?#]+(?::\d+)?(?:\/[^\s?#]*)?$/i;
const PID_PATTERN = /^[A-Za-z0-9_-]{1,32}$/;
const TTL_MIN = 5;
const TTL_MAX = 1440;

/** The server's own validation, mirrored so the operator hears about it before saving. */
export function validatePaymentForm(values: PaymentFormValues): PaymentFormErrors {
  const errors: PaymentFormErrors = {};
  const siteUrl = values.siteUrl.trim();
  if (siteUrl.length > 0 && !HTTP_URL.test(siteUrl)) errors.siteUrl = 'billing.settings.errSiteUrl';
  const apiUrl = values.apiUrl.trim();
  if (apiUrl.length > 0 && !HTTP_URL.test(apiUrl)) errors.apiUrl = 'billing.settings.errApiUrl';
  const pid = values.pid.trim();
  if (pid.length > 0 && !PID_PATTERN.test(pid)) errors.pid = 'billing.settings.errPid';
  const ttl = Number(values.orderTtlMinutes.trim());
  if (!Number.isInteger(ttl) || ttl < TTL_MIN || ttl > TTL_MAX) {
    errors.orderTtlMinutes = 'billing.settings.errTtl';
  }
  if (values.channels.length === 0) errors.channels = 'billing.settings.errChannels';
  return errors;
}

/** `https://host/` -> `https://host`: the server stores the address without a trailing slash. */
function trimSlash(value: string): string {
  return value.trim().replace(/\/+$/, '');
}

function zpayPatch(
  values: PaymentFormValues,
  stored: PaymentFormValues,
): NonNullable<BillingConfigPatch['zpay']> {
  const zpay: NonNullable<BillingConfigPatch['zpay']> = {};
  if (trimSlash(values.apiUrl) !== stored.apiUrl) zpay.apiUrl = trimSlash(values.apiUrl);
  if (values.pid.trim() !== stored.pid) zpay.pid = values.pid.trim();
  if (values.key.length > 0) zpay.key = values.key;
  if (!sameChannels(values.channels, stored.channels)) zpay.channels = [...values.channels];
  if (values.verifyWithQuery !== stored.verifyWithQuery) {
    zpay.verifyWithQuery = values.verifyWithQuery;
  }
  return zpay;
}

/**
 * The body of `PATCH /api/admin/billing/config`: only what changed. `zpay.key` is present only
 * when a replacement was typed (omitting it keeps the stored secret), and `confirm` carries the
 * word exactly when the mode is switched to real payment.
 */
export function buildConfigPatch(
  values: PaymentFormValues,
  config: BillingConfigView | null,
  confirmWord: string = ZPAY_CONFIRM_WORD,
): BillingConfigPatch {
  const stored = formValuesOf(config);
  const patch: BillingConfigPatch = {};
  if (values.paymentMode !== stored.paymentMode) patch.paymentMode = values.paymentMode;
  if (needsZpayConfirmation(values, config)) patch.confirm = confirmWord;
  if (values.enforcement !== stored.enforcement) patch.enforcement = values.enforcement;
  if (trimSlash(values.siteUrl) !== stored.siteUrl) patch.siteUrl = trimSlash(values.siteUrl);
  if (values.orderTtlMinutes.trim() !== stored.orderTtlMinutes) {
    patch.orderTtlMinutes = Number(values.orderTtlMinutes.trim());
  }
  const zpay = zpayPatch(values, stored);
  if (Object.keys(zpay).length > 0) patch.zpay = zpay;
  return patch;
}

/** The notify URL the merchant console must be given, as the server will compute it. */
export function previewNotifyUrl(siteUrl: string): string {
  const base = trimSlash(siteUrl);
  return base.length === 0 ? '' : `${base}/api/billing/zpay/notify`;
}

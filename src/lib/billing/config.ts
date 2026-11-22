import { open, seal } from '@/lib/crypto';
import { queryOne } from '@/lib/db';
import { deleteSetting, readSetting, writeSetting } from '@/lib/settings';
import { appendEvent } from './events';
import { BillingError, badRequest, conflict } from './errors';
import { ZPAY_CHANNELS, type PaymentMode, type PayType } from './types';

/**
 * Payment configuration (spec 8.2). Stored in `settings` so the administrator can change it in
 * the console without a restart; the only secret (the ZPay merchant key) is `seal()`ed and
 * never leaves this module in plaintext except through {@link readZPayCredentials} (B-4).
 */

const K = {
  mode: 'billing.payment_mode',
  enforcement: 'billing.enforcement',
  siteUrl: 'billing.site_url',
  ttl: 'billing.order_ttl_minutes',
  apiUrl: 'billing.zpay.api_url',
  pid: 'billing.zpay.pid',
  keyEnc: 'billing.zpay.key_enc',
  keyHint: 'billing.zpay.key_hint',
  channels: 'billing.zpay.channels',
  verify: 'billing.zpay.verify_query',
  updatedAt: 'billing.updated_at',
} as const;

export const NOTIFY_PATH = '/api/billing/zpay/notify';
export const DEFAULT_ORDER_TTL_MINUTES = 30;

export type EnforcementMode = 'on' | 'off';

export interface BillingConfig {
  paymentMode: PaymentMode;
  enforcement: EnforcementMode;
  siteUrl: string;
  orderTtlMinutes: number;
  zpay: {
    apiUrl: string;
    pid: string;
    keyConfigured: boolean;
    keyHint: string;
    channels: Exclude<PayType, 'mock'>[];
    verifyWithQuery: boolean;
  };
  updatedAt: number | null;
}

export interface BillingConfigPublic extends BillingConfig {
  notifyUrl: string;
  readiness: { zpayReady: boolean; missing: string[] };
  warnings?: string[];
}

/** PD-2: "root administrator" is every `admin`; the check lives here so it changes in one place. */
export function assertBillingConfigAdmin(user: { role: string }): void {
  if (user.role !== 'admin') throw new BillingError('forbidden', 'forbidden', 403);
}

function readChannels(): Exclude<PayType, 'mock'>[] {
  const raw = readSetting(K.channels);
  if (raw === null) return [...ZPAY_CHANNELS];
  return raw
    .split(',')
    .map((part) => part.trim())
    .filter((part): part is Exclude<PayType, 'mock'> =>
      (ZPAY_CHANNELS as readonly string[]).includes(part),
    );
}

/** The current configuration with the key reduced to a configured flag and a hint. */
export function readBillingConfig(): BillingConfig {
  const ttl = Number(readSetting(K.ttl));
  const updated = Number(readSetting(K.updatedAt));
  return {
    paymentMode: readSetting(K.mode) === 'zpay' ? 'zpay' : 'mock',
    enforcement: readSetting(K.enforcement) === 'off' ? 'off' : 'on',
    siteUrl: readSetting(K.siteUrl) ?? '',
    orderTtlMinutes:
      Number.isInteger(ttl) && ttl >= 5 && ttl <= 1440 ? ttl : DEFAULT_ORDER_TTL_MINUTES,
    zpay: {
      apiUrl: readSetting(K.apiUrl) ?? '',
      pid: readSetting(K.pid) ?? '',
      keyConfigured: (readSetting(K.keyEnc) ?? '') !== '',
      keyHint: readSetting(K.keyHint) ?? '',
      channels: readChannels(),
      verifyWithQuery: readSetting(K.verify) !== '0',
    },
    updatedAt: Number.isFinite(updated) && updated > 0 ? updated : null,
  };
}

export interface ZPayCredentials {
  apiUrl: string;
  pid: string;
  key: string;
}

/**
 * The decrypted merchant credentials, or `null` when any of the three parts is missing.
 * Deliberately independent of the payment mode (RV-2): in-flight real payments must still be
 * settled after the administrator switches back to mock.
 */
export function readZPayCredentials(): ZPayCredentials | null {
  const apiUrl = readSetting(K.apiUrl) ?? '';
  const pid = readSetting(K.pid) ?? '';
  const sealed = readSetting(K.keyEnc) ?? '';
  if (!apiUrl || !pid || !sealed) return null;
  return { apiUrl, pid, key: open(sealed) };
}

/** Whether enforcement is on; a missing or unknown value reads as `on`. */
export function isEnforcementOn(): boolean {
  return readSetting(K.enforcement) !== 'off';
}

/** The notify URL ZPay must be told about, or `''` while the site URL is unset. */
export function buildNotifyUrl(siteUrl: string): string {
  return siteUrl ? `${siteUrl}${NOTIFY_PATH}` : '';
}

/** What is missing for the real payment mode to work (keys of the patch body). */
export function computeMissing(config: BillingConfig): string[] {
  const missing: string[] = [];
  if (!config.zpay.apiUrl) missing.push('apiUrl');
  if (!config.zpay.pid) missing.push('pid');
  if (!config.zpay.keyConfigured) missing.push('key');
  if (!config.siteUrl) missing.push('siteUrl');
  if (config.zpay.channels.length === 0) missing.push('channels');
  return missing;
}

/** Public projection: never carries the key, only `keyConfigured` and the masked hint. */
export function toPublicConfig(config: BillingConfig = readBillingConfig()): BillingConfigPublic {
  const missing = computeMissing(config);
  return {
    ...config,
    notifyUrl: buildNotifyUrl(config.siteUrl),
    readiness: { zpayReady: missing.length === 0, missing },
  };
}

function normalizeHttpUrl(value: unknown, field: string, allowPath: boolean): string {
  if (typeof value !== 'string') throw badRequest('invalid_request', `${field} must be a string`);
  const trimmed = value.trim();
  let url: URL;
  try {
    url = new URL(trimmed);
  } catch {
    throw badRequest('invalid_request', `${field} must be an http(s) URL`);
  }
  if (!['http:', 'https:'].includes(url.protocol) || url.hostname === '') {
    throw badRequest('invalid_request', `${field} must be an http(s) URL`);
  }
  if (url.search !== '' || url.hash !== '' || url.username !== '' || url.password !== '') {
    throw badRequest('invalid_request', `${field} must not contain credentials, query or hash`);
  }
  if (!allowPath && url.pathname !== '/' && url.pathname !== '') {
    throw badRequest('invalid_request', `${field} must not contain a path`);
  }
  if (trimmed.length > 200) throw badRequest('invalid_request', `${field} is too long`);
  return `${url.origin}${url.pathname === '/' ? '' : url.pathname.replace(/\/+$/, '')}`;
}

export interface BillingConfigPatch {
  paymentMode?: unknown;
  enforcement?: unknown;
  siteUrl?: unknown;
  orderTtlMinutes?: unknown;
  confirm?: unknown;
  zpay?: {
    apiUrl?: unknown;
    pid?: unknown;
    key?: unknown;
    channels?: unknown;
    verifyWithQuery?: unknown;
  };
}

interface Validated {
  settings: Array<[string, string | null]>;
  changed: string[];
  mode: PaymentMode;
  merged: BillingConfig;
  clearsKey: boolean;
}

function validateChannels(value: unknown): Exclude<PayType, 'mock'>[] {
  if (!Array.isArray(value) || value.length === 0) {
    throw badRequest('invalid_request', 'channels must be a non-empty array');
  }
  const out = new Set<Exclude<PayType, 'mock'>>();
  for (const item of value) {
    if (!(ZPAY_CHANNELS as readonly unknown[]).includes(item)) {
      throw badRequest(
        'invalid_request',
        `channels must be a subset of ${ZPAY_CHANNELS.join(', ')}`,
      );
    }
    out.add(item as Exclude<PayType, 'mock'>);
  }
  return [...out];
}

function validateKey(value: unknown): string {
  // eslint-disable-next-line no-control-regex
  if (typeof value !== 'string' || !/^[^\s\u0000-\u001f\u007f]{6,128}$/.test(value)) {
    throw badRequest('invalid_request', 'zpay.key must be 6-128 characters without whitespace');
  }
  return value;
}

function validateZPay(zpay: NonNullable<BillingConfigPatch['zpay']>, out: Validated): void {
  const merged = out.merged.zpay;
  if (zpay.apiUrl !== undefined) {
    merged.apiUrl = normalizeHttpUrl(zpay.apiUrl, 'zpay.apiUrl', true);
    out.settings.push([K.apiUrl, merged.apiUrl]);
    out.changed.push('zpay.apiUrl');
  }
  if (zpay.pid !== undefined) {
    if (typeof zpay.pid !== 'string' || !/^[A-Za-z0-9_-]{1,32}$/.test(zpay.pid.trim())) {
      throw badRequest('invalid_request', 'zpay.pid must be 1-32 characters of [A-Za-z0-9_-]');
    }
    merged.pid = zpay.pid.trim();
    out.settings.push([K.pid, merged.pid]);
    out.changed.push('zpay.pid');
  }
  if (zpay.channels !== undefined) {
    merged.channels = validateChannels(zpay.channels);
    out.settings.push([K.channels, merged.channels.join(',')]);
    out.changed.push('zpay.channels');
  }
  if (zpay.verifyWithQuery !== undefined) {
    if (typeof zpay.verifyWithQuery !== 'boolean') {
      throw badRequest('invalid_request', 'zpay.verifyWithQuery must be a boolean');
    }
    merged.verifyWithQuery = zpay.verifyWithQuery;
    out.settings.push([K.verify, zpay.verifyWithQuery ? '1' : '0']);
    out.changed.push('zpay.verifyWithQuery');
  }
  if (zpay.key === null) {
    merged.keyConfigured = false;
    merged.keyHint = '';
    out.clearsKey = true;
    out.settings.push([K.keyEnc, null], [K.keyHint, null]);
    out.changed.push('zpay.key');
  } else if (zpay.key !== undefined) {
    const key = validateKey(zpay.key);
    merged.keyConfigured = true;
    merged.keyHint = `••••${key.slice(-4)}`;
    out.settings.push([K.keyEnc, seal(key)], [K.keyHint, merged.keyHint]);
    out.changed.push('zpay.key');
  }
}

function validateTop(patch: BillingConfigPatch, out: Validated): void {
  if (patch.paymentMode !== undefined) {
    if (patch.paymentMode !== 'mock' && patch.paymentMode !== 'zpay') {
      throw badRequest('invalid_request', "paymentMode must be 'mock' or 'zpay'");
    }
    out.mode = patch.paymentMode;
    out.merged.paymentMode = patch.paymentMode;
    out.settings.push([K.mode, patch.paymentMode]);
    out.changed.push('paymentMode');
  }
  if (patch.enforcement !== undefined) {
    if (patch.enforcement !== 'on' && patch.enforcement !== 'off') {
      throw badRequest('invalid_request', "enforcement must be 'on' or 'off'");
    }
    out.merged.enforcement = patch.enforcement;
    out.settings.push([K.enforcement, patch.enforcement]);
    out.changed.push('enforcement');
  }
  if (patch.siteUrl !== undefined) {
    out.merged.siteUrl =
      patch.siteUrl === '' ? '' : normalizeHttpUrl(patch.siteUrl, 'siteUrl', true);
    out.settings.push([K.siteUrl, out.merged.siteUrl === '' ? null : out.merged.siteUrl]);
    out.changed.push('siteUrl');
  }
  if (patch.orderTtlMinutes !== undefined) {
    const ttl = patch.orderTtlMinutes;
    if (typeof ttl !== 'number' || !Number.isInteger(ttl) || ttl < 5 || ttl > 1440) {
      throw badRequest('invalid_request', 'orderTtlMinutes must be an integer between 5 and 1440');
    }
    out.merged.orderTtlMinutes = ttl;
    out.settings.push([K.ttl, String(ttl)]);
    out.changed.push('orderTtlMinutes');
  }
}

/** True when a real payment may still arrive: a pending ZPay order or one that just expired. */
export function hasInFlightZPayOrders(now: number, ttlMinutes: number): number {
  const row = queryOne<{ n: number }>(
    `SELECT COUNT(*) AS n FROM payment_orders
       WHERE provider = 'zpay'
         AND (status = 'pending' OR (status = 'expired' AND updated_at >= ?))`,
    [now - ttlMinutes * 60_000],
  );
  return row ? Number(row.n) : 0;
}

function validatePatch(patch: BillingConfigPatch, current: BillingConfig): Validated {
  const out: Validated = {
    settings: [],
    changed: [],
    mode: current.paymentMode,
    merged: { ...current, zpay: { ...current.zpay } },
    clearsKey: false,
  };
  validateTop(patch, out);
  if (patch.zpay !== undefined) {
    if (patch.zpay === null || typeof patch.zpay !== 'object') {
      throw badRequest('invalid_request', 'zpay must be an object');
    }
    validateZPay(patch.zpay, out);
  }
  return out;
}

function assertSwitchAllowed(
  patch: BillingConfigPatch,
  current: BillingConfig,
  checked: Validated,
  now: number,
): void {
  if (checked.clearsKey) {
    const inFlight = hasInFlightZPayOrders(now, current.orderTtlMinutes);
    if (checked.mode === 'zpay' || inFlight > 0) {
      throw conflict(
        'key_in_use',
        'the ZPay key is in use by the payment mode or in-flight orders',
        {
          inFlightOrders: inFlight,
        },
      );
    }
  }
  if (checked.mode === 'zpay') {
    const missing = computeMissing(checked.merged);
    if (missing.length > 0) {
      throw new BillingError('billing_not_configured', 'payment is not configured', 400, {
        missing,
      });
    }
    if (current.paymentMode !== 'zpay' && patch.confirm !== 'ZPAY') {
      throw badRequest(
        'confirmation_required',
        'switching to real payments requires confirm: ZPAY',
      );
    }
  }
}

/**
 * Apply a partial configuration update and audit it (field names only, never values).
 *
 * @throws BillingError `invalid_request` / `confirmation_required` / `billing_not_configured`
 *   (400) and `key_in_use` (409).
 */
export function updateBillingConfig(
  patch: BillingConfigPatch,
  actorId: string,
  now: number = Date.now(),
): BillingConfigPublic {
  const current = readBillingConfig();
  const checked = validatePatch(patch, current);
  assertSwitchAllowed(patch, current, checked, now);
  if (checked.changed.length === 0) return toPublicConfig(current);

  for (const [key, value] of checked.settings) {
    if (value === null) deleteSetting(key);
    else writeSetting(key, value);
  }
  writeSetting(K.updatedAt, String(now));
  const modeChanged = checked.mode !== current.paymentMode;
  appendEvent(
    {
      kind: modeChanged ? 'mode_changed' : 'config_updated',
      fromPlan: modeChanged ? current.paymentMode : null,
      toPlan: modeChanged ? checked.mode : null,
      actor: `admin:${actorId}`,
      detail: checked.changed.join(', '),
    },
    now,
  );
  const result = toPublicConfig();
  if (
    process.env.NODE_ENV === 'production' &&
    result.siteUrl !== '' &&
    !result.siteUrl.startsWith('https://')
  ) {
    result.warnings = ['siteUrl_not_https'];
  }
  return result;
}

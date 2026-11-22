import { vi } from 'vitest';

import { createApiKeyForActor } from '@/lib/apikeys';
import { updateBillingConfig } from '@/lib/billing/config';
import { resetRpmWindowsForTests } from '@/lib/billing/entitlement';
import { createOrder } from '@/lib/billing/create-order';
import { generateSign } from '@/lib/billing/providers/sign';
import { settleOrder } from '@/lib/billing/settle';
import type { PaymentOrder } from '@/lib/billing/types';
import { newId } from '@/lib/crypto';
import { getDb } from '@/lib/db';
import { resetHealthThrottleForTests } from '@/lib/billing/health';
import { stopBillingMaintenanceForTests } from '@/lib/billing/maintenance';
import { bootstrapAdmin, createMemberUser, prepareTestEnv } from '../test-helpers';

export const ZPAY_KEY = 'merchant-secret-key-9f3a';
export const ZPAY_PID = '1001';
export const ZPAY_API = 'https://zpay.test';
export const SITE_URL = 'https://router.example.com';

/** Fresh in-memory database, seeded catalogue, clean RPM windows. */
export function setupBilling(): { adminId: string } {
  prepareTestEnv();
  getDb();
  resetRpmWindowsForTests();
  resetHealthThrottleForTests();
  stopBillingMaintenanceForTests();
  return { adminId: bootstrapAdmin().id };
}

export function member(name = 'member-1'): { id: string; username: string; role: string } {
  const user = createMemberUser(name);
  return { id: user.id, username: user.username, role: user.role };
}

/** Switch to real payments with a complete configuration. */
export function enableZPay(adminId: string): void {
  updateBillingConfig(
    {
      paymentMode: 'zpay',
      confirm: 'ZPAY',
      siteUrl: SITE_URL,
      zpay: { apiUrl: ZPAY_API, pid: ZPAY_PID, key: ZPAY_KEY, channels: ['alipay', 'wxpay'] },
    },
    adminId,
  );
}

/** Set up the ZPay settings without activating the mode (still mock). */
export function configureZPayOnly(adminId: string): void {
  updateBillingConfig(
    { siteUrl: SITE_URL, zpay: { apiUrl: ZPAY_API, pid: ZPAY_PID, key: ZPAY_KEY } },
    adminId,
  );
}

export interface GatewayStub {
  calls: Array<{ url: string; method: string; body: string }>;
  /** `out_trade_no` -> payment state the stub reports from `api.php`. */
  paid: Map<string, { status: 1 | '1' | 0; money: string; tradeNo?: string }>;
  failCreate: boolean;
  down: boolean;
}

/** A loopback ZPay: `mapi.php` creates, `api.php?act=order` reports what `paid` holds. */
export function stubGateway(): GatewayStub {
  const state: GatewayStub = { calls: [], paid: new Map(), failCreate: false, down: false };
  vi.stubGlobal(
    'fetch',
    vi.fn(async (input: unknown, init?: RequestInit) => {
      const url = String(input);
      state.calls.push({ url, method: init?.method ?? 'GET', body: String(init?.body ?? '') });
      if (state.down) throw new TypeError('connect ECONNREFUSED');
      if (url.includes('/mapi.php')) {
        const body = state.failCreate
          ? { code: 0, msg: 'merchant disabled' }
          : {
              code: 1,
              trade_no: 'ZT0001',
              payurl: 'https://pay.test/p',
              qrcode: 'https://pay.test/q',
              img: 'https://pay.test/i.png',
            };
        return new Response(JSON.stringify(body), { status: 200 });
      }
      const outTradeNo = new URL(url).searchParams.get('out_trade_no') ?? '';
      const hit = state.paid.get(outTradeNo);
      const body = hit
        ? { code: 1, status: hit.status, money: hit.money, trade_no: hit.tradeNo ?? 'ZT0001' }
        : { code: 1, status: 0, msg: 'order not found' };
      return new Response(JSON.stringify(body), { status: 200 });
    }),
  );
  return state;
}

/** The query string ZPay would send for a paid order, correctly signed. */
export function signedNotify(
  order: Pick<PaymentOrder, 'outTradeNo' | 'amountCents'>,
  overrides: Record<string, string> = {},
  key: string = ZPAY_KEY,
): Record<string, string> {
  const params: Record<string, string> = {
    pid: ZPAY_PID,
    trade_no: 'ZT0001',
    out_trade_no: order.outTradeNo,
    type: 'alipay',
    name: 'AragonRouter',
    money: (order.amountCents / 100).toFixed(2),
    trade_status: 'TRADE_SUCCESS',
    ...overrides,
  };
  return { ...params, sign: generateSign(params, key), sign_type: 'MD5' };
}

/** Buy a plan end to end in mock mode (order + settle). */
export async function buyMock(
  user: { id: string; username: string; role: string },
  planId: string,
  periods = 1,
  now = Date.now(),
): Promise<PaymentOrder> {
  const created = await createOrder({ user, planId, periods, clientIp: '127.0.0.1' }, now);
  settleOrder(created.order.id, { source: 'mock', actor: `user:${user.id}` }, now);
  return created.order;
}

/** A member-owned `ar-` key. */
export function keyFor(userId: string, name = 'k'): { id: string; key: string } {
  const created = createApiKeyForActor(name, { userId, role: 'member' }, newId());
  return { id: created.public.id, key: created.key };
}

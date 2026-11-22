import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import * as ordersExport from '@/app/api/admin/billing/orders/export/route';
import * as subscriptionsExport from '@/app/api/admin/billing/subscriptions/export/route';
import { EXPORT_ROW_CAP, buildOrdersCsv, buildSubscriptionsCsv } from '@/lib/billing/export';
import { execute, queryAll } from '@/lib/db';
import { newId } from '@/lib/crypto';
import { createMemberUser, adminHeaders, memberHeaders } from '../test-helpers';
import { buyMock, member, setupBilling } from './fixtures';

const BASE = 'http://localhost';
beforeEach(() => {
  setupBilling();
});
afterEach(() => vi.unstubAllGlobals());

const get = (path: string, headers: Record<string, string> = {}) =>
  new Request(`${BASE}${path}`, { headers });

describe('orders CSV', () => {
  it('starts with a BOM, lists the documented columns and one row per order', async () => {
    const user = member('payer-one');
    await buyMock(user, 'basic');
    const response = await ordersExport.GET(
      get('/api/admin/billing/orders/export', adminHeaders()),
    );
    expect(response.status).toBe(200);
    expect(response.headers.get('content-type')).toBe('text/csv; charset=utf-8');
    expect(response.headers.get('content-disposition')).toMatch(
      /^attachment; filename="aragon-orders-\d{4}-\d{2}-\d{2}\.csv"$/,
    );
    expect(response.headers.get('cache-control')).toBe('no-store');
    const bytes = new Uint8Array(await response.clone().arrayBuffer());
    expect(Array.from(bytes.slice(0, 3))).toEqual([0xef, 0xbb, 0xbf]);
    // `Response.text()` drops the BOM, so the first line is the bare header.
    const [header, row] = (await response.text()).split('\r\n');
    expect(header).toBe(
      'orderNo,username,plan,periods,action,list_yuan,credit_yuan,amount_yuan,provider,' +
        'pay_type,status,trade_no,created_at,paid_at,expires_at,refunded_at,delivery,failure_reason',
    );
    expect(row).toContain(',payer-one,basic,1,new,0.10,0.00,0.10,mock,mock,paid,');
    expect(row).toContain(',delivered,');
  });

  it('neutralises spreadsheet formulas in free-text cells such as failure_reason', async () => {
    const order = await buyMock(member('payer-one'), 'basic');
    execute('UPDATE payment_orders SET failure_reason = ? WHERE id = ?', [
      '=HYPERLINK("http://evil.test","x")',
      order.id,
    ]);
    const csv = buildOrdersCsv().csv;
    expect(csv).toContain(`"'=HYPERLINK(""http://evil.test"",""x"")"`);
    expect(csv).not.toMatch(/(^|,)=HYPERLINK/m);
  });

  it('honours the list filters and never exports pay links or keys', async () => {
    await buyMock(member('payer-one'), 'basic');
    await buyMock(member('payer-two'), 'advanced');
    const filtered = buildOrdersCsv({ status: 'refunded' });
    expect(filtered.rows).toBe(0);
    const all = buildOrdersCsv({ status: 'paid' });
    expect(all.rows).toBe(2);
    expect(all.csv).not.toMatch(/https?:|qr|pay_url|payUrl/i);
  });

  it('truncates at the row cap and says so in a header', async () => {
    const user = member('bulk-payer');
    const stamp = Date.now();
    for (let index = 0; index < EXPORT_ROW_CAP + 3; index += 1) {
      execute(
        `INSERT INTO payment_orders
           (id, out_trade_no, user_id, username_snapshot, plan_id, periods, action, list_cents,
            credit_cents, amount_cents, provider, pay_type, status, snapshot_json, expires_at,
            created_at, updated_at)
         VALUES (?, ?, ?, 'bulk-payer', 'basic', 1, 'new', 10, 0, 10, 'mock', 'mock', 'cancelled',
                 '{}', ?, ?, ?)`,
        [newId(), `BULK${index}`, user.id, stamp, stamp - index, stamp],
      );
    }
    const response = await ordersExport.GET(
      get('/api/admin/billing/orders/export', adminHeaders()),
    );
    expect(response.headers.get('x-aragon-export-truncated')).toBe('true');
    const lines = (await response.text()).trimEnd().split('\r\n');
    expect(lines).toHaveLength(EXPORT_ROW_CAP + 1);
  });

  it('writes one audit event per export', async () => {
    await buyMock(member('payer-one'), 'basic');
    await ordersExport.GET(get('/api/admin/billing/orders/export?status=paid', adminHeaders()));
    const events = queryAll<{ actor: string; detail: string }>(
      "SELECT actor, detail FROM subscription_events WHERE kind = 'admin_export'",
    );
    expect(events).toHaveLength(1);
    expect(events[0]?.actor).toMatch(/^admin:/);
    expect(events[0]?.detail).toBe('orders rows=1 filters=status=paid');
  });

  it('is closed to guests and members', async () => {
    expect((await ordersExport.GET(get('/api/admin/billing/orders/export'))).status).toBe(401);
    const headers = memberHeaders(createMemberUser('plain-member'));
    expect((await ordersExport.GET(get('/api/admin/billing/orders/export', headers))).status).toBe(
      403,
    );
    expect(queryAll("SELECT id FROM subscription_events WHERE kind = 'admin_export'")).toHaveLength(
      0,
    );
  });
});

describe('subscriptions CSV', () => {
  it('lists members only, with usage and limits, and never the administrator', async () => {
    const user = member('payer-one');
    await buyMock(user, 'basic');
    adminHeaders();
    const result = buildSubscriptionsCsv();
    const lines = result.csv.slice(1).trimEnd().split('\r\n');
    expect(lines[0]).toBe(
      'username,plan,status,source,period_start,period_end,days_left,requests_used,' +
        'requests_limit,tokens_used,tokens_limit',
    );
    expect(lines.some((line) => line.startsWith('admin,'))).toBe(false);
    const row = lines.find((line) => line.startsWith('payer-one,'));
    expect(row).toMatch(/^payer-one,basic,active,purchase,.+,30,0,10000,0,2000000$/);
  });

  it('applies the usage=exhausted filter through the route and audits it', async () => {
    const user = member('heavy-user');
    member('light-user');
    execute("UPDATE billing_plans SET monthly_request_limit = 5 WHERE id = 'free'");
    const monthStart = Date.UTC(new Date().getUTCFullYear(), new Date().getUTCMonth(), 1);
    execute(
      'INSERT INTO plan_usage (user_id, window_start, requests, updated_at) VALUES (?, ?, 5, 0)',
      [user.id, monthStart],
    );
    const response = await subscriptionsExport.GET(
      get('/api/admin/billing/subscriptions/export?usage=exhausted', adminHeaders()),
    );
    expect(response.status).toBe(200);
    const text = await response.text();
    expect(text).toContain('heavy-user,free');
    expect(text).not.toContain('light-user');
    const event = queryAll<{ detail: string }>(
      "SELECT detail FROM subscription_events WHERE kind = 'admin_export'",
    );
    expect(event[0]?.detail).toBe('subscriptions rows=1 filters=usage=exhausted');
  });

  it('rejects an unknown usage filter with 400', async () => {
    const response = await subscriptionsExport.GET(
      get('/api/admin/billing/subscriptions/export?usage=nope', adminHeaders()),
    );
    expect(response.status).toBe(400);
  });
});

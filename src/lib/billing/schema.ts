/**
 * Schema of the subscription & billing layer (spec 8.1).
 *
 * Kept apart from `db.ts` on purpose and it must never import it: `db.ts` splices these
 * strings into its own boot sequence, so an import the other way would be a cycle.
 * Everything here is idempotent. Times are epoch ms, money is integer cents.
 */
export const BILLING_SCHEMA_DDL = `
CREATE TABLE IF NOT EXISTS billing_plans (
  id TEXT PRIMARY KEY CHECK (id IN ('free', 'basic', 'advanced', 'enterprise')),
  name_zh TEXT NOT NULL,
  name_en TEXT NOT NULL,
  description_zh TEXT NOT NULL DEFAULT '',
  description_en TEXT NOT NULL DEFAULT '',
  price_cents INTEGER NOT NULL CHECK (price_cents >= 0),
  period_days INTEGER NOT NULL DEFAULT 30 CHECK (period_days BETWEEN 1 AND 366),
  tier TEXT NOT NULL CHECK (tier IN ('basic', 'standard', 'premium')),
  monthly_request_limit INTEGER NOT NULL DEFAULT 0 CHECK (monthly_request_limit >= 0),
  monthly_token_limit INTEGER NOT NULL DEFAULT 0 CHECK (monthly_token_limit >= 0),
  rpm_limit INTEGER NOT NULL DEFAULT 0 CHECK (rpm_limit >= 0),
  max_active_keys INTEGER NOT NULL DEFAULT 0 CHECK (max_active_keys >= 0),
  media_quota_pct INTEGER NOT NULL DEFAULT 100 CHECK (media_quota_pct BETWEEN 1 AND 10000),
  highlight INTEGER NOT NULL DEFAULT 0,
  enabled INTEGER NOT NULL DEFAULT 1,
  is_default INTEGER NOT NULL DEFAULT 0,
  sort_order INTEGER NOT NULL DEFAULT 0,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS subscriptions (
  user_id TEXT PRIMARY KEY,
  plan_id TEXT NOT NULL REFERENCES billing_plans (id),
  source TEXT NOT NULL CHECK (source IN ('purchase', 'admin', 'legacy')),
  period_start INTEGER NOT NULL,
  period_end INTEGER,
  price_paid_cents INTEGER NOT NULL DEFAULT 0 CHECK (price_paid_cents >= 0),
  last_order_id TEXT,
  note TEXT,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_subscriptions_period_end
  ON subscriptions (period_end) WHERE period_end IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_subscriptions_plan ON subscriptions (plan_id);

CREATE TABLE IF NOT EXISTS payment_orders (
  id TEXT PRIMARY KEY,
  out_trade_no TEXT NOT NULL UNIQUE,
  user_id TEXT NOT NULL,
  username_snapshot TEXT NOT NULL,
  plan_id TEXT NOT NULL REFERENCES billing_plans (id),
  periods INTEGER NOT NULL CHECK (periods BETWEEN 1 AND 12),
  action TEXT NOT NULL CHECK (action IN ('new', 'renew', 'upgrade')),
  list_cents INTEGER NOT NULL CHECK (list_cents >= 1),
  credit_cents INTEGER NOT NULL DEFAULT 0 CHECK (credit_cents >= 0),
  amount_cents INTEGER NOT NULL CHECK (amount_cents >= 1),
  provider TEXT NOT NULL CHECK (provider IN ('mock', 'zpay')),
  pay_type TEXT NOT NULL CHECK (pay_type IN ('mock', 'alipay', 'wxpay')),
  status TEXT NOT NULL
    CHECK (status IN ('pending', 'paid', 'failed', 'cancelled', 'expired', 'refunded')),
  trade_no TEXT,
  pay_url TEXT,
  qr_code_url TEXT,
  img_url TEXT,
  snapshot_json TEXT NOT NULL,
  failure_reason TEXT,
  last_queried_at INTEGER,
  expires_at INTEGER NOT NULL,
  paid_at INTEGER,
  notified_at INTEGER,
  fulfilled_at INTEGER,
  refunded_at INTEGER,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_orders_user_created ON payment_orders (user_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_orders_status_expires ON payment_orders (status, expires_at);
CREATE INDEX IF NOT EXISTS idx_orders_created ON payment_orders (created_at DESC);
CREATE UNIQUE INDEX IF NOT EXISTS ux_orders_one_pending
  ON payment_orders (user_id) WHERE status = 'pending';

CREATE TABLE IF NOT EXISTS subscription_events (
  id TEXT PRIMARY KEY,
  user_id TEXT,
  kind TEXT NOT NULL,
  from_plan TEXT,
  to_plan TEXT,
  period_end INTEGER,
  order_id TEXT,
  actor TEXT NOT NULL,
  detail TEXT,
  created_at INTEGER NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_sub_events_user ON subscription_events (user_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_sub_events_created ON subscription_events (created_at DESC);
CREATE INDEX IF NOT EXISTS idx_sub_events_order
  ON subscription_events (order_id, kind) WHERE order_id IS NOT NULL;

CREATE TABLE IF NOT EXISTS plan_usage (
  user_id TEXT NOT NULL,
  window_start INTEGER NOT NULL,
  requests INTEGER NOT NULL DEFAULT 0,
  input_tokens INTEGER NOT NULL DEFAULT 0,
  output_tokens INTEGER NOT NULL DEFAULT 0,
  updated_at INTEGER NOT NULL,
  PRIMARY KEY (user_id, window_start)
);
`.trim();

/**
 * Default catalogue (spec 3.1). `INSERT OR IGNORE`, so an administrator's edits survive a
 * restart. Prices: free 0 / basic 0.10 / advanced 0.20 / enterprise 0.50 yuan per 30 days.
 */
export const BILLING_SEED_SQL = `
INSERT OR IGNORE INTO billing_plans
  (id, name_zh, name_en, description_zh, description_en, price_cents, period_days, tier,
   monthly_request_limit, monthly_token_limit, rpm_limit, max_active_keys, media_quota_pct,
   highlight, enabled, is_default, sort_order, created_at, updated_at)
VALUES
  ('free', '免费版', 'Free', '个人试用与小流量验证', 'Personal trials and light traffic',
   0, 30, 'basic', 1000, 200000, 10, 2, 50, 0, 0, 1, 0,
   CAST(strftime('%s', 'now') AS INTEGER) * 1000, CAST(strftime('%s', 'now') AS INTEGER) * 1000),
  ('basic', '基础版', 'Basic', '日常开发与轻量自动化', 'Everyday development and light automation',
   10, 30, 'standard', 10000, 2000000, 30, 5, 100, 0, 1, 0, 1,
   CAST(strftime('%s', 'now') AS INTEGER) * 1000, CAST(strftime('%s', 'now') AS INTEGER) * 1000),
  ('advanced', '高级版', 'Advanced', '团队协作与高频调用', 'Team collaboration and frequent calls',
   20, 30, 'premium', 50000, 10000000, 60, 10, 200, 1, 1, 0, 2,
   CAST(strftime('%s', 'now') AS INTEGER) * 1000, CAST(strftime('%s', 'now') AS INTEGER) * 1000),
  ('enterprise', '企业版', 'Enterprise', '不限量调用与更高并发', 'Unlimited calls and higher concurrency',
   50, 30, 'premium', 0, 0, 300, 50, 500, 0, 1, 0, 3,
   CAST(strftime('%s', 'now') AS INTEGER) * 1000, CAST(strftime('%s', 'now') AS INTEGER) * 1000);
`.trim();

/** This release adds no column to an existing table (kept for symmetry with agent/media). */
export const BILLING_ADDITIVE_COLUMNS: readonly {
  table: string;
  column: string;
  definition: string;
}[] = [];

export const BILLING_ADDITIVE_COLUMN_INDEXES: readonly { table: string; sql: string }[] = [];

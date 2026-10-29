import fs from 'node:fs';
import path from 'node:path';
import { getDatabasePath } from '@/lib/env';

/**
 * Minimal structural types for `node:sqlite`.
 *
 * They are declared locally (instead of relying on `@types/node`) so that the
 * data layer keeps compiling on every Node 22 minor release, where the sqlite
 * type declarations are still experimental and keep changing.
 */
export type SqliteValue = string | number | bigint | null | Uint8Array;

export interface SqliteStatement {
  all(...params: SqliteValue[]): Record<string, SqliteValue>[];
  get(...params: SqliteValue[]): Record<string, SqliteValue> | undefined;
  run(...params: SqliteValue[]): { changes: number | bigint; lastInsertRowid: number | bigint };
}

export interface SqliteDatabase {
  exec(sql: string): unknown;
  prepare(sql: string): SqliteStatement;
  close(): void;
}

interface SqliteModule {
  DatabaseSync: new (location: string, options?: { readBigInts?: boolean }) => SqliteDatabase;
}

export class SqliteUnavailableError extends Error {
  constructor(message: string = NODE_SQLITE_HINT) {
    super(message);
    this.name = 'SqliteUnavailableError';
  }
}

/**
 * Actionable error text required by the acceptance criteria: it must mention the
 * minimum supported Node.js version.
 */
export const NODE_SQLITE_HINT =
  'node:sqlite is unavailable in this Node.js runtime. AragonRouter requires Node >= 22.5 ' +
  '(check `node --version`). Upgrade Node.js to 22.5 or newer ' +
  '(the sqlite module ships built in), ' +
  'or start Node with --experimental-sqlite on 22.5+ builds that still gate it.';

/**
 * Inline schema (C12). Deliberately a string and not a `.sql` file: Next.js server
 * bundling does not copy arbitrary asset files next to the compiled handler.
 *
 * Every statement is idempotent, so running the migration on each boot is safe.
 *
 * C-TIER / C-CATALOG / C-OWNERSHIP added columns to two tables that already exist in
 * deployed databases. `CREATE TABLE IF NOT EXISTS` is a no-op there, so the new
 * columns are also declared in {@link ADDITIVE_COLUMNS} and applied by
 * {@link applyAdditiveColumnMigrations}: SQLite has no `ADD COLUMN IF NOT EXISTS`,
 * and re-running a bare `ALTER TABLE` would abort the whole boot with
 * "duplicate column name". The columns are listed here as well so that a *fresh*
 * database is created complete in one pass.
 */
export const SCHEMA_DDL = `
CREATE TABLE IF NOT EXISTS api_keys (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  key_prefix TEXT NOT NULL,
  key_hash TEXT NOT NULL UNIQUE,
  owner_user_id TEXT,
  created_at INTEGER NOT NULL,
  last_used_at INTEGER,
  revoked_at INTEGER
);

CREATE TABLE IF NOT EXISTS providers (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  protocol TEXT NOT NULL CHECK (protocol IN ('anthropic', 'openai')),
  base_url TEXT NOT NULL,
  api_key_enc TEXT NOT NULL,
  enabled INTEGER NOT NULL DEFAULT 1,
  created_at INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS request_logs (
  id TEXT PRIMARY KEY,
  created_at INTEGER NOT NULL,
  protocol TEXT NOT NULL,
  path TEXT NOT NULL,
  model TEXT,
  upstream TEXT,
  status INTEGER NOT NULL,
  latency_ms INTEGER NOT NULL DEFAULT 0,
  input_tokens INTEGER,
  output_tokens INTEGER,
  api_key_id TEXT,
  error TEXT,
  stream INTEGER NOT NULL DEFAULT 0
);

CREATE INDEX IF NOT EXISTS idx_request_logs_created_at ON request_logs (created_at DESC);
CREATE INDEX IF NOT EXISTS idx_request_logs_api_key_id
  ON request_logs (api_key_id, created_at DESC);

CREATE TABLE IF NOT EXISTS settings (
  key TEXT PRIMARY KEY,
  value TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS users (
  id TEXT PRIMARY KEY,
  username TEXT NOT NULL,
  username_lower TEXT NOT NULL UNIQUE,
  display_name TEXT,
  password_hash TEXT NOT NULL,
  role TEXT NOT NULL CHECK (role IN ('admin', 'member')),
  status TEXT NOT NULL CHECK (status IN ('active', 'disabled')),
  tier TEXT NOT NULL DEFAULT 'basic' CHECK (tier IN ('basic', 'standard', 'premium')),
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL,
  last_login_at INTEGER
);

CREATE INDEX IF NOT EXISTS idx_users_created_at ON users (created_at DESC, id DESC);
CREATE INDEX IF NOT EXISTS idx_users_role_status ON users (role, status);

CREATE TABLE IF NOT EXISTS models (
  id TEXT PRIMARY KEY,
  model_id TEXT NOT NULL UNIQUE,
  provider TEXT,
  note TEXT,
  enabled INTEGER NOT NULL DEFAULT 1,
  created_at INTEGER NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_models_created_at ON models (created_at DESC, id DESC);
CREATE INDEX IF NOT EXISTS idx_models_enabled ON models (enabled);

CREATE TABLE IF NOT EXISTS model_tier_grants (
  model_id TEXT NOT NULL REFERENCES models (model_id) ON DELETE CASCADE,
  tier TEXT NOT NULL CHECK (tier IN ('basic', 'standard', 'premium')),
  allowed INTEGER NOT NULL DEFAULT 1,
  PRIMARY KEY (model_id, tier)
);

CREATE INDEX IF NOT EXISTS idx_model_tier_grants_tier ON model_tier_grants (tier, allowed);

CREATE TABLE IF NOT EXISTS user_sessions (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES users (id) ON DELETE CASCADE,
  token_hash TEXT NOT NULL UNIQUE,
  created_at INTEGER NOT NULL,
  last_seen_at INTEGER NOT NULL,
  expires_at INTEGER NOT NULL,
  revoked_at INTEGER,
  user_agent TEXT,
  ip TEXT
);

CREATE INDEX IF NOT EXISTS idx_user_sessions_user_id ON user_sessions (user_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_user_sessions_expires_at ON user_sessions (expires_at);

CREATE TABLE IF NOT EXISTS captcha_challenges (
  id TEXT PRIMARY KEY,
  answer_hash TEXT NOT NULL,
  created_at INTEGER NOT NULL,
  expires_at INTEGER NOT NULL,
  attempts INTEGER NOT NULL DEFAULT 0,
  consumed_at INTEGER
);

CREATE INDEX IF NOT EXISTS idx_captcha_challenges_expires_at ON captcha_challenges (expires_at);
`.trim();

/** One column that must exist on an already-deployed table. */
export interface AdditiveColumn {
  /** Table that owns the column. Never user input: it is interpolated into DDL. */
  table: string;
  /** Column name to probe for before altering. */
  column: string;
  /** Full column definition appended after `ADD COLUMN`. */
  definition: string;
}

/**
 * Columns added to tables that older databases already contain.
 *
 * Declared once, applied by {@link applyAdditiveColumnMigrations}. A fresh database
 * already has them through {@link SCHEMA_DDL}, so the probe finds them and the
 * `ALTER` is skipped - which is exactly the behaviour that keeps a restart quiet.
 */
export const ADDITIVE_COLUMNS: readonly AdditiveColumn[] = [
  {
    table: 'users',
    // Existing rows have no tier: the DEFAULT backfills them to 'basic', which is the
    // documented plan of every account that predates the column.
    column: 'tier',
    definition:
      "tier TEXT NOT NULL DEFAULT 'basic' " +
      "CHECK (tier IN ('basic', 'standard', 'premium'))",
  },
  {
    table: 'api_keys',
    // NULL = system-level key: not bound to an account, so it is never tier-limited.
    column: 'owner_user_id',
    definition: 'owner_user_id TEXT',
  },
];

/**
 * Indexes that reference an additive column.
 *
 * They cannot live in {@link SCHEMA_DDL}: on a legacy database that string runs
 * *before* the `ALTER TABLE`, and `CREATE INDEX ... ON users (tier)` would fail with
 * "no such column" and abort the boot.
 */
const ADDITIVE_COLUMN_INDEX_DDL = `
CREATE INDEX IF NOT EXISTS idx_users_tier ON users (tier);
`.trim();

/**
 * True when `table` already has a `column`.
 *
 * `PRAGMA table_info` is the only portable way to ask SQLite; `ADD COLUMN IF NOT
 * EXISTS` does not exist. Both identifiers come from {@link ADDITIVE_COLUMNS}, never
 * from a request, and a missing table simply reports "no such column".
 */
export function columnExists(table: string, column: string, db: SqliteDatabase = getDb()): boolean {
  const rows = db.prepare(`PRAGMA table_info(${table})`).all();
  return rows.some((row) => String(row.name) === column);
}

/**
 * Bring an existing database up to the current schema by adding {@link
 * ADDITIVE_COLUMNS} that are still missing.
 *
 * Idempotent: a second run probes, finds every column and applies nothing. Safe to
 * call on every boot; never drops or rewrites existing rows.
 *
 * @returns the `table.column` pairs that were actually added (empty on a warm boot).
 */
export function applyAdditiveColumnMigrations(db: SqliteDatabase): string[] {
  const applied: string[] = [];
  for (const entry of ADDITIVE_COLUMNS) {
    if (columnExists(entry.table, entry.column, db)) continue;
    db.exec(`ALTER TABLE ${entry.table} ADD COLUMN ${entry.definition}`);
    applied.push(`${entry.table}.${entry.column}`);
  }
  // Runs after the ALTERs either way, so the index only needs the column to exist.
  db.exec(ADDITIVE_COLUMN_INDEX_DDL);
  return applied;
}

/**
 * Load `node:sqlite` without a static ESM import, so that a missing module turns
 * into the actionable {@link NODE_SQLITE_HINT} instead of a bundler/runtime crash.
 *
 * `injected` exists purely for tests (pass `{}` to simulate an unsupported Node).
 */
export function loadSqliteModule(injected?: unknown): SqliteModule {
  let resolved: unknown = injected;
  if (resolved === undefined) {
    const runtime = process as NodeJS.Process & {
      getBuiltinModule?: (id: string) => unknown;
    };
    if (typeof runtime.getBuiltinModule === 'function') {
      try {
        resolved = runtime.getBuiltinModule('node:sqlite');
      } catch {
        resolved = undefined;
      }
    }
    if (resolved === undefined) {
      // Fallback for CJS bundles / older runtimes.
      const req = (globalThis as { require?: (id: string) => unknown }).require;
      if (typeof req === 'function') {
        try {
          resolved = req('node:sqlite');
        } catch {
          resolved = undefined;
        }
      }
    }
  }
  const DatabaseSync = (resolved as { DatabaseSync?: unknown } | undefined)?.DatabaseSync;
  if (typeof DatabaseSync !== 'function') {
    throw new SqliteUnavailableError();
  }
  return { DatabaseSync: DatabaseSync as SqliteModule['DatabaseSync'] };
}

/** `:memory:` stays untouched; everything else becomes an absolute path. */
export function resolveDatabaseFile(location: string = getDatabasePath()): string {
  if (location === ':memory:' || location.startsWith('file:')) return location;
  return path.isAbsolute(location) ? location : path.resolve(process.cwd(), location);
}

const PRAGMAS = [
  'PRAGMA journal_mode = WAL',
  'PRAGMA synchronous = NORMAL',
  'PRAGMA busy_timeout = 5000',
  'PRAGMA foreign_keys = ON',
];

let cached: { file: string; db: SqliteDatabase } | null = null;

function ensureDirectory(file: string): void {
  if (file === ':memory:' || file.startsWith('file:')) return;
  fs.mkdirSync(path.dirname(file), { recursive: true });
}

function migrate(db: SqliteDatabase): void {
  for (const pragma of PRAGMAS) {
    try {
      db.exec(pragma);
    } catch {
      // WAL is unavailable on some filesystems (network shares, read-only mounts);
      // the database still works with the default journal mode.
    }
  }
  db.exec(SCHEMA_DDL);
  // Must run after the DDL: on a legacy database the tables already exist (so the
  // CREATE TABLE statements are no-ops) and only the new columns are missing.
  applyAdditiveColumnMigrations(db);
}

/**
 * Singleton database handle bound to `DATABASE_PATH`.
 * The directory is created on demand and the schema is applied idempotently.
 */
export function getDb(location?: string): SqliteDatabase {
  const file = resolveDatabaseFile(location);
  if (cached && cached.file === file) return cached.db;
  if (cached) {
    try {
      cached.db.close();
    } catch {
      // ignore: the old handle may already be closed
    }
    cached = null;
  }
  ensureDirectory(file);
  const { DatabaseSync } = loadSqliteModule();
  const db = new DatabaseSync(file);
  try {
    migrate(db);
  } catch (error) {
    try {
      db.close();
    } catch {
      // ignore
    }
    throw error;
  }
  cached = { file, db };
  return db;
}

/** Close the cached connection (used by tests and graceful shutdown). */
export function closeDb(): void {
  if (!cached) return;
  try {
    cached.db.close();
  } finally {
    cached = null;
  }
}

/** Test hook: drop the cached handle so the next call re-reads DATABASE_PATH. */
export function resetDbForTests(): void {
  closeDb();
}

const statementCache = new WeakMap<SqliteDatabase, Map<string, SqliteStatement>>();

function prepare(db: SqliteDatabase, sql: string): SqliteStatement {
  let perDb = statementCache.get(db);
  if (!perDb) {
    perDb = new Map();
    statementCache.set(db, perDb);
  }
  let statement = perDb.get(sql);
  if (!statement) {
    statement = db.prepare(sql);
    perDb.set(sql, statement);
  }
  return statement;
}

export function queryAll<T = Record<string, SqliteValue>>(
  sql: string,
  params: SqliteValue[] = [],
  db: SqliteDatabase = getDb(),
): T[] {
  return prepare(db, sql).all(...params) as unknown as T[];
}

export function queryOne<T = Record<string, SqliteValue>>(
  sql: string,
  params: SqliteValue[] = [],
  db: SqliteDatabase = getDb(),
): T | undefined {
  return prepare(db, sql).get(...params) as unknown as T | undefined;
}

export function execute(
  sql: string,
  params: SqliteValue[] = [],
  db: SqliteDatabase = getDb(),
): { changes: number; lastInsertRowid: number } {
  const result = prepare(db, sql).run(...params);
  return {
    changes: Number(result.changes),
    lastInsertRowid: Number(result.lastInsertRowid),
  };
}

/** Guard for writing `undefined` into a nullable column. */
export function nullable<T>(value: T | undefined | null): T | null {
  return value === undefined ? null : value;
}

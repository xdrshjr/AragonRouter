import { createHash } from 'node:crypto';
import { mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { seal } from '@/lib/crypto';
import { SCHEMA_DDL, closeDb, execute, getDb, queryAll } from '@/lib/db';
import {
  createCredential,
  deleteCredential,
  fingerprintKey,
  listCredentials,
  openCredential,
  restoreCredentials,
} from '@/lib/provider-credentials';
import { createProvider } from '@/lib/providers';
import { writeSetting } from '@/lib/settings';
// @ts-expect-error - plain ESM script, deliberately outside the TypeScript program
import * as script from '../../../scripts/rotate-encryption-key.mjs';
import { TEST_ENCRYPTION_KEY } from '../test-helpers';
import { createMemberUser } from '../test-helpers';
import { createSession } from '@/lib/sessions';
import { issueInstallation, redeemInstallation, completeInstallation }
  from '@/lib/skill-install/repository';

const { DatabaseSync } = process.getBuiltinModule('node:sqlite');
type DatabaseSync = InstanceType<typeof DatabaseSync>;

const OLD_KEY = TEST_ENCRYPTION_KEY.toLowerCase();
const NEW_KEY = 'b'.repeat(32) + 'c'.repeat(32);
const LEGACY_KEY = 'sk-legacy-provider-level-key';
const SECRET = 'sk-webhook-signing-secret-do-not-leak';
const SUBSCRIPTION = 'https://airport.test/sub?token=subscription-token-do-not-leak';
const NODE_SECRET = 'ss-node-password-do-not-leak';

let dir = '';
let dbPath = '';
let newKeyFile = '';
let keysByCredential = new Map<string, string>();

interface Run {
  code: number;
  output: string;
}

async function runScript(
  extra: string[],
  io: Record<string, unknown> = {},
  env: Record<string, string | undefined> = { ENCRYPTION_KEY: OLD_KEY },
): Promise<Run> {
  const lines: string[] = [];
  const code: number = await script.main(['--db', dbPath, '--new-key-file', newKeyFile, ...extra], {
    env,
    out: (line: string) => lines.push(line),
    err: (line: string) => lines.push(line),
    portProbe: async () => false,
    ...io,
  });
  return { code, output: lines.join('\n') };
}

const APPLY = ['--apply', '--confirm-gateway-stopped'];

function buildPools(): void {
  keysByCredential = new Map();
  for (let provider = 0; provider < 3; provider += 1) {
    const created = createProvider({
      name: `rotate-${provider}`,
      protocol: 'anthropic',
      baseUrl: `https://rotate-${provider}.test`,
      apiKey: `sk-ant-seed-${provider}-0000000000000000`,
    });
    const keys = Array.from({ length: 66 }, (_, n) => `sk-rot-${provider}-${n}-abcdefghijklmnop`);
    for (const key of keys) {
      const made = createCredential(created.id, { apiKey: key, label: `k-${provider}-${key.length}` });
      keysByCredential.set(made.id, key);
    }
  }
  const [first] = [...keysByCredential.keys()];
  execute('UPDATE provider_credentials SET enabled = 0 WHERE id = ?', [first as string]);
  execute('UPDATE provider_credentials SET expires_at = 1 WHERE id = ?', [
    [...keysByCredential.keys()][1] as string,
  ]);
  // Providers created through the pool carry an empty column; a legacy one holds a sealed key.
  execute("UPDATE providers SET api_key_enc = ? WHERE name = 'rotate-0'", [
    seal(LEGACY_KEY, OLD_KEY),
  ]);
  writeSetting('alerts.webhook.secret_enc', seal(SECRET, OLD_KEY));
}

const dbHash = (): string => createHash('sha256').update(readFileSync(dbPath)).digest('hex');

function snapshotSealed(): string {
  const db = new DatabaseSync(dbPath, { readOnly: true });
  try {
    const rows = db.prepare('SELECT id, key_enc, key_fingerprint FROM provider_credentials ORDER BY id').all();
    const providers = db.prepare('SELECT id, api_key_enc FROM providers ORDER BY id').all();
    return JSON.stringify([rows, providers]);
  } finally {
    db.close();
  }
}

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'aragon-rotate-'));
  dbPath = join(dir, 'rotate.db');
  newKeyFile = join(dir, 'new.key');
  writeFileSync(newKeyFile, `${NEW_KEY}\n`);
  closeDb();
  process.env.ENCRYPTION_KEY = OLD_KEY;
  process.env.DATABASE_PATH = dbPath;
  buildPools();
  closeDb();
});

afterEach(() => {
  closeDb();
  process.env.ENCRYPTION_KEY = TEST_ENCRYPTION_KEY;
  process.env.DATABASE_PATH = ':memory:';
  rmSync(dir, { recursive: true, force: true });
});

describe('rotation round trip', () => {
  it('rotates replay ciphertext while skipping completed installation NULLs', async () => {
    const ownerUserId = createMemberUser('rotation-member').id;
    const sessionId = createSession(ownerUserId).sessionId;
    const binding = { target:'codex' as const,locale:'en' as const,
      baseUrl:'https://router.example' };
    const first = issueInstallation({ ownerUserId,sessionId,...binding });
    const key = redeemInstallation({ ticket:first.ticket,...binding });
    const second = issueInstallation({ ownerUserId,sessionId,...binding });
    const completed = redeemInstallation({ ticket:second.ticket,...binding });
    completeInstallation({ ownerUserId,keyId:completed.keyId,
      installationId:completed.installationId });
    closeDb();
    expect((await runScript(APPLY)).code).toBe(0);
    process.env.ENCRYPTION_KEY = NEW_KEY;
    getDb(dbPath);
    expect(redeemInstallation({ ticket:first.ticket,...binding }).apiKey).toBe(key.apiKey);
  });
  it('re-encrypts the recycle bin too, so an undo still works after a rotation', async () => {
    const victim = [...keysByCredential.keys()][0] as string;
    const victimKey = keysByCredential.get(victim) as string;
    process.env.ENCRYPTION_KEY = OLD_KEY;
    getDb(dbPath);
    const owner = queryAll<{ provider_id: string }>(
      'SELECT provider_id FROM provider_credentials WHERE id = ?',
      [victim],
    )[0] as { provider_id: string };
    const deleted = deleteCredential(owner.provider_id, victim);
    expect(deleted.deleted).toBe(true);
    closeDb();

    const run = await runScript(APPLY);
    expect(run.code).toBe(0);

    // Under the new key the snapshot must still be readable, or "Undo" would fail silently.
    process.env.ENCRYPTION_KEY = NEW_KEY;
    getDb(dbPath);
    const report = restoreCredentials(owner.provider_id, { batchId: deleted.batchId as string });
    expect(report).toEqual({ restored: 1, failed: [] });
    expect(openCredential(victim, { includeDisabled: true })?.apiKey).toBe(victimKey);
    const fingerprint = queryAll<{ key_fingerprint: string }>(
      'SELECT key_fingerprint FROM provider_credentials WHERE id = ?',
      [victim],
    )[0]?.key_fingerprint;
    expect(fingerprint).toBe(fingerprintKey(victimKey, NEW_KEY));
  });

  it('re-encrypts every row so the application opens it with the new key', async () => {
    const run = await runScript(APPLY);
    expect(run.code).toBe(0);
    expect(run.output).toContain('providers: 1, credentials: 201');

    process.env.ENCRYPTION_KEY = NEW_KEY;
    getDb(dbPath);
    for (const [id, key] of keysByCredential) {
      expect(openCredential(id, { includeDisabled: true })?.apiKey).toBe(key);
    }
    const stored = queryAll<{ id: string; key_fingerprint: string }>(
      'SELECT id, key_fingerprint FROM provider_credentials',
    );
    for (const row of stored) {
      const key = keysByCredential.get(row.id);
      if (key) expect(row.key_fingerprint).toBe(fingerprintKey(key, NEW_KEY));
    }
    // De-duplication still works under the new key: the same key is refused again.
    const provider = queryAll<{ id: string }>('SELECT id FROM providers LIMIT 1')[0] as { id: string };
    const someKey = [...keysByCredential.values()][keysByCredential.size - 1] as string;
    const owner = queryAll<{ provider_id: string }>(
      'SELECT provider_id FROM provider_credentials WHERE key_fingerprint = ?',
      [fingerprintKey(someKey, NEW_KEY)],
    )[0] as { provider_id: string };
    expect(() => createCredential(owner.provider_id, { apiKey: someKey })).toThrow();
    expect(provider.id).toBeTruthy();
    expect(listCredentials(owner.provider_id, { limit: 5 }).data.length).toBeGreaterThan(0);
    const secret = queryAll<{ value: string }>("SELECT value FROM settings WHERE key = 'alerts.webhook.secret_enc'");
    expect(script.open(secret[0]?.value, NEW_KEY)).toBe(SECRET);
    const legacy = queryAll<{ api_key_enc: string }>("SELECT api_key_enc FROM providers WHERE name = 'rotate-0'");
    expect(script.open(legacy[0]?.api_key_enc, NEW_KEY)).toBe(LEGACY_KEY);
    expect(script.open(secret[0]?.value, OLD_KEY)).toBeNull();
  });

  it('re-encrypts airport subscriptions and skips a node without a credential', async () => {
    getDb(dbPath);
    execute(
      'INSERT INTO airports (id, name, subscription_url_enc, subscription_url_hint, created_at, updated_at) '
        + 'VALUES (?, ?, ?, ?, ?, ?)',
      ['ap-1', 'rotate-airport', seal(SUBSCRIPTION, OLD_KEY), 'https://airport.test/s?token=[redacted]', 1, 1],
    );
    execute(
      'INSERT INTO airport_nodes (id, airport_id, name, protocol, server, port, credential_enc, '
        + 'credential_hint, fingerprint, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)',
      ['nd-1', 'ap-1', 'node-with-secret', 'ss', 'n.example.test', 8388, seal(NODE_SECRET, OLD_KEY), '…cret', 'fp-1', 1, 1],
    );
    // A no-auth socks5 node carries NULL in `credential_enc`: nothing to re-encrypt, and it
    // must not be reported as an unreadable row (that would abort the whole rotation).
    execute(
      'INSERT INTO airport_nodes (id, airport_id, name, protocol, server, port, fingerprint, '
        + 'created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)',
      ['nd-2', 'ap-1', 'no-auth-socks', 'socks5', 'n.example.test', 1080, 'fp-2', 1, 1],
    );
    closeDb();
    const run = await runScript(APPLY);
    expect(run.code).toBe(0);
    expect(run.output).toContain('airports: 1, nodes: 1');

    getDb(dbPath);
    const airport = queryAll<{ subscription_url_enc: string }>(
      'SELECT subscription_url_enc FROM airports WHERE id = ?',
      ['ap-1'],
    )[0];
    expect(script.open(airport?.subscription_url_enc, NEW_KEY)).toBe(SUBSCRIPTION);
    expect(script.open(airport?.subscription_url_enc, OLD_KEY)).toBeNull();
    const node = queryAll<{ credential_enc: string }>(
      'SELECT credential_enc FROM airport_nodes WHERE id = ?',
      ['nd-1'],
    )[0];
    expect(script.open(node?.credential_enc, NEW_KEY)).toBe(NODE_SECRET);
  });

  it('writes a backup that the old key still opens', async () => {
    await runScript(APPLY);
    const backups = readdirSync(dir).filter((name) => name.includes('.pre-rotate-'));
    expect(backups).toHaveLength(1);
    const backup = new DatabaseSync(join(dir, backups[0] as string), { readOnly: true });
    const row = backup.prepare('SELECT key_enc FROM provider_credentials LIMIT 1').get() as { key_enc: string };
    backup.close();
    expect(script.open(row.key_enc, OLD_KEY)).toBeTruthy();
    expect(script.open(row.key_enc, NEW_KEY)).toBeNull();
  });

  it('repairs a drifted fingerprint and counts it', async () => {
    getDb(dbPath);
    const victim = [...keysByCredential.keys()][5] as string;
    execute('UPDATE provider_credentials SET key_fingerprint = ? WHERE id = ?', ['drifted', victim]);
    closeDb();
    const run = await runScript(APPLY);
    expect(run.code).toBe(0);
    expect(run.output).toContain('fingerprints repaired: 1');
    getDb(dbPath);
    const row = queryAll<{ key_fingerprint: string }>(
      'SELECT key_fingerprint FROM provider_credentials WHERE id = ?',
      [victim],
    )[0];
    expect(row?.key_fingerprint).toBe(script.fingerprint(keysByCredential.get(victim), NEW_KEY));
  });

  it('reads the old key from .env.local when the environment has none', async () => {
    const envFile = join(dir, '.env.local');
    writeFileSync(envFile, `# comment\nENCRYPTION_KEY="${OLD_KEY}"\n`);
    const run = await runScript([], { envFile }, {});
    expect(run.code).toBe(0);
    expect(run.output).toContain(envFile);
  });
});

describe('dry run', () => {
  it('changes no byte of the database and writes no backup', async () => {
    const before = dbHash();
    const run = await runScript([]);
    expect(run.code).toBe(0);
    expect(run.output).toContain('dry-run');
    expect(dbHash()).toBe(before);
    expect(readdirSync(dir).filter((name) => name.endsWith('.bak'))).toHaveLength(0);
  });
});

describe('refusals', () => {
  it('rejects --apply without --confirm-gateway-stopped', async () => {
    const run = await runScript(['--apply']);
    expect(run.code).toBe(2);
    expect(run.output).toContain('--confirm-gateway-stopped');
  });

  it('rejects a plaintext --new-key argument', async () => {
    const lines: string[] = [];
    const code = await script.main(['--db', dbPath, '--new-key', NEW_KEY], {
      env: { ENCRYPTION_KEY: OLD_KEY },
      out: (line: string) => lines.push(line),
      err: (line: string) => lines.push(line),
    });
    expect(code).toBe(2);
    expect(lines.join('\n')).not.toContain(NEW_KEY);
  });

  it('rejects upper-case or malformed new keys and an unchanged key', async () => {
    for (const bad of [NEW_KEY.toUpperCase(), 'abc', OLD_KEY]) {
      writeFileSync(newKeyFile, bad);
      expect((await runScript([])).code).toBe(2);
    }
  });

  it('rejects unknown arguments', async () => {
    expect((await runScript(['--wat'])).code).toBe(2);
  });

  it('exits 3 and changes nothing when a row cannot be decrypted', async () => {
    getDb(dbPath);
    execute('UPDATE provider_credentials SET key_enc = ? WHERE id = ?', [
      seal('tampered', 'f'.repeat(64)),
      [...keysByCredential.keys()][7] as string,
    ]);
    closeDb();
    const before = snapshotSealed();
    const run = await runScript(APPLY);
    expect(run.code).toBe(3);
    expect(run.output).toContain('unreadable: provider_credentials');
    expect(snapshotSealed()).toBe(before);
  });

  it('exits 4 when the gateway port accepts connections', async () => {
    const before = snapshotSealed();
    const run = await runScript(APPLY, { portProbe: async () => true });
    expect(run.code).toBe(4);
    expect(snapshotSealed()).toBe(before);
  });

  it('exits 4 when another connection holds the write lock', async () => {
    const other = new DatabaseSync(dbPath);
    other.exec('BEGIN IMMEDIATE');
    try {
      const run = await runScript(APPLY);
      expect(run.code).toBe(4);
    } finally {
      other.exec('ROLLBACK');
      other.close();
    }
  });

  it('shows that an idle reader does NOT stop BEGIN EXCLUSIVE under WAL', () => {
    const reader = new DatabaseSync(dbPath);
    const writer = new DatabaseSync(dbPath);
    try {
      expect((reader.prepare('PRAGMA journal_mode').get() as { journal_mode: string }).journal_mode).toBe('wal');
      reader.prepare('SELECT COUNT(*) FROM providers').get();
      expect(() => {
        writer.exec('BEGIN EXCLUSIVE');
        writer.exec('ROLLBACK');
      }).not.toThrow();
    } finally {
      reader.close();
      writer.close();
    }
  });
});

describe('failure paths roll back', () => {
  it('exits 5 and restores every row when a re-read does not match', async () => {
    const before = snapshotSealed();
    const run = await runScript(APPLY, {
      hooks: {
        beforeVerify: (db: DatabaseSync) =>
          db.exec("UPDATE provider_credentials SET key_enc = 'AAAA' WHERE rowid = 40"),
      },
    });
    expect(run.code).toBe(5);
    expect(run.output).toContain('rolled back');
    expect(snapshotSealed()).toBe(before);
  });

  it('exits 5 when two credentials would share a fingerprint', async () => {
    getDb(dbPath);
    const [first, second] = [...keysByCredential.keys()].filter(
      (id) =>
        queryAll<{ provider_id: string }>('SELECT provider_id FROM provider_credentials WHERE id = ?', [id])[0]
          ?.provider_id === queryAll<{ provider_id: string }>('SELECT provider_id FROM provider_credentials LIMIT 1')[0]?.provider_id,
    ) as [string, string];
    const row = queryAll<{ key_enc: string }>('SELECT key_enc FROM provider_credentials WHERE id = ?', [first])[0];
    execute('UPDATE provider_credentials SET key_enc = ?, key_fingerprint = ? WHERE id = ?', [
      row?.key_enc as string,
      'old-dup',
      second,
    ]);
    closeDb();
    const before = snapshotSealed();
    const run = await runScript(APPLY);
    expect(run.code).toBe(5);
    expect(run.output).toContain('share a fingerprint');
    expect(snapshotSealed()).toBe(before);
  });
});

describe('output hygiene', () => {
  it('never prints a plaintext key, an encryption key or a secret', async () => {
    const outputs = [
      (await runScript([])).output,
      (await runScript(APPLY)).output,
      (await runScript(['--apply'])).output,
    ].join('\n');
    const forbidden = [OLD_KEY, NEW_KEY, SECRET, ...keysByCredential.values()];
    for (const text of forbidden) expect(outputs).not.toContain(text);
  });
});

describe('cross-checks with the application code', () => {
  it('opens application ciphertext and fingerprints identically', () => {
    const sealed = seal('sk-cross-check-value', OLD_KEY);
    expect(script.open(sealed, OLD_KEY)).toBe('sk-cross-check-value');
    expect(script.fingerprint('sk-x', OLD_KEY)).toBe(fingerprintKey('sk-x', OLD_KEY));
  });

  it('lists every *_enc column of SCHEMA_DDL in SEALED_COLUMNS', () => {
    const declared = new Set<string>(
      script.SEALED_COLUMNS.map((entry: { table: string; column: string }) => `${entry.table}.${entry.column}`),
    );
    const found: string[] = [];
    let table = '';
    for (const line of SCHEMA_DDL.split('\n')) {
      const create = /CREATE TABLE IF NOT EXISTS (\w+)/.exec(line);
      if (create) table = create[1] as string;
      const column = /^\s+(\w+_enc)\b/.exec(line);
      if (column) found.push(`${table}.${column[1]}`);
    }
    expect(found.length).toBeGreaterThan(0);
    for (const entry of found) expect(declared.has(entry)).toBe(true);
    // Pinned explicitly: a new sealed column must be registered here, and the list must not
    // keep an entry for a column that no longer exists in SCHEMA_DDL.
    expect([...declared].sort()).toEqual([
      'airport_nodes.credential_enc',
      'airports.subscription_url_enc',
      'capability_credentials.key_enc',
      'credential_trash.key_enc',
      'provider_credentials.key_enc',
      'providers.api_key_enc',
      'skill_installations.credential_enc',
    ]);
    expect(script.SEALED_SETTINGS).toContain('alerts.webhook.secret_enc');
    expect(script.SEALED_SETTINGS).toContain('billing.zpay.key_enc');
  });
});

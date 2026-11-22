/**
 * Offline ENCRYPTION_KEY rotation: re-encrypts every sealed column and recomputes the
 * credential fingerprints in one transaction, after taking a backup.
 *
 *   node scripts/rotate-encryption-key.mjs --db data/aragon.db --new-key-file new.key
 *   node scripts/rotate-encryption-key.mjs --db data/aragon.db --new-key-file new.key \
 *        --apply --confirm-gateway-stopped
 *
 * Self-contained on purpose (node:sqlite + node:crypto only, no `@/` alias, no TS loader).
 * It mirrors `src/lib/crypto.ts` (AES-256-GCM, base64(iv12 | tag16 | ciphertext)) and
 * `fingerprintKey` in `src/lib/provider-credentials/validation.ts`
 * (HMAC-SHA256(keyHexString, "credential:" + key)). If either layout changes, change this
 * file and `tests/unit/provider-credentials/rotate-key.test.ts` with it; that test opens
 * this script's output with the application code and the reverse.
 *
 * Exit codes: 0 ok / dry-run passed, 2 bad arguments, 3 unreadable rows,
 *             4 database busy or gateway reachable, 5 verification failed (rolled back).
 * Output never contains a plaintext key, either encryption key, or any ciphertext.
 */
import { createCipheriv, createDecipheriv, createHmac, randomBytes } from 'node:crypto';
import { existsSync, readFileSync } from 'node:fs';
import { connect } from 'node:net';
import { pathToFileURL } from 'node:url';

// getBuiltinModule (not a static import) so test runners that rewrite `node:` specifiers
// load the real experimental module too, the same way src/lib/db.ts does.
const { DatabaseSync } = process.getBuiltinModule('node:sqlite');

const IV_BYTES = 12;
const TAG_BYTES = 16;
const HEX_KEY = /^[0-9a-f]{64}$/;

/**
 * Every encrypted column. `rotate-key.test.ts` scans `SCHEMA_DDL` and fails when a `*_enc`
 * column is missing here, so a newly added sealed column cannot be forgotten.
 */
export const SEALED_COLUMNS = [
  { table: 'skill_installations', column: 'credential_enc', labelColumn: 'name',
    fingerprint: null },
  { table: 'providers', column: 'api_key_enc', labelColumn: 'name', fingerprint: null },
  {
    table: 'provider_credentials',
    column: 'key_enc',
    labelColumn: 'label',
    fingerprint: { column: 'key_fingerprint', prefix: 'credential:' },
  },
  // The recycle bin behind "Undo": same two columns as provider_credentials, so a rotation
  // re-encrypts the snapshot and recomputes its fingerprint like the live row.
  {
    table: 'credential_trash',
    column: 'key_enc',
    labelColumn: 'label',
    fingerprint: { column: 'key_fingerprint', prefix: 'credential:' },
  },
  // The media capability plane's credential pool: same sealing and fingerprint as the LLM pool.
  // Left out, a rotation would leave every media credential undecryptable (all media 503).
  {
    table: 'capability_credentials',
    column: 'key_enc',
    labelColumn: 'label',
    fingerprint: { column: 'key_fingerprint', prefix: 'credential:' },
  },
  { table: 'airports', column: 'subscription_url_enc', labelColumn: 'name', fingerprint: null },
  { table: 'airport_nodes', column: 'credential_enc', labelColumn: 'name', fingerprint: null },
];
/** `settings` rows (key -> sealed value) that are encrypted with ENCRYPTION_KEY too. */
export const SEALED_SETTINGS = ['alerts.webhook.secret_enc', 'billing.zpay.key_enc'];

export class RotationError extends Error {
  constructor(message, exitCode) {
    super(message);
    this.exitCode = exitCode;
  }
}

/* ----------------------------------------------------------------- crypto */

export function seal(plaintext, keyHex) {
  const iv = randomBytes(IV_BYTES);
  const cipher = createCipheriv('aes-256-gcm', Buffer.from(keyHex, 'hex'), iv);
  const body = Buffer.concat([cipher.update(plaintext, 'utf8'), cipher.final()]);
  return Buffer.concat([iv, cipher.getAuthTag(), body]).toString('base64');
}

/** Returns the plaintext, or `null` when the key is wrong or the payload is damaged. */
export function open(payload, keyHex) {
  const raw = Buffer.from(String(payload), 'base64');
  if (raw.length <= IV_BYTES + TAG_BYTES) return null;
  try {
    const decipher = createDecipheriv(
      'aes-256-gcm',
      Buffer.from(keyHex, 'hex'),
      raw.subarray(0, IV_BYTES),
    );
    decipher.setAuthTag(raw.subarray(IV_BYTES, IV_BYTES + TAG_BYTES));
    const body = raw.subarray(IV_BYTES + TAG_BYTES);
    return Buffer.concat([decipher.update(body), decipher.final()]).toString('utf8');
  } catch {
    return null;
  }
}

/** The HMAC secret is the 64-char hex *string*, not the decoded bytes. */
export function fingerprint(plaintext, keyHex, prefix = 'credential:') {
  return createHmac('sha256', keyHex).update(`${prefix}${plaintext}`, 'utf8').digest('hex');
}

/* -------------------------------------------------------------- arguments */

const VALUE_FLAGS = { '--db': 'db', '--new-key-file': 'newKeyFile' };
const SWITCHES = {
  '--apply': 'apply',
  '--dry-run': 'dryRun',
  '--confirm-gateway-stopped': 'confirmStopped',
  '--skip-unreadable': 'skipUnreadable',
  '--help': 'help',
};

export function parseArgs(argv) {
  const options = { apply: false, confirmStopped: false, skipUnreadable: false, help: false };
  for (let index = 0; index < argv.length; index += 1) {
    const flag = argv[index];
    if (flag === '--new-key' || flag.startsWith('--new-key=')) {
      throw new RotationError(
        'refusing --new-key: a key on the command line lands in shell history and process ' +
          'lists. Put it in a file and pass --new-key-file.',
        2,
      );
    }
    if (flag in VALUE_FLAGS) {
      const value = argv[(index += 1)];
      if (!value || value.startsWith('--')) throw new RotationError(`${flag} needs a value`, 2);
      options[VALUE_FLAGS[flag]] = value;
    } else if (flag in SWITCHES) {
      options[SWITCHES[flag]] = true;
    } else {
      throw new RotationError(`unknown argument ${flag}`, 2);
    }
  }
  return options;
}

export function validateOptions(options) {
  if (options.help) return;
  if (!options.db) throw new RotationError('--db <path> is required', 2);
  if (!options.newKeyFile) throw new RotationError('--new-key-file <path> is required', 2);
  if (options.apply && options.dryRun) throw new RotationError('--apply and --dry-run conflict', 2);
  if (options.apply && !options.confirmStopped) {
    throw new RotationError(
      '--apply needs --confirm-gateway-stopped: stop the gateway first, this script cannot ' +
        'prove that it is stopped',
      2,
    );
  }
}

/* ------------------------------------------------------------------- keys */

function readEnvFileValue(path, name) {
  if (!existsSync(path)) return undefined;
  for (const line of readFileSync(path, 'utf8').split(/\r?\n/)) {
    const match = /^\s*(?:export\s+)?([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.*?)\s*$/.exec(line);
    if (match && match[1] === name) return match[2].replace(/^(['"])(.*)\1$/, '$2');
  }
  return undefined;
}

/**
 * Old key: the environment first, then `.env.local`. Lower-cased exactly as the gateway
 * does (`getEncryptionKeyHex`), because the gateway fingerprints with the lower-case string.
 * New key: a file, 64 LOWER-case hex characters, because the HMAC secret is that string.
 */
export function readKeys(env, newKeyFile, envFile = '.env.local') {
  const fromEnv = env.ENCRYPTION_KEY?.trim();
  const oldRaw = fromEnv || readEnvFileValue(envFile, 'ENCRYPTION_KEY')?.trim();
  if (!oldRaw) {
    throw new RotationError('ENCRYPTION_KEY is set neither in the environment nor in .env.local', 2);
  }
  const oldKey = oldRaw.toLowerCase();
  if (!HEX_KEY.test(oldKey)) {
    throw new RotationError('the current ENCRYPTION_KEY is not 64 hex characters', 2);
  }
  if (!existsSync(newKeyFile)) throw new RotationError(`new key file not found: ${newKeyFile}`, 2);
  const newKey = readFileSync(newKeyFile, 'utf8').trim();
  if (!HEX_KEY.test(newKey)) {
    throw new RotationError(
      'the new key must be exactly 64 LOWER-case hex characters (lower-case it first); ' +
        'the fingerprints are keyed by that exact string',
      2,
    );
  }
  if (newKey === oldKey) throw new RotationError('the new key equals the current key', 2);
  return { oldKey, newKey, oldKeySource: fromEnv ? 'environment' : envFile };
}

/* ------------------------------------------------------------------- plan */

const rowRef = (spec, row) => `${spec.table} ${row.id} "${row[spec.labelColumn] ?? ''}"`;

/** Decrypt every sealed value with the old key. Reads only. */
export function planRotation(db, oldKey) {
  const rows = [];
  const unreadable = [];
  let repaired = 0;
  for (const spec of SEALED_COLUMNS) {
    const fpColumn = spec.fingerprint ? `, ${spec.fingerprint.column} AS stored_fp` : '';
    const sql = `SELECT id, ${spec.labelColumn}, ${spec.column} AS sealed${fpColumn} FROM ${spec.table}`;
    for (const row of db.prepare(sql).all()) {
      // An empty or NULL sealed value means "nothing to re-encrypt", not an unreadable row:
      // providers created through the key pool carry '', and a node without credentials
      // (`airport_nodes.credential_enc`, e.g. a no-auth socks5 proxy) carries NULL.
      if (row.sealed === '' || row.sealed === null || row.sealed === undefined) continue;
      const plaintext = open(row.sealed, oldKey);
      if (plaintext === null) {
        unreadable.push(rowRef(spec, row));
        continue;
      }
      const drifted =
        spec.fingerprint &&
        fingerprint(plaintext, oldKey, spec.fingerprint.prefix) !== row.stored_fp;
      if (drifted) repaired += 1;
      rows.push({ spec, id: row.id, plaintext });
    }
  }
  const settings = readSealedSettings(db, oldKey, unreadable);
  return { rows, settings, unreadable, repaired };
}

function readSealedSettings(db, oldKey, unreadable) {
  const found = [];
  for (const key of SEALED_SETTINGS) {
    const row = db.prepare('SELECT value FROM settings WHERE key = ?').get(key);
    if (!row) continue;
    const plaintext = open(row.value, oldKey);
    if (plaintext === null) unreadable.push(`settings ${key}`);
    else found.push({ key, plaintext });
  }
  return found;
}

/* ------------------------------------------------------------------ apply */

function timestamp(now) {
  return now.toISOString().replace(/[-:]/g, '').replace(/\.\d+/, '');
}

export function backupPathFor(dbPath, now = new Date()) {
  return `${dbPath}.pre-rotate-${timestamp(now)}.bak`;
}

function writeRotated(db, plan, newKey) {
  for (const { spec, id, plaintext } of plan.rows) {
    const sealed = seal(plaintext, newKey);
    if (spec.fingerprint) {
      const next = fingerprint(plaintext, newKey, spec.fingerprint.prefix);
      db.prepare(
        `UPDATE ${spec.table} SET ${spec.column} = ?, ${spec.fingerprint.column} = ? WHERE id = ?`,
      ).run(sealed, next, id);
    } else {
      db.prepare(`UPDATE ${spec.table} SET ${spec.column} = ? WHERE id = ?`).run(sealed, id);
    }
  }
  for (const { key, plaintext } of plan.settings) {
    db.prepare('UPDATE settings SET value = ? WHERE key = ?').run(seal(plaintext, newKey), key);
  }
}

function mismatchedRow(db, { spec, id, plaintext }, newKey) {
  const fpColumn = spec.fingerprint ? `, ${spec.fingerprint.column} AS stored_fp` : '';
  const row = db
    .prepare(`SELECT ${spec.column} AS sealed${fpColumn} FROM ${spec.table} WHERE id = ?`)
    .get(id);
  if (!row || open(row.sealed, newKey) !== plaintext) return `${spec.table} ${id}`;
  const expected = spec.fingerprint && fingerprint(plaintext, newKey, spec.fingerprint.prefix);
  return spec.fingerprint && row.stored_fp !== expected ? `${spec.table} ${id} (fingerprint)` : null;
}

/** Re-read every rewritten value with the NEW key; returns the first mismatch or null. */
function findMismatch(db, plan, newKey) {
  for (const entry of plan.rows) {
    const bad = mismatchedRow(db, entry, newKey);
    if (bad) return bad;
  }
  for (const { key, plaintext } of plan.settings) {
    const row = db.prepare('SELECT value FROM settings WHERE key = ?').get(key);
    if (!row || open(row.value, newKey) !== plaintext) return `settings ${key}`;
  }
  return null;
}

function conflictMessage(error) {
  if (!/UNIQUE/i.test(String(error?.message))) return null;
  return (
    'two credentials of one provider would share a fingerprint: the database already ' +
    'held a duplicate key. Nothing was changed (rolled back).'
  );
}

/**
 * Write phase: back up, then one EXCLUSIVE transaction that rewrites, verifies and either
 * commits or rolls everything back. `hooks.beforeVerify(db)` lets tests damage a row.
 */
export function applyRotation(db, dbPath, plan, newKey, hooks = {}) {
  db.exec('PRAGMA wal_checkpoint(TRUNCATE)');
  const backup = backupPathFor(dbPath, hooks.now);
  db.exec(`VACUUM INTO '${backup.replace(/'/g, "''")}'`);
  db.exec('BEGIN EXCLUSIVE');
  try {
    writeRotated(db, plan, newKey);
    hooks.beforeVerify?.(db);
    const mismatch = findMismatch(db, plan, newKey);
    if (mismatch) throw new RotationError(`verification failed at ${mismatch}; rolled back`, 5);
    const stamp = String((hooks.now ?? new Date()).getTime());
    db.prepare("INSERT OR REPLACE INTO settings (key, value) VALUES ('encryption.rotated_at', ?)")
      .run(stamp);
    db.exec('COMMIT');
  } catch (error) {
    try {
      db.exec('ROLLBACK');
    } catch {
      // the transaction is already gone; the original error matters more
    }
    const conflict = conflictMessage(error);
    throw conflict ? new RotationError(conflict, 5) : error;
  }
  return { backup };
}

/* ------------------------------------------------------------------- main */

/** True when something accepts TCP connections on the gateway port (best effort). */
export function isGatewayReachable(port, timeoutMs = 1000) {
  return new Promise((resolve) => {
    const socket = connect({ host: '127.0.0.1', port, timeout: timeoutMs });
    socket.once('connect', () => {
      socket.destroy();
      resolve(true);
    });
    socket.once('timeout', () => {
      socket.destroy();
      resolve(false);
    });
    socket.once('error', () => resolve(false));
  });
}

/** Take and release the write lock; fails when another connection is writing. */
function assertDatabaseIdle(db) {
  try {
    db.exec('BEGIN EXCLUSIVE');
    db.exec('ROLLBACK');
  } catch (error) {
    throw new RotationError(
      `the database is busy (${error.message}). Stop the gateway and retry. Note that an ` +
        'idle gateway holds no write lock, so this check alone never proves it is stopped.',
      4,
    );
  }
}

function summarize(plan, apply) {
  const count = (table) => plan.rows.filter((row) => row.spec.table === table).length;
  const lines = [
    `providers: ${count('providers')}, credentials: ${count('provider_credentials')}, ` +
      `settings: ${plan.settings.length}`,
    `airports: ${count('airports')}, nodes: ${count('airport_nodes')}`,
    `fingerprints repaired: ${plan.repaired}`,
    `unreadable rows skipped: ${plan.skipped ?? 0}`,
  ];
  if (!apply) lines.push('dry-run: nothing was written. Add --apply --confirm-gateway-stopped.');
  return lines;
}

function followUp(backup) {
  return [
    `backup: ${backup} (it holds data sealed with the OLD key; destroy it once you are sure)`,
    'next: set ENCRYPTION_KEY to the new key BEFORE starting the gateway, then start it.',
    'rollback: stop the gateway, copy the backup over DATABASE_PATH, restore the old key.',
  ];
}

async function runRotation(options, io) {
  const { oldKey, newKey, oldKeySource } = readKeys(io.env, options.newKeyFile, io.envFile);
  if (!existsSync(options.db)) throw new RotationError(`database not found: ${options.db}`, 2);
  io.out(`old key read from: ${oldKeySource}`);
  const db = new DatabaseSync(options.db, { readOnly: !options.apply });
  try {
    const plan = planRotation(db, oldKey);
    if (plan.unreadable.length > 0 && !options.skipUnreadable) {
      plan.unreadable.forEach((ref) => io.err(`unreadable: ${ref}`));
      throw new RotationError(
        `${plan.unreadable.length} row(s) cannot be decrypted with the current key; nothing ` +
          'was changed. Fix them or pass --skip-unreadable.',
        3,
      );
    }
    plan.skipped = plan.unreadable.length;
    if (options.apply) {
      const port = Number(io.env.PORT) || 3000;
      if (await io.portProbe(port)) {
        throw new RotationError(`something is listening on 127.0.0.1:${port}; stop the gateway`, 4);
      }
      assertDatabaseIdle(db);
      const { backup } = applyRotation(db, options.db, plan, newKey, io.hooks);
      summarize(plan, true).forEach((line) => io.out(line));
      followUp(backup).forEach((line) => io.out(line));
    } else {
      summarize(plan, false).forEach((line) => io.out(line));
    }
  } finally {
    db.close();
  }
}

/**
 * Run the CLI. Returns the exit code instead of exiting so tests can drive it.
 * `io` = { env, out, err, portProbe, envFile, hooks }; every field has a real default.
 */
export async function main(argv, io = {}) {
  const context = {
    env: process.env,
    out: (line) => console.log(line),
    err: (line) => console.error(line),
    portProbe: isGatewayReachable,
    envFile: '.env.local',
    ...io,
  };
  try {
    const options = parseArgs(argv);
    if (options.help) {
      context.out('usage: rotate-encryption-key.mjs --db <file> --new-key-file <file> [--apply --confirm-gateway-stopped] [--skip-unreadable]');
      return 0;
    }
    validateOptions(options);
    await runRotation(options, context);
    return 0;
  } catch (error) {
    if (error instanceof RotationError) {
      context.err(`error: ${error.message}`);
      return error.exitCode;
    }
    context.err(`error: ${error?.message ?? error}`);
    return 5;
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  process.exitCode = await main(process.argv.slice(2));
}

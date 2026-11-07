/**
 * Enforce the administrator password on an existing database.
 *
 *   node scripts/set-admin-password.mjs --config deploy/test-env.env --db data/aragon.db --apply
 *   node scripts/set-admin-password.mjs --db data/aragon.db --apply        (reads .env.local)
 *   node scripts/set-admin-password.mjs --db data/aragon.db --dry-run      (says what it would do)
 *
 * Why this exists: `ADMIN_PASSWORD` is consulted by `ensureBootstrapAdmin` only while no
 * `users` row exists. Once the row exists it is authoritative, so editing `.env.local`
 * alone never changes a live password and a redeploy of an existing database keeps
 * whatever hash is already in the row. Wanting "every deployment ends up with this
 * password" therefore needs a step that writes the row, which is what this is.
 *
 * Self-contained on purpose, like `scripts/rotate-encryption-key.mjs`: node:sqlite +
 * node:crypto only, no `@/` alias, no TS loader. It mirrors `src/lib/password.ts`
 * (`scrypt$N,r,p$saltHex$hashHex`, scrypt N=16384 r=8 p=1, 16-byte salt, 64-byte key),
 * the password policy in `validatePasswordStrength`, and the two statements
 * `setUserPassword` issues in `src/lib/users.ts`. If any of those change, change this
 * file and `tests/unit/set-admin-password.test.ts` with them - that test hashes with this
 * script and verifies with the application code, and the reverse.
 *
 * The password is never taken from the command line: an argument lands in shell history
 * and in the process list. Use --password-file, or let the script read .env.local / a
 * config file. Nothing here ever prints the password or the stored hash.
 *
 * Exit codes: 0 ok / already correct, 2 bad arguments, 3 no such user or users table,
 *             4 password rejected by the policy, 5 write failed (rolled back).
 */
import { randomBytes, scryptSync, timingSafeEqual } from 'node:crypto';
import { existsSync, readFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';

// getBuiltinModule (not a static import) so test runners that rewrite `node:`
// specifiers still load the real experimental module, as src/lib/db.ts does.
const { DatabaseSync } = process.getBuiltinModule('node:sqlite');

const SCRYPT_PREFIX = 'scrypt';
const SCRYPT_PARAMS = { N: 16_384, r: 8, p: 1 };
const SALT_BYTES = 16;
const KEY_BYTES = 64;
const MAX_SCRYPT_MEMORY_BYTES = 256 * 1024 * 1024;
const MIN_PASSWORD_LENGTH = 8;
const MAX_PASSWORD_LENGTH = 200;
const MIN_NAME_FRAGMENT_LENGTH = 3;
const PASSWORD_FORMAT_PATTERN =
  /^scrypt\$([0-9]{1,8}),([0-9]{1,4}),([0-9]{1,4})\$([0-9a-f]{16,128})\$([0-9a-f]{32,256})$/i;

export class AdminPasswordError extends Error {
  constructor(message, exitCode) {
    super(message);
    this.name = 'AdminPasswordError';
    this.exitCode = exitCode;
  }
}

/* ------------------------------------------------------------------ hashing */

function derive(password, salt, params) {
  return scryptSync(password, salt, KEY_BYTES, {
    N: params.N,
    r: params.r,
    p: params.p,
    maxmem: MAX_SCRYPT_MEMORY_BYTES,
  });
}

/** `scrypt$N,r,p$saltHex$hashHex` - the exact shape `src/lib/password.ts` stores. */
export function hashPassword(password, params = SCRYPT_PARAMS) {
  const salt = randomBytes(SALT_BYTES);
  const digest = derive(password, salt, params);
  return (
    `${SCRYPT_PREFIX}$${params.N},${params.r},${params.p}` +
    `$${salt.toString('hex')}$${digest.toString('hex')}`
  );
}

/** Constant-time verify; a malformed or foreign hash is `false`, never a throw. */
export function verifyPassword(password, stored) {
  if (typeof password !== 'string' || password.length === 0) return false;
  const match = PASSWORD_FORMAT_PATTERN.exec(String(stored ?? '').trim());
  if (!match) return false;
  const params = { N: Number(match[1]), r: Number(match[2]), p: Number(match[3]) };
  let digest;
  try {
    digest = derive(password, Buffer.from(match[4], 'hex'), params);
  } catch {
    return false;
  }
  const expected = Buffer.from(match[5], 'hex');
  return expected.length === digest.length && timingSafeEqual(expected, digest);
}

/* ------------------------------------------------------------------- policy */

function usernameFragments(username) {
  if (typeof username !== 'string') return [];
  const lower = username.trim().toLowerCase();
  const fragments = new Set();
  if (lower.length >= MIN_NAME_FRAGMENT_LENGTH) fragments.add(lower);
  for (const part of lower.split(/[^a-z0-9]+/)) {
    if (part.length >= MIN_NAME_FRAGMENT_LENGTH) fragments.add(part);
  }
  return [...fragments];
}

/**
 * The same rules `validatePasswordStrength` applies, so this script cannot write a
 * hash the login route would then refuse to produce.
 *
 * @returns {string | null} a human-readable reason, or null when acceptable.
 */
export function checkPasswordPolicy(password, username) {
  if (typeof password !== 'string' || password.length === 0) return 'password is empty';
  if (password !== password.trim()) return 'password has leading or trailing whitespace';
  if (password.length < MIN_PASSWORD_LENGTH) {
    return `password is ${password.length} characters, the minimum is ${MIN_PASSWORD_LENGTH}`;
  }
  if (password.length > MAX_PASSWORD_LENGTH) {
    return `password is longer than ${MAX_PASSWORD_LENGTH} characters`;
  }
  if (!/\p{L}/u.test(password)) return 'password needs at least one letter';
  if (!/[0-9]/.test(password)) return 'password needs at least one digit';
  const haystack = password.toLowerCase();
  for (const fragment of usernameFragments(username)) {
    if (haystack.includes(fragment)) return 'password contains part of the username';
  }
  return null;
}

/* ---------------------------------------------------------------- arguments */

const VALUE_FLAGS = {
  '--db': 'db',
  '--username': 'username',
  '--password-file': 'passwordFile',
  '--config': 'config',
  '--env-file': 'envFile',
};
const SWITCHES = {
  '--apply': 'apply',
  '--dry-run': 'dryRun',
  '--keep-sessions': 'keepSessions',
  '--help': 'help',
};

export function parseArgs(argv) {
  const options = {
    apply: false,
    dryRun: false,
    keepSessions: false,
    help: false,
    db: 'data/aragon.db',
    username: 'admin',
    envFile: '.env.local',
  };
  for (let index = 0; index < argv.length; index += 1) {
    const flag = argv[index];
    if (flag === '--password' || flag.startsWith('--password=')) {
      throw new AdminPasswordError(
        'refusing --password: an argument lands in shell history and in the process ' +
          'list. Use --password-file, or let the script read --config / --env-file.',
        2,
      );
    }
    if (flag in VALUE_FLAGS) {
      const value = argv[(index += 1)];
      if (!value || value.startsWith('--')) {
        throw new AdminPasswordError(`${flag} needs a value`, 2);
      }
      options[VALUE_FLAGS[flag]] = value;
    } else if (flag in SWITCHES) {
      options[SWITCHES[flag]] = true;
    } else {
      throw new AdminPasswordError(`unknown argument ${flag}`, 2);
    }
  }
  return options;
}

export function validateOptions(options) {
  if (options.help) return;
  if (options.apply && options.dryRun) {
    throw new AdminPasswordError('--apply and --dry-run conflict', 2);
  }
  if (!options.apply && !options.dryRun) {
    throw new AdminPasswordError('choose --apply or --dry-run', 2);
  }
  if (!existsSync(options.db)) {
    throw new AdminPasswordError(`database file not found: ${options.db}`, 2);
  }
}

/* ------------------------------------------------------------- value lookup */

/**
 * Read one variable out of a dotenv-shaped file, applying the same quoting rules
 * `@next/env` uses: a value wrapped in matching quotes is unquoted verbatim, an
 * unquoted value stops at ` #`.
 *
 * Getting this wrong is the whole reason `deploy/test-env.env` quotes its value: with
 * an unquoted `#` the loader would hand the app only the part before the comment.
 */
export function readDotenvValue(path, name) {
  if (!existsSync(path)) return undefined;
  const pattern = new RegExp(`^\\s*(?:export\\s+)?${name}\\s*=\\s*(.*)$`);
  for (const line of readFileSync(path, 'utf8').split(/\r?\n/)) {
    if (/^\s*#/.test(line)) continue;
    const match = pattern.exec(line);
    if (!match) continue;
    let value = match[1].trim();
    const quoted =
      value.length >= 2 && value[0] === value[value.length - 1] && (value[0] === '"' || value[0] === "'");
    if (quoted) {
      value = value.slice(1, -1);
    } else {
      // An unquoted value ends at the first `#`, whether or not a space precedes it:
      // `ADMIN_PASSWORD=7#rA3310` loads as "7" (measured against @next/env). Requiring a
      // space here was a real bug - it made this helper disagree with the loader, so the
      // script would have written a hash for a password the app could never send.
      const comment = value.indexOf('#');
      if (comment !== -1) value = value.slice(0, comment).trim();
    }
    return value;
  }
  return undefined;
}

/**
 * Resolve the target password, most explicit source first.
 *
 * Precedence: --password-file, then ADMIN_PASSWORD in the environment, then the
 * --config file, then --env-file. The config file outranks .env.local on purpose: the
 * config is the committed intent for this environment, while .env.local is whatever the
 * box currently happens to hold.
 */
function resolvePassword(options) {
  if (options.passwordFile) {
    if (!existsSync(options.passwordFile)) {
      throw new AdminPasswordError(`--password-file not found: ${options.passwordFile}`, 2);
    }
    const raw = readFileSync(options.passwordFile, 'utf8');
    // A trailing newline is an editor artifact, not part of the password.
    return raw.replace(/\r?\n$/, '');
  }
  const fromEnv = process.env.ADMIN_PASSWORD;
  if (typeof fromEnv === 'string' && fromEnv.length > 0) return fromEnv;
  if (options.config) {
    const fromConfig = readDotenvValue(options.config, 'ADMIN_PASSWORD');
    if (fromConfig !== undefined) return fromConfig;
  }
  const fromEnvFile = readDotenvValue(options.envFile, 'ADMIN_PASSWORD');
  if (fromEnvFile !== undefined) return fromEnvFile;
  throw new AdminPasswordError(
    'no password source: pass --password-file, --config, or set ADMIN_PASSWORD in ' +
      `the environment or in ${options.envFile}`,
    2,
  );
}

/* ----------------------------------------------------------------- database */

function findUser(db, username, dbPath) {
  let row;
  try {
    row = db
      .prepare(
        'SELECT id, username, role, status, password_hash FROM users ' +
          'WHERE username_lower = ?',
      )
      .get(String(username).toLowerCase());
  } catch (error) {
    throw new AdminPasswordError(`cannot read the users table: ${error.message}`, 3);
  }
  if (!row) throw new AdminPasswordError(`no user named "${username}" in ${dbPath}`, 3);
  return row;
}

function countActiveSessions(db, userId) {
  const row = db
    .prepare('SELECT COUNT(*) AS n FROM user_sessions WHERE user_id = ? AND revoked_at IS NULL')
    .get(userId);
  return Number(row?.n ?? 0);
}

/**
 * Write the hash and (unless told otherwise) revoke every session of the account,
 * exactly as `setUserPassword` does. Both statements run in one transaction so a
 * failure cannot leave a new password with the old cookies still alive.
 */
function applyPassword(db, user, password, options) {
  const now = Date.now();
  const hash = hashPassword(password);
  db.exec('BEGIN IMMEDIATE');
  try {
    db.prepare('UPDATE users SET password_hash = ?, updated_at = ? WHERE id = ?').run(
      hash,
      now,
      user.id,
    );
    let revoked = 0;
    if (!options.keepSessions) {
      const result = db
        .prepare('UPDATE user_sessions SET revoked_at = ? WHERE user_id = ? AND revoked_at IS NULL')
        .run(now, user.id);
      revoked = Number(result?.changes ?? 0);
    }
    db.exec('COMMIT');
    return { hash, revoked };
  } catch (error) {
    try {
      db.exec('ROLLBACK');
    } catch {
      // A rollback that itself fails must not hide the original error.
    }
    throw new AdminPasswordError(`write failed and was rolled back: ${error.message}`, 5);
  }
}

/* --------------------------------------------------------------------- main */

const USAGE = [
  'usage: set-admin-password.mjs --db <file> (--apply | --dry-run) [options]',
  '',
  '  --db <file>           sqlite database (default data/aragon.db)',
  '  --username <name>     account to reset (default admin)',
  '  --config <file>       dotenv file holding ADMIN_PASSWORD (e.g. deploy/test-env.env)',
  '  --env-file <file>     fallback dotenv file (default .env.local)',
  '  --password-file <p>   read the password from a file instead',
  '  --keep-sessions       do not revoke the account\'s existing sessions',
  '  --apply | --dry-run   write, or only report what would change',
  '',
  'The password is never printed and never accepted as a command-line argument.',
].join('\n');

export async function main(argv, io = {}) {
  const out = io.out ?? ((line) => console.log(line));
  try {
    const options = parseArgs(argv);
    if (options.help) {
      out(USAGE);
      return 0;
    }
    validateOptions(options);

    const password = resolvePassword(options);
    const db = new DatabaseSync(options.db, { readOnly: !options.apply });
    try {
      const user = findUser(db, options.username, options.db);
      const reason = checkPasswordPolicy(password, user.username);
      if (reason) throw new AdminPasswordError(reason, 4);

      out(`database:   ${options.db}`);
      out(`account:    ${user.username} (${user.role}/${user.status})`);
      out(`hash now:   ${String(user.password_hash).slice(0, 24)}...`);

      if (verifyPassword(password, user.password_hash)) {
        out('verdict:    already set - the stored hash validates this password, no write');
        return 0;
      }

      const sessions = countActiveSessions(db, user.id);
      out(`sessions:   ${sessions} active`);
      if (options.dryRun) {
        out(`verdict:    would replace the hash and revoke ${options.keepSessions ? 0 : sessions} session(s)`);
        return 0;
      }

      const { hash, revoked } = applyPassword(db, user, password, options);
      out(`hash after: ${hash.slice(0, 24)}...`);
      out(`verdict:    updated; revoked ${revoked} session(s)`);
      return 0;
    } finally {
      db.close();
    }
  } catch (error) {
    if (error instanceof AdminPasswordError) {
      out(`error: ${error.message}`);
      return error.exitCode;
    }
    out(`error: ${error instanceof Error ? error.message : String(error)}`);
    return 5;
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  process.exitCode = await main(process.argv.slice(2));
}

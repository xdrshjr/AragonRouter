/**
 * C-ADMIN-PW: `scripts/set-admin-password.mjs` must agree with the application.
 *
 * The script duplicates the scrypt format and the two statements `setUserPassword`
 * issues, because it has to run without a TS loader and without an admin session. A
 * duplicated crypto format is exactly the kind of thing that drifts silently, so every
 * test here crosses the boundary in both directions:
 *
 *   - a hash written by the script is accepted by the application's `verifyPassword`;
 *   - a hash written by `hashPassword` is accepted by the script's verifier;
 *   - the script's policy agrees with `validatePasswordStrength`, including the `#` case
 *     that motivated the whole exercise;
 *   - the write path is exercised against a throwaway database file (never the suite's
 *     `:memory:` handle, and never a real path under `data/`).
 */
// getBuiltinModule, not a static `node:sqlite` import: the vitest config rewrites `node:`
// specifiers and resolves `sqlite` as a missing file (the same hazard the script documents).
const { DatabaseSync } = process.getBuiltinModule('node:sqlite');
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { hashPassword as appHash, verifyPassword as appVerify } from '@/lib/password';

// @ts-expect-error - plain ESM script, deliberately outside the TypeScript program
import * as script from '../../scripts/set-admin-password.mjs';

const PASSWORD = '7#rA3310';

let dir: string;

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'admin-pw-'));
});

afterEach(() => {
  rmSync(dir, { recursive: true, force: true });
});

describe('hash format: the script and the app agree', () => {
  it('writes a hash the application verifies', () => {
    const stored = script.hashPassword(PASSWORD);
    expect(stored.startsWith('scrypt$16384,8,1$')).toBe(true);
    expect(appVerify(PASSWORD, stored)).toBe(true);
    expect(appVerify('7', stored)).toBe(false);
  });

  it('verifies a hash the application wrote', () => {
    const stored = appHash(PASSWORD);
    expect(script.verifyPassword(PASSWORD, stored)).toBe(true);
    expect(script.verifyPassword('7', stored)).toBe(false);
  });

  it('rejects the truncated value an unquoted "#" would produce', () => {
    // This is the failure mode the deploy file guards against: `ADMIN_PASSWORD=7#rA3310`
    // in a dotenv file yields "7", and "7" must never authenticate.
    const stored = script.hashPassword(PASSWORD);
    expect(script.verifyPassword('7', stored)).toBe(false);
    expect(PASSWORD).not.toBe('7');
  });

  it('never throws on a malformed or foreign hash', () => {
    for (const bad of ['', 'nonsense', 'scrypt$x$y', null, undefined, 42, 'scrypt$16384,8,1$zz$zz']) {
      expect(script.verifyPassword(PASSWORD, bad)).toBe(false);
    }
  });

  it('is salted: the same password hashes differently twice', () => {
    const first = script.hashPassword(PASSWORD);
    const second = script.hashPassword(PASSWORD);
    expect(first).not.toBe(second);
    expect(script.verifyPassword(PASSWORD, first)).toBe(true);
    expect(script.verifyPassword(PASSWORD, second)).toBe(true);
  });
});

describe('policy: the script refuses what the login would never produce', () => {
  it('agrees with validatePasswordStrength on the deployed default', () => {
    expect(script.checkPasswordPolicy(PASSWORD, 'admin')).toBeNull();
  });

  it('rejects a password shorter than eight characters', () => {
    expect(script.checkPasswordPolicy('7a', 'admin')).toContain('minimum');
  });

  it('rejects a password without a digit or without a letter', () => {
    expect(script.checkPasswordPolicy('onlyletters', 'admin')).toContain('digit');
    expect(script.checkPasswordPolicy('12345678', 'admin')).toContain('letter');
  });

  it('rejects a password that contains the username', () => {
    expect(script.checkPasswordPolicy('admin2026x', 'admin')).toContain('username');
  });

  it('rejects leading or trailing whitespace, which dotenv would strip', () => {
    expect(script.checkPasswordPolicy(' 7#rA3310', 'admin')).toContain('whitespace');
  });
});

describe('arguments: no password on the command line', () => {
  it('refuses --password and points at the file alternative', () => {
    expect(() => script.parseArgs(['--password', PASSWORD])).toThrow(/--password-file/);
    expect(() => script.parseArgs([`--password=${PASSWORD}`])).toThrow(/process list|--password-file/);
  });

  it('defaults to the documented database and account', () => {
    const parsed = script.parseArgs(['--dry-run']);
    expect(parsed.db).toBe('data/aragon.db');
    expect(parsed.username).toBe('admin');
    expect(parsed.dryRun).toBe(true);
  });

  it('requires exactly one of --apply / --dry-run', () => {
    expect(() => script.validateOptions(script.parseArgs([]))).toThrow(/--apply|--dry-run/);
    expect(() => script.validateOptions(script.parseArgs(['--apply', '--dry-run']))).toThrow(
      /conflict/,
    );
  });
});

describe('dotenv reading: the quoting rule that made this necessary', () => {
  it('reads a quoted value verbatim, hash included', () => {
    const file = join(dir, 'test-env.env');
    writeFileSync(file, `ADMIN_PASSWORD="${PASSWORD}"\n`);
    expect(script.readDotenvValue(file, 'ADMIN_PASSWORD')).toBe(PASSWORD);
  });

  it('stops an unquoted value at the comment marker, as @next/env does', () => {
    const file = join(dir, 'unquoted.env');
    writeFileSync(file, `ADMIN_PASSWORD=${PASSWORD}\n`);
    expect(script.readDotenvValue(file, 'ADMIN_PASSWORD')).toBe('7');
  });

  it('ignores commented-out lines and honours export', () => {
    const file = join(dir, 'mixed.env');
    writeFileSync(
      file,
      `# ADMIN_PASSWORD="wrong"\n#ADMIN_PASSWORD=nope\nexport ADMIN_PASSWORD="${PASSWORD}"\n`,
    );
    expect(script.readDotenvValue(file, 'ADMIN_PASSWORD')).toBe(PASSWORD);
  });

  it('returns undefined for a missing file or a missing key', () => {
    expect(script.readDotenvValue(join(dir, 'absent.env'), 'ADMIN_PASSWORD')).toBeUndefined();
    const file = join(dir, 'other.env');
    writeFileSync(file, 'SOMETHING_ELSE=1\n');
    expect(script.readDotenvValue(file, 'ADMIN_PASSWORD')).toBeUndefined();
  });

  it('the shipped deploy/test-env.env really carries the full password', () => {
    const shipped = join(process.cwd(), 'deploy', 'test-env.env');
    expect(script.readDotenvValue(shipped, 'ADMIN_PASSWORD')).toBe(PASSWORD);
  });
});

describe('end to end against a real database', () => {
  // These tests build their own throwaway database file instead of borrowing the
  // suite's handle. The suite runs with DATABASE_PATH=":memory:", and the script opens
  // its own connection - to a *different* empty in-memory database - so reusing it is
  // impossible; falling back to a real path once made a test write to the developer's
  // `data/aragon.db`. A temp file keeps this test hermetic.
  const BEFORE = 'placeholder-before-1';

  function makeDatabase(): string {
    const dbPath = join(dir, 'probe.db');
    const db = new DatabaseSync(dbPath);
    db.exec(`
      CREATE TABLE users (
        id TEXT PRIMARY KEY, username TEXT NOT NULL, username_lower TEXT NOT NULL,
        display_name TEXT, password_hash TEXT NOT NULL, role TEXT NOT NULL,
        status TEXT NOT NULL, tier TEXT NOT NULL DEFAULT 'basic',
        created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL, last_login_at INTEGER
      );
      CREATE TABLE user_sessions (
        id TEXT PRIMARY KEY, user_id TEXT NOT NULL, token_hash TEXT NOT NULL,
        created_at INTEGER NOT NULL, last_seen_at INTEGER, expires_at INTEGER NOT NULL,
        revoked_at INTEGER, user_agent TEXT, ip TEXT
      );
    `);
    const now = Date.now();
    const insert = db.prepare(
      `INSERT INTO users (id, username, username_lower, display_name, password_hash, role,
         status, tier, created_at, updated_at, last_login_at)
       VALUES (?, ?, ?, ?, ?, ?, 'active', 'basic', ?, ?, NULL)`,
    );
    insert.run('u-admin', 'admin', 'admin', 'Administrator', appHash(BEFORE), 'admin', now, now);
    insert.run('u-member', 'member-keep', 'member-keep', 'Member', appHash('MemberPass1'), 'member', now, now);
    db.prepare(
      `INSERT INTO user_sessions (id, user_id, token_hash, created_at, expires_at)
       VALUES ('s-admin', 'u-admin', 'hash', ?, ?)`,
    ).run(now, now + 86_400_000);
    db.close();
    return dbPath;
  }

  function passwordFile(): string {
    const path = join(dir, 'pw.txt');
    writeFileSync(path, PASSWORD);
    return path;
  }

  async function runScript(args: string[]): Promise<{ code: number; text: string }> {
    const lines: string[] = [];
    const code = await script.main(args, { out: (line: string) => lines.push(line) });
    return { code, text: lines.join('\n') };
  }

  function readHash(dbPath: string, username: string): string {
    const db = new DatabaseSync(dbPath, { readOnly: true });
    const row = db.prepare('SELECT password_hash FROM users WHERE username_lower = ?').get(username);
    db.close();
    return String((row as { password_hash: string }).password_hash);
  }

  it('replaces the hash and revokes sessions, then is idempotent', async () => {
    const dbPath = makeDatabase();
    const first = await runScript([
      '--db', dbPath, '--password-file', passwordFile(), '--apply',
    ]);
    expect(first.code).toBe(0);
    expect(first.text).toContain('revoked 1 session(s)');

    // The application's own verifier accepts the new hash and rejects the old one.
    const stored = readHash(dbPath, 'admin');
    expect(appVerify(PASSWORD, stored)).toBe(true);
    expect(appVerify(BEFORE, stored)).toBe(false);

    // The session that existed before the reset is dead.
    const db = new DatabaseSync(dbPath, { readOnly: true });
    const session = db.prepare("SELECT revoked_at FROM user_sessions WHERE id = 's-admin'").get();
    db.close();
    expect((session as { revoked_at: number | null }).revoked_at).not.toBeNull();

    // A second run changes nothing and says so.
    const second = await runScript([
      '--db', dbPath, '--password-file', passwordFile(), '--apply',
    ]);
    expect(second.code).toBe(0);
    expect(second.text).toContain('already set');
    expect(readHash(dbPath, 'admin')).toBe(stored);
  });

  it('reports but does not write under --dry-run', async () => {
    const dbPath = makeDatabase();
    const { code, text } = await runScript([
      '--db', dbPath, '--password-file', passwordFile(), '--dry-run',
    ]);
    expect(code).toBe(0);
    expect(text).toContain('would replace');
    expect(appVerify(BEFORE, readHash(dbPath, 'admin'))).toBe(true);
  });

  it('leaves other accounts alone', async () => {
    const dbPath = makeDatabase();
    const memberBefore = readHash(dbPath, 'member-keep');
    await runScript(['--db', dbPath, '--password-file', passwordFile(), '--apply']);
    expect(readHash(dbPath, 'member-keep')).toBe(memberBefore);
  });

  it('keeps sessions when asked to', async () => {
    const dbPath = makeDatabase();
    const { code, text } = await runScript([
      '--db', dbPath, '--password-file', passwordFile(), '--apply', '--keep-sessions',
    ]);
    expect(code).toBe(0);
    expect(text).toContain('revoked 0 session(s)');
    const db = new DatabaseSync(dbPath, { readOnly: true });
    const session = db.prepare("SELECT revoked_at FROM user_sessions WHERE id = 's-admin'").get();
    db.close();
    expect((session as { revoked_at: number | null }).revoked_at).toBeNull();
  });

  it('fails cleanly for an unknown account', async () => {
    const dbPath = makeDatabase();
    const { code, text } = await runScript([
      '--db', dbPath, '--username', 'nobody-here', '--password-file', passwordFile(), '--apply',
    ]);
    expect(code).toBe(3);
    expect(text).toContain('no user named');
  });

  it('fails with the policy exit code for a weak password', async () => {
    const dbPath = makeDatabase();
    const weak = join(dir, 'weak.txt');
    writeFileSync(weak, 'short1');
    const { code, text } = await runScript([
      '--db', dbPath, '--password-file', weak, '--apply',
    ]);
    expect(code).toBe(4);
    expect(text).toContain('minimum');
    // Nothing was written: the old password still validates.
    expect(appVerify(BEFORE, readHash(dbPath, 'admin'))).toBe(true);
  });

  it('refuses to open a database that is not there', () => {
    expect(() =>
      script.validateOptions(script.parseArgs(['--db', join(dir, 'nope.db'), '--dry-run'])),
    ).toThrow(/not found/);
  });
});

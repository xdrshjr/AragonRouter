import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join, relative, sep } from 'node:path';
import { describe, expect, it } from 'vitest';
import { ownsRecord, type OwnableRecord } from '@/lib/media/ownership';
import type { MediaCaller } from '@/lib/media/types';
import { adminCaller, memberCaller, memberKeyCaller, systemKeyCaller } from './caller-fixtures';

const OWNER = 'user-1';
const OTHER = 'user-2';
const ADMIN = 'admin-1';

/** An asset a member made from the console. */
const MEMBER_ASSET: OwnableRecord = { user_id: OWNER, owner_api_key_id: null };
/** An asset the member's own key made. */
const MEMBER_KEY_ASSET: OwnableRecord = { user_id: OWNER, owner_api_key_id: 'key-member-1' };
/** An asset an administrator made through a live test: owned by that administrator. */
const ADMIN_TEST_ASSET: OwnableRecord = { user_id: ADMIN, owner_api_key_id: null };
/** An unowned asset produced by the system-level key `key-system-1`. */
const SYSTEM_ASSET: OwnableRecord = { user_id: null, owner_api_key_id: 'key-system-1' };
/** An unowned job submitted by `key-system-1` (jobs name the key `api_key_id`). */
const SYSTEM_JOB: OwnableRecord = { user_id: null, api_key_id: 'key-system-1' };
/** An unowned record that names no key at all. */
const ORPHAN: OwnableRecord = { user_id: null, owner_api_key_id: null, api_key_id: null };

interface Case {
  caller: string;
  callerValue: MediaCaller;
  record: string;
  recordValue: OwnableRecord;
  expected: boolean;
}

const CALLERS: Record<string, MediaCaller> = {
  'the owner in the console': memberCaller({ userId: OWNER }),
  'the owner through a key': memberKeyCaller({ userId: OWNER }),
  'another member': memberCaller({ userId: OTHER, key: `user:${OTHER}` }),
  'another member through a key': memberKeyCaller({
    userId: OTHER,
    apiKeyId: 'key-member-2',
    key: `user:${OTHER}`,
  }),
  'an administrator': adminCaller(ADMIN),
  'an administrator through their own key': {
    ...adminCaller(ADMIN),
    via: 'key',
    apiKeyId: 'key-admin-1',
  },
  'the producing system key': systemKeyCaller('key-system-1'),
  'another system key': systemKeyCaller('key-system-2'),
};

const RECORDS: Record<string, OwnableRecord> = {
  "the member's console asset": MEMBER_ASSET,
  "the member's key asset": MEMBER_KEY_ASSET,
  "the administrator's live-test asset": ADMIN_TEST_ASSET,
  'an unowned system asset': SYSTEM_ASSET,
  'an unowned system job': SYSTEM_JOB,
  'an unowned orphan': ORPHAN,
};

const EXPECTED: Record<string, Record<string, boolean>> = {
  'the owner in the console': {
    "the member's console asset": true,
    "the member's key asset": true,
    "the administrator's live-test asset": false,
    'an unowned system asset': false,
    'an unowned system job': false,
    'an unowned orphan': false,
  },
  'the owner through a key': {
    "the member's console asset": true,
    "the member's key asset": true,
    "the administrator's live-test asset": false,
    'an unowned system asset': false,
    'an unowned system job': false,
    'an unowned orphan': false,
  },
  'another member': {
    "the member's console asset": false,
    "the member's key asset": false,
    "the administrator's live-test asset": false,
    'an unowned system asset': false,
    'an unowned system job': false,
    'an unowned orphan': false,
  },
  'another member through a key': {
    "the member's console asset": false,
    "the member's key asset": false,
    "the administrator's live-test asset": false,
    'an unowned system asset': false,
    'an unowned system job': false,
    'an unowned orphan': false,
  },
  'an administrator': {
    "the member's console asset": true,
    "the member's key asset": true,
    "the administrator's live-test asset": true,
    'an unowned system asset': true,
    'an unowned system job': true,
    'an unowned orphan': true,
  },
  'an administrator through their own key': {
    "the member's console asset": true,
    "the member's key asset": true,
    "the administrator's live-test asset": true,
    'an unowned system asset': true,
    'an unowned system job': true,
    'an unowned orphan': true,
  },
  // L-1: a system-level key is not an administrator. It reaches only what it produced.
  'the producing system key': {
    "the member's console asset": false,
    "the member's key asset": false,
    "the administrator's live-test asset": false,
    'an unowned system asset': true,
    'an unowned system job': true,
    'an unowned orphan': false,
  },
  'another system key': {
    "the member's console asset": false,
    "the member's key asset": false,
    "the administrator's live-test asset": false,
    'an unowned system asset': false,
    'an unowned system job': false,
    'an unowned orphan': false,
  },
};

function buildCases(): Case[] {
  const cases: Case[] = [];
  for (const [caller, callerValue] of Object.entries(CALLERS)) {
    for (const [record, recordValue] of Object.entries(RECORDS)) {
      const expected = EXPECTED[caller]?.[record];
      if (expected === undefined) throw new Error(`no expectation for ${caller} / ${record}`);
      cases.push({ caller, callerValue, record, recordValue, expected });
    }
  }
  return cases;
}

describe('ownsRecord', () => {
  it.each(buildCases())('$caller reading $record -> $expected', (testCase) => {
    expect(ownsRecord(testCase.callerValue, testCase.recordValue)).toBe(testCase.expected);
  });

  it('never lets "not tier limited" stand in for "administrator"', () => {
    const system = systemKeyCaller('key-system-1');
    expect(system.isUnscoped).toBe(true);
    expect(system.isAdmin).toBe(false);
    expect(ownsRecord(system, MEMBER_ASSET)).toBe(false);
    expect(ownsRecord({ ...memberCaller(), isUnscoped: true }, SYSTEM_ASSET)).toBe(false);
  });

  it('treats a console session as never owning an unowned record', () => {
    const session = memberCaller({ userId: OWNER, apiKeyId: null });
    expect(ownsRecord(session, SYSTEM_ASSET)).toBe(false);
    expect(ownsRecord(session, ORPHAN)).toBe(false);
  });

  it('does not match two absent values against each other', () => {
    const keyless = memberCaller({ userId: null, apiKeyId: null });
    expect(ownsRecord(keyless, ORPHAN)).toBe(false);
    expect(ownsRecord(keyless, MEMBER_ASSET)).toBe(false);
  });

  it('reads the asset column first and the job column as a fallback', () => {
    const producer = systemKeyCaller('key-system-1');
    expect(ownsRecord(producer, { user_id: null, owner_api_key_id: 'key-system-1' })).toBe(true);
    expect(ownsRecord(producer, { user_id: null, api_key_id: 'key-system-1' })).toBe(true);
    expect(ownsRecord(producer, { user_id: null, api_key_id: 'key-system-2' })).toBe(false);
  });
});

/* ------------------------------------------------------------------ *
 * AC-29: there is exactly one ownership predicate in the repository
 * ------------------------------------------------------------------ */

const SRC_ROOT = join(process.cwd(), 'src');
const OWNERSHIP_FILE = join(SRC_ROOT, 'lib', 'media', 'ownership.ts');

/** Property of a stored record on one side of a comparison, the caller's identity on the other. */
const RECORD_COLUMN = '(?:user_id|owner_api_key_id|api_key_id)';
const CALLER_IDENTITY = '(?:caller|userId|apiKeyId)';
const OWNERSHIP_COMPARISONS: readonly RegExp[] = [
  new RegExp(`\\.${RECORD_COLUMN}\\s*[!=]==?\\s*[\\w.?]*${CALLER_IDENTITY}`),
  new RegExp(`${CALLER_IDENTITY}[\\w.?]*\\s*[!=]==?\\s*[\\w.?]*\\.${RECORD_COLUMN}\\b`),
];

/** Source lines that compare a record's owner column with the caller's identity. */
function findOwnershipComparisons(source: string): string[] {
  return source
    .split('\n')
    .filter((line) => OWNERSHIP_COMPARISONS.some((pattern) => pattern.test(line)));
}

function listSourceFiles(directory: string): string[] {
  const files: string[] = [];
  for (const name of readdirSync(directory)) {
    const path = join(directory, name);
    if (statSync(path).isDirectory()) files.push(...listSourceFiles(path));
    else if (/\.tsx?$/.test(name)) files.push(path);
  }
  return files;
}

function isMediaSource(path: string): boolean {
  const normalized = relative(SRC_ROOT, path).split(sep).join('/');
  return normalized.startsWith('lib/media/') || /^app\/api\/.*media/.test(normalized);
}

describe('the ownership predicate has one implementation', () => {
  it('detects a hand-written predicate and ignores SQL and null checks', () => {
    const countHits = (line: string): number => findOwnershipComparisons(line).length;
    expect(countHits('if (asset.user_id === caller.userId) return true;')).toBe(1);
    expect(countHits('return job.api_key_id !== caller.apiKeyId;')).toBe(1);
    expect(countHits('caller.userId === row.user_id')).toBe(1);
    expect(countHits('const mine = asset.owner_api_key_id === apiKeyId;')).toBe(1);
    expect(countHits("'SELECT * FROM media_jobs WHERE user_id = ?'")).toBe(0);
    expect(countHits('if (row.user_id === null) return false;')).toBe(0);
    expect(countHits('const owned = row.user_id !== null;')).toBe(0);
  });

  it('defines ownsRecord only in ownership.ts', () => {
    const definitions = listSourceFiles(SRC_ROOT).filter((path) =>
      /export\s+function\s+ownsRecord\b/.test(readFileSync(path, 'utf8')),
    );
    expect(definitions).toEqual([OWNERSHIP_FILE]);
  });

  it('compares record owners with the caller nowhere else in the media code', () => {
    const offenders: string[] = [];
    for (const path of listSourceFiles(SRC_ROOT)) {
      if (path === OWNERSHIP_FILE || !isMediaSource(path)) continue;
      const hits = findOwnershipComparisons(readFileSync(path, 'utf8'));
      if (hits.length > 0) offenders.push(`${relative(SRC_ROOT, path)}: ${hits.join(' | ')}`);
    }
    expect(offenders).toEqual([]);
  });

  it('does not compare asset owner keys anywhere in src at all', () => {
    const offenders: string[] = [];
    for (const path of listSourceFiles(SRC_ROOT)) {
      if (path === OWNERSHIP_FILE) continue;
      const hits = readFileSync(path, 'utf8')
        .split('\n')
        .filter((line) => /owner_api_key_id\s*[!=]==/.test(line));
      if (hits.length > 0) offenders.push(`${relative(SRC_ROOT, path)}: ${hits.join(' | ')}`);
    }
    expect(offenders).toEqual([]);
  });
});

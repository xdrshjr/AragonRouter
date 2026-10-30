import { describe, expect, it } from 'vitest';
import {
  CREDENTIAL_KEY_MAX,
  CredentialValidationError,
  describeKeyProblem,
  fingerprintKey,
  maskKey,
  normalizeCredentialKey,
  normalizeCredentialLabel,
  parseKeyLines,
} from '@/lib/provider-credentials';
import { TEST_ENCRYPTION_KEY } from '../test-helpers';

const KEY_A = 'sk-line-aaaaaaaaaaaa';
const KEY_B = 'sk-line-bbbbbbbbbbbb';

describe('parseKeyLines: one key per line', () => {
  it('reads plain keys and counts blank and comment lines', () => {
    const parsed = parseKeyLines(`${KEY_A}\n\n# a comment\n${KEY_B}\n`);
    expect(parsed.keys).toEqual([KEY_A, KEY_B]);
    expect(parsed.blankLines).toBe(2);
    expect(parsed.commentLines).toBe(1);
    expect(parsed.invalid).toEqual([]);
  });

  it('copes with a BOM and every newline convention', () => {
    const parsed = parseKeyLines(`﻿${KEY_A}\r\n${KEY_B}\rsk-line-cccccccccccc\n`);
    expect(parsed.keys).toEqual([KEY_A, KEY_B, 'sk-line-cccccccccccc']);
  });

  it('strips wrapping quotes and a trailing comma or semicolon', () => {
    const parsed = parseKeyLines(`"${KEY_A}",\n'${KEY_B}';\n  ${KEY_A.replace('aaaa', 'cccc')}  `);
    expect(parsed.keys).toEqual([KEY_A, KEY_B, KEY_A.replace('aaaa', 'cccc')]);
  });

  it('reports bad lines by number and reason, never by content', () => {
    const tooLong = 'k'.repeat(CREDENTIAL_KEY_MAX + 1);
    const parsed = parseKeyLines(
      ['short', `Bearer ${KEY_A}`, tooLong, `${KEY_A}\u0007`, KEY_B].join('\n'),
    );
    expect(parsed.keys).toEqual([KEY_B]);
    expect(parsed.invalid).toEqual([
      { line: 1, reason: 'shorter than 8 characters' },
      { line: 2, reason: 'contains whitespace' },
      { line: 3, reason: `longer than ${CREDENTIAL_KEY_MAX} characters` },
      { line: 4, reason: 'contains control characters' },
    ]);
    expect(JSON.stringify(parsed.invalid)).not.toContain(KEY_A);
  });

  it('keeps the first of a duplicated key and counts the rest', () => {
    const parsed = parseKeyLines(`${KEY_A}\n${KEY_B}\n${KEY_A}\n${KEY_A}`);
    expect(parsed.keys).toEqual([KEY_A, KEY_B]);
    expect(parsed.duplicateInFile).toBe(2);
  });
});

describe('credential fields', () => {
  it('rejects empty, short and control-character keys with a reason', () => {
    expect(() => normalizeCredentialKey('   ')).toThrow(CredentialValidationError);
    expect(() => normalizeCredentialKey('abc')).toThrow(/shorter than 8/);
    expect(() => normalizeCredentialKey('sk-valid-key\nx')).toThrow(/control characters/);
    expect(normalizeCredentialKey('  sk-valid-key-1  ')).toBe('sk-valid-key-1');
    expect(normalizeCredentialKey('x', 1)).toBe('x');
    expect(describeKeyProblem('ok-key-123')).toBeNull();
  });

  it('keeps labels short and treats a blank label as absent', () => {
    expect(normalizeCredentialLabel(undefined)).toBeUndefined();
    expect(normalizeCredentialLabel('   ')).toBeUndefined();
    expect(normalizeCredentialLabel(' Team A ')).toBe('Team A');
    expect(() => normalizeCredentialLabel('x'.repeat(65))).toThrow(/at most 64/);
    expect(() => normalizeCredentialLabel(42)).toThrow(/string/);
  });

  it('masks short keys completely and long ones partially', () => {
    expect(maskKey('sk-123')).toBe('••••');
    expect(maskKey('sk-abcdefghijklmnop')).toBe('sk-a…mnop');
  });

  it('fingerprints deterministically and per secret, never as a bare hash', () => {
    const first = fingerprintKey(KEY_A, TEST_ENCRYPTION_KEY);
    expect(fingerprintKey(KEY_A, TEST_ENCRYPTION_KEY)).toBe(first);
    expect(fingerprintKey(KEY_A, 'another-secret')).not.toBe(first);
    expect(first).toMatch(/^[0-9a-f]{64}$/);
  });
});

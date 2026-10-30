import { describe, expect, it } from 'vitest';
import {
  REASON_CONTROL,
  REASON_TOO_LONG,
  REASON_TOO_SHORT,
  REASON_WHITESPACE,
  checkImportFile,
  checkImportLimits,
  describeImportLimit,
  describeKeyProblem,
  parseKeyLines,
} from '@/components/console/credential-import';
import { parseKeyLines as parseKeyLinesOnServer } from '@/lib/provider-credentials/validation';
import {
  CREDENTIAL_KEY_MAX_LENGTH,
  CREDENTIAL_KEY_MIN_LENGTH,
  IMPORT_FILE_MAX_BYTES,
  IMPORT_KEYS_MAX,
  PROVIDER_CREDENTIALS_MAX,
} from '@/components/console/types';
import * as serverLimits from '@/lib/provider-credentials/validation';

/**
 * The console parses a key list for an instant preview; the gateway parses it for real.
 * The two must agree, so the same inputs are fed to both and the results compared
 * (acceptance AC-6: BOM, CRLF, blank lines, comments, quotes, trailing commas, bad lines,
 * duplicates).
 */

const KEY_A = 'sk-test-aaaaaaaaaaaaaaaa';
const KEY_B = 'sk-test-bbbbbbbbbbbbbbbb';
const KEY_C = 'sk-test-cccccccccccccccc';

const CASES: ReadonlyArray<readonly [string, string]> = [
  ['plain LF list', `${KEY_A}\n${KEY_B}\n${KEY_C}`],
  ['CRLF line endings', `${KEY_A}\r\n${KEY_B}\r\n`],
  ['old-Mac CR line endings', `${KEY_A}\r${KEY_B}\r${KEY_C}`],
  ['leading BOM', `﻿${KEY_A}\n${KEY_B}`],
  ['blank lines and padding', `\n\n  ${KEY_A}  \n\t\n${KEY_B}\n\n`],
  ['comments', `# my keys\n${KEY_A}\n   # indented comment\n${KEY_B}`],
  ['double quotes', `"${KEY_A}"\n"${KEY_B}"`],
  ['single quotes', `'${KEY_A}'`],
  ['trailing comma and semicolon', `${KEY_A},\n${KEY_B};`],
  ['quoted and followed by a comma', `"${KEY_A}",\n'${KEY_B}';`],
  ['a lone quote is not a wrapper', `"${KEY_A}\n${KEY_B}"`],
  ['bearer prefix', `Bearer ${KEY_A}\n${KEY_B}`],
  ['too short', `short\n${KEY_A}`],
  ['exactly the minimum length', 'a'.repeat(CREDENTIAL_KEY_MIN_LENGTH)],
  ['exactly the maximum length', 'k'.repeat(CREDENTIAL_KEY_MAX_LENGTH)],
  ['one over the maximum length', 'k'.repeat(CREDENTIAL_KEY_MAX_LENGTH + 1)],
  ['control character inside', `sk-test-\u0007aaaaaaaaaaaa\n${KEY_A}`],
  ['tab inside is whitespace', `sk-test-\taaaaaaaaaaaa\n${KEY_A}`],
  ['duplicates keep the first', `${KEY_A}\n${KEY_B}\n${KEY_A}\n${KEY_A}`],
  ['duplicate after unwrapping', `${KEY_A}\n"${KEY_A}",`],
  ['empty input', ''],
  ['only comments and blanks', '# one\n\n# two\n'],
  ['mixed everything', `﻿# header\r\n"${KEY_A}",\r\nBearer x\r\n\r\n${KEY_B}\r\nab\r\n${KEY_B}\r\n`],
];

describe('parseKeyLines agrees with the gateway', () => {
  it.each(CASES)('%s', (_name, text) => {
    expect(parseKeyLines(text)).toEqual(parseKeyLinesOnServer(text));
  });

  it('mirrors the limits of the gateway', () => {
    expect(CREDENTIAL_KEY_MIN_LENGTH).toBe(serverLimits.CREDENTIAL_KEY_MIN);
    expect(CREDENTIAL_KEY_MAX_LENGTH).toBe(serverLimits.CREDENTIAL_KEY_MAX);
    expect(IMPORT_KEYS_MAX).toBe(serverLimits.IMPORT_KEYS_MAX);
    expect(PROVIDER_CREDENTIALS_MAX).toBe(serverLimits.PROVIDER_CREDENTIALS_MAX);
    expect(IMPORT_FILE_MAX_BYTES).toBe(serverLimits.IMPORT_BODY_LIMIT_BYTES);
  });
});

describe('parseKeyLines results', () => {
  it('counts lines, blanks and comments and returns the accepted keys in order', () => {
    const parsed = parseKeyLines(`﻿# header\r\n${KEY_A}\r\n\r\n${KEY_B}\r\n`);
    expect(parsed.keys).toEqual([KEY_A, KEY_B]);
    expect(parsed.commentLines).toBe(1);
    expect(parsed.blankLines).toBe(2);
    expect(parsed.totalLines).toBe(5);
    expect(parsed.invalid).toEqual([]);
  });

  it('strips one pair of wrapping quotes and a trailing separator', () => {
    expect(parseKeyLines(`"${KEY_A}",\n'${KEY_B}';`).keys).toEqual([KEY_A, KEY_B]);
  });

  it('reports bad lines by 1-based number with a reason, never by content', () => {
    const secret = 'Bearer sk-do-not-leak-this-value';
    const parsed = parseKeyLines(`${KEY_A}\n${secret}\nab\n${KEY_B}`);
    expect(parsed.keys).toEqual([KEY_A, KEY_B]);
    expect(parsed.invalid).toEqual([
      { line: 2, reason: REASON_WHITESPACE },
      { line: 3, reason: REASON_TOO_SHORT },
    ]);
    expect(JSON.stringify(parsed.invalid)).not.toContain('do-not-leak');
  });

  it('counts a repeated key once and says how many repeats it dropped', () => {
    const parsed = parseKeyLines(`${KEY_A}\n${KEY_A}\n${KEY_B}\n${KEY_A}`);
    expect(parsed.keys).toEqual([KEY_A, KEY_B]);
    expect(parsed.duplicateInFile).toBe(2);
  });
});

describe('describeKeyProblem', () => {
  it('checks length first, then control characters, then whitespace', () => {
    expect(describeKeyProblem('abc')).toBe(REASON_TOO_SHORT);
    expect(describeKeyProblem('x'.repeat(CREDENTIAL_KEY_MAX_LENGTH + 1))).toBe(REASON_TOO_LONG);
    expect(describeKeyProblem('sk-\u0001-aaaaaaaa')).toBe(REASON_CONTROL);
    expect(describeKeyProblem('sk-aaaa bbbb')).toBe(REASON_WHITESPACE);
    expect(describeKeyProblem(KEY_A)).toBeNull();
  });
});

describe('import limits and files', () => {
  it('flags more than 1000 keys and a pool that would pass 2000', () => {
    expect(checkImportLimits(1000, 0)).toBeNull();
    expect(checkImportLimits(1001, 0)).toBe('too_many_keys');
    expect(checkImportLimits(500, 1500)).toBeNull();
    expect(checkImportLimits(501, 1500)).toBe('pool_too_large');
    expect(describeImportLimit('too_many_keys')).toMatch(/1000/);
    expect(describeImportLimit('pool_too_large')).toMatch(/2000/);
  });

  it('refuses an empty or oversize file and accepts the 2 MiB boundary', () => {
    expect(checkImportFile({ name: 'keys.txt', size: IMPORT_FILE_MAX_BYTES })).toBeNull();
    expect(checkImportFile({ name: 'keys.txt', size: IMPORT_FILE_MAX_BYTES + 1 })).toMatch(/2 MiB/);
    expect(checkImportFile({ name: 'keys.txt', size: 0 })).toMatch(/empty/);
  });

  it('parses a 1000-line list well inside the time budget', () => {
    const text = Array.from({ length: 1000 }, (_unused, index) => `sk-bulk-${String(index).padStart(12, '0')}`).join('\n');
    const started = performance.now();
    const parsed = parseKeyLines(text);
    expect(parsed.keys).toHaveLength(1000);
    expect(performance.now() - started).toBeLessThan(200);
  });
});

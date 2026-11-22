import { describe, expect, it } from 'vitest';

import { CSV_BOM, buildCsv, csvCell } from '@/lib/csv';
import { csvCell as reExported } from '@/lib/provider-credentials/export';

describe('csvCell', () => {
  it.each([
    ['plain', 'plain'],
    ['a,b', '"a,b"'],
    ['say "hi"', '"say ""hi"""'],
    ['line\nbreak', '"line\nbreak"'],
    ['=1+1', "'=1+1"],
    ['+1', "'+1"],
    ['-1', "'-1"],
    ['@SUM(A1)', "'@SUM(A1)"],
    ['\tTAB', "'\tTAB"],
  ])('%j -> %j', (input, expected) => {
    expect(csvCell(input)).toBe(expected);
  });

  it('writes numbers, booleans and empties without a formula guard', () => {
    expect(csvCell(-5)).toBe('-5');
    expect(csvCell(true)).toBe('true');
    expect(csvCell(null)).toBe('');
    expect(csvCell(undefined)).toBe('');
  });

  it('is the very function the credentials export re-exports', () => {
    expect(reExported).toBe(csvCell);
  });
});

describe('buildCsv', () => {
  it('joins with CRLF, prefixes the BOM and ends with a newline', () => {
    expect(
      buildCsv(
        ['a', 'b'],
        [
          [1, '=x'],
          ['y', null],
        ],
      ),
    ).toBe(`${CSV_BOM}a,b\r\n1,'=x\r\ny,\r\n`);
  });
});

import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { looksLikeText, parseKeyLines } from '@/components/console/credential-import';
import {
  describeDuplicate,
  describePatrolCoverage,
  formatSweepDuration,
} from '@/components/console/credential-copy';
import type { ImportFormat } from '@/components/console/types';

interface Case {
  name: string;
  format: ImportFormat;
  text: string;
  expect: {
    keys: string[];
    labels: Array<string | null>;
    lines: number[];
    invalid: Array<{ line: number; reason: string }>;
    duplicateInFile: number;
    blankLines: number;
    commentLines: number;
  };
}

const CASES_FILE = fileURLToPath(new URL('../shared/import-cases.json', import.meta.url));
const { cases } = JSON.parse(readFileSync(CASES_FILE, 'utf8')) as { cases: Case[] };

describe('console key-list parser against the shared cases (AC2-14)', () => {
  it('has cases to run', () => {
    expect(cases.length).toBeGreaterThanOrEqual(8);
  });

  it.each(cases.map((entry) => [entry.name, entry] as const))('%s', (_name, entry) => {
    const parsed = parseKeyLines(entry.text, { format: entry.format });
    expect(parsed.keys).toEqual(entry.expect.keys);
    expect(parsed.entries.map((item) => item.label ?? null)).toEqual(entry.expect.labels);
    expect(parsed.entries.map((item) => item.line)).toEqual(entry.expect.lines);
    expect(parsed.invalid).toEqual(entry.expect.invalid);
    expect(parsed.duplicateInFile).toBe(entry.expect.duplicateInFile);
    expect(parsed.blankLines).toBe(entry.expect.blankLines);
    expect(parsed.commentLines).toBe(entry.expect.commentLines);
  });
});

describe('format switch', () => {
  it('keeps the default format identical to before: a comma is part of the line', () => {
    const parsed = parseKeyLines('sk-aaaaaaaa1,Primary');
    expect(parsed.keys).toEqual(['sk-aaaaaaaa1,Primary']);
    expect(parsed.entries[0]?.label).toBeUndefined();
  });

  it('never echoes a key in an invalid-line report', () => {
    const parsed = parseKeyLines('sk-secret-with space,Label', { format: 'key-label' });
    expect(JSON.stringify(parsed.invalid)).not.toContain('sk-secret');
  });
});

describe('import copy', () => {
  it('points a duplicate at the label of the key it collides with', () => {
    expect(describeDuplicate(14, 'Key 003')).toBe('Line 14 is already in the pool as ‘Key 003’');
    expect(describeDuplicate(2, '')).toBe('Line 2 is already in the pool as another key');
  });

  it('recognises text that was not UTF-8', () => {
    expect(looksLikeText('sk-aaaaaaaa1\nsk-bbbbbbbb2')).toBe(true);
    expect(looksLikeText('s\u0000k\u0000-\u0000')).toBe(false);
    expect(looksLikeText('caf�')).toBe(false);
  });
});

describe('patrol coverage wording (R2-15)', () => {
  it('turns pool size and interval into a full-sweep estimate', () => {
    expect(formatSweepDuration(30)).toBe('30 min');
    expect(formatSweepDuration(150)).toBe('3 h');
    expect(formatSweepDuration(60 * 120)).toBe('5 days');
    expect(describePatrolCoverage(1000, 30)).toBe(
      'Checks up to 10 keys every 30 min — full sweep ≈ 50 h',
    );
    expect(describePatrolCoverage(7, 30)).toBe(
      'Checks up to 10 keys every 30 min — full sweep ≈ 30 min',
    );
    expect(describePatrolCoverage(0, 60)).toBe(
      'Checks up to 10 keys every 60 min — full sweep ≈ 1 h',
    );
  });
});

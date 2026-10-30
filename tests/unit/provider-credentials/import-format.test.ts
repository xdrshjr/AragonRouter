import { readFileSync } from 'node:fs';
import path from 'node:path';
import { beforeEach, describe, expect, it } from 'vitest';
import {
  importCredentials,
  listCredentialEvents,
  listCredentials,
  parseKeyLines,
  type ImportFormat,
} from '@/lib/provider-credentials';
import { prepareTestEnv } from '../test-helpers';
import { makePool } from './fixtures';

interface SharedCase {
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

const CASES = (
  JSON.parse(
    readFileSync(path.join(process.cwd(), 'tests/shared/import-cases.json'), 'utf8'),
  ) as { cases: SharedCase[] }
).cases;

beforeEach(() => {
  prepareTestEnv();
});

describe('parseKeyLines against the shared cases', () => {
  it.each(CASES.map((entry) => [entry.name, entry] as const))('%s', (_name, entry) => {
    const parsed = parseKeyLines(entry.text, { format: entry.format });
    expect(parsed.keys).toEqual(entry.expect.keys);
    expect(parsed.entries.map((item) => item.label ?? null)).toEqual(entry.expect.labels);
    expect(parsed.entries.map((item) => item.line)).toEqual(entry.expect.lines);
    expect(parsed.invalid).toEqual(entry.expect.invalid);
    expect(parsed.duplicateInFile).toBe(entry.expect.duplicateInFile);
    expect(parsed.blankLines).toBe(entry.expect.blankLines);
    expect(parsed.commentLines).toBe(entry.expect.commentLines);
  });

  it('defaults to the keys format', () => {
    expect(parseKeyLines('sk-aaaaaaaa1,Primary').keys).toEqual(['sk-aaaaaaaa1,Primary']);
  });
});

describe('importCredentials with key-label', () => {
  it('uses given labels, numbers the rest, and allows repeated or taken labels', () => {
    const { provider } = makePool({ keyCount: 2 });
    const text = [
      'sk-imp-aaaaaaaa1,Team A',
      'sk-imp-bbbbbbbb2',
      'sk-imp-cccccccc3,Team A',
      'sk-imp-dddddddd4,Key 1',
      'sk-imp-eeeeeeee5,',
    ].join('\n');
    const report = importCredentials(provider.id, { text, format: 'key-label' });
    expect(report).toMatchObject({ imported: 5, duplicatesTotal: 0 });
    const labels = listCredentials(provider.id, { limit: 50 }).data.map((c) => c.label);
    expect(labels).toEqual(['Key 1', 'Key 2', 'Team A', 'Key 3', 'Team A', 'Key 1', 'Key 4']);
  });

  it('keeps the keys format untouched: a comma is part of the key', () => {
    const { provider } = makePool({ keyCount: 0, keys: [] });
    const report = importCredentials(provider.id, { text: 'sk-imp-aaaaaaaa1,TeamA' });
    expect(report.imported).toBe(1);
    expect(listCredentials(provider.id).data[0]?.label).toBe('Key 1');
  });

  it('points a duplicate at the label of the key it collides with, never at the key', () => {
    const { provider, keys } = makePool({ keyCount: 3 });
    const text = [`${keys[1]},ignored`, 'sk-imp-fresh-0001-abcdefghij,Fresh', `${keys[0]}`].join('\n');
    const report = importCredentials(provider.id, { text, format: 'key-label', dryRun: true });
    expect(report).toMatchObject({ dryRun: true, imported: 1, duplicatesTotal: 2, alreadyInPool: 2 });
    expect(report.duplicates).toEqual([
      { line: 1, existingLabel: 'Key 2' },
      { line: 3, existingLabel: 'Key 1' },
    ]);
    const serialised = JSON.stringify(report);
    for (const key of keys) expect(serialised).not.toContain(key.slice(3, 20));
  });

  it('rejects a too-long label per line and an unknown format', () => {
    const { provider } = makePool({ keyCount: 0, keys: [] });
    const report = importCredentials(provider.id, {
      text: `sk-imp-aaaaaaaa1,${'x'.repeat(65)}\nsk-imp-bbbbbbbb2,ok`,
      format: 'key-label',
    });
    expect(report.invalid).toEqual([{ line: 1, reason: 'label_too_long' }]);
    expect(report.imported).toBe(1);
    expect(() => importCredentials(provider.id, { text: 'x', format: 'csv' })).toThrow(
      /format must be one of/,
    );
  });

  it('writes one summary event for an import', () => {
    const { provider } = makePool({ keyCount: 0, keys: [] });
    importCredentials(provider.id, { text: 'sk-imp-aaaaaaaa1\nsk-imp-bbbbbbbb2' }, Date.now(), {
      actor: 'admin:u7',
    });
    const events = listCredentialEvents({ providerId: provider.id }).data;
    expect(events[0]).toMatchObject({ kind: 'imported', actor: 'admin:u7' });
    expect(events[0]?.detail).toBe('2 added, 0 duplicates');
  });
});

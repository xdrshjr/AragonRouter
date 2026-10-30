import { beforeEach, describe, expect, it } from 'vitest';
import {
  createCredential,
  csvCell,
  exportCredentialsCsv,
  exportFileName,
  updateCredential,
} from '@/lib/provider-credentials';
import { prepareTestEnv } from '../test-helpers';
import { makePool } from './fixtures';

beforeEach(() => {
  prepareTestEnv();
});

describe('csvCell', () => {
  it('prefixes anything a spreadsheet would run as a formula', () => {
    for (const lead of ['=', '+', '-', '@', '\t', '\r']) {
      expect(csvCell(`${lead}HYPERLINK("x")`).replace(/^"/, '')).toMatch(/^'/);
    }
    expect(csvCell('=1+1')).toBe("'=1+1");
  });

  it('quotes commas, quotes and newlines per RFC 4180 and leaves numbers alone', () => {
    expect(csvCell('a,b')).toBe('"a,b"');
    expect(csvCell('say "hi"')).toBe('"say ""hi"""');
    expect(csvCell('two\nlines')).toBe('"two\nlines"');
    expect(csvCell(-5)).toBe('-5');
    expect(csvCell(true)).toBe('true');
    expect(csvCell(null)).toBe('');
  });
});

describe('exportCredentialsCsv', () => {
  it('writes a BOM, a header and metadata rows without any key material', () => {
    const { provider, keys } = makePool({ keyCount: 2 });
    createCredential(provider.id, {
      apiKey: 'sk-evil-label-secret-0001-abcdefghij',
      label: '=cmd|calc',
      note: 'rotates monthly, "owner: ops"',
    });
    const csv = exportCredentialsCsv(provider.id);
    expect(csv.charCodeAt(0)).toBe(0xfeff);
    const lines = csv.slice(1).trimEnd().split('\r\n');
    expect(lines[0]).toBe(
      'label,maskedKey,enabled,health,availability,lastStatus,lastCheckedAt,lastUsedAt,' +
        'successCount,failureCount,note,expiresAt,createdAt',
    );
    expect(lines).toHaveLength(4);
    expect(csv).toContain("'=cmd|calc");
    expect(csv).toContain('"rotates monthly, ""owner: ops"""');
    for (const key of [...keys, 'sk-evil-label-secret-0001-abcdefghij']) {
      expect(csv).not.toContain(key);
      expect(csv).not.toContain(key.slice(4, 24));
    }
  });

  it('honours the status and search filters', () => {
    const { provider, ids } = makePool({ keyCount: 3 });
    updateCredential(provider.id, ids[0] as string, { enabled: false });
    const disabled = exportCredentialsCsv(provider.id, { status: 'disabled' });
    expect(disabled.trimEnd().split('\r\n')).toHaveLength(2);
    const searched = exportCredentialsCsv(provider.id, { search: 'Key 2' });
    expect(searched).toContain('Key 2');
    expect(searched).not.toContain('Key 3');
  });

  it('builds the file name from the provider id and the date only', () => {
    expect(exportFileName('abc-123', Date.UTC(2026, 9, 29))).toBe('credentials-abc-123-20261029.csv');
  });
});

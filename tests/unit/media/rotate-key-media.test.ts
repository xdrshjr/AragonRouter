import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { closeDb, getDb, queryOne } from '@/lib/db';
import { fingerprintKey } from '@/lib/provider-credentials';
import { createCapabilityCredential } from '@/lib/media/credentials/crud';
import { openCapabilityCredential } from '@/lib/media/credentials/repository';
import { createProvider } from '@/lib/media/providers/crud';
import { ensureCapabilityCatalog } from '@/lib/media/catalog';
// @ts-expect-error - plain ESM script, deliberately outside the TypeScript program
import * as script from '../../../scripts/rotate-encryption-key.mjs';
import { TEST_ENCRYPTION_KEY } from '../test-helpers';

const OLD_KEY = TEST_ENCRYPTION_KEY.toLowerCase();
const NEW_KEY = 'b'.repeat(32) + 'c'.repeat(32);
const MEDIA_SECRET = 'sk-media-rotation-secret-0123456789';

let dir = '';
let dbPath = '';
let newKeyFile = '';

async function rotate(): Promise<number> {
  const lines: string[] = [];
  return script.main(
    ['--db', dbPath, '--new-key-file', newKeyFile, '--apply', '--confirm-gateway-stopped'],
    {
      env: { ENCRYPTION_KEY: OLD_KEY },
      out: (line: string) => lines.push(line),
      err: (line: string) => lines.push(line),
      portProbe: async () => false,
    },
  );
}

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'aragon-media-rotate-'));
  dbPath = join(dir, 'rotate.db');
  newKeyFile = join(dir, 'new.key');
  writeFileSync(newKeyFile, `${NEW_KEY}\n`);
  closeDb();
  process.env.ENCRYPTION_KEY = OLD_KEY;
  process.env.DATABASE_PATH = dbPath;
});

afterEach(() => {
  closeDb();
  process.env.ENCRYPTION_KEY = TEST_ENCRYPTION_KEY;
  process.env.DATABASE_PATH = ':memory:';
  rmSync(dir, { recursive: true, force: true });
});

describe('encryption key rotation covers the media credential pool', () => {
  it('registers capability_credentials.key_enc as a sealed column', () => {
    const declared = script.SEALED_COLUMNS.map(
      (entry: { table: string; column: string }) => `${entry.table}.${entry.column}`,
    );
    expect(declared).toContain('capability_credentials.key_enc');
  });

  it('keeps a media credential decryptable and de-duplicable after a rotation', async () => {
    getDb(dbPath);
    ensureCapabilityCatalog();
    const provider = createProvider({
      capabilityId: 'image_search',
      preset: 'unsplash',
      name: 'Unsplash rotation',
    });
    createCapabilityCredential(provider.id, { key: MEDIA_SECRET, label: 'primary' });
    const credentialId = queryOne<{ id: string }>('SELECT id FROM capability_credentials')?.id ?? '';
    closeDb();

    expect(await rotate()).toBe(0);

    process.env.ENCRYPTION_KEY = NEW_KEY;
    getDb(dbPath);
    expect(openCapabilityCredential(credentialId)).toBe(MEDIA_SECRET);
    const stored = queryOne<{ key_fingerprint: string }>(
      'SELECT key_fingerprint FROM capability_credentials WHERE id = ?',
      [credentialId],
    );
    expect(stored?.key_fingerprint).toBe(fingerprintKey(MEDIA_SECRET, NEW_KEY));
    // The same key is still recognised as a duplicate under the new key.
    const again = createCapabilityCredential(provider.id, { key: MEDIA_SECRET });
    expect(again.duplicates).toBe(1);
  });
});

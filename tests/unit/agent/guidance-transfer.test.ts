import { beforeEach, describe, expect, it } from 'vitest';
import { queryAll } from '@/lib/db';
import { AgentError } from '@/lib/agent/errors';
import { readCappedText } from '@/lib/agent/http';
import { createGuidance, getGuidance, listGuidance } from '@/lib/agent/guidance/repository';
import {
  GUIDANCE_PACK_FORMAT,
  GUIDANCE_PACK_VERSION,
  exportGuidancePack,
  importGuidancePack,
} from '@/lib/agent/guidance/transfer';
import { AGENT_LIMITS } from '@/lib/agent/limits';
import { setupStore } from './helpers/store';

const ADMIN = 'admin-1';

function pack(items: unknown[]): unknown {
  return { format: GUIDANCE_PACK_FORMAT, version: GUIDANCE_PACK_VERSION, items };
}

function failure(run: () => unknown): AgentError {
  try {
    run();
  } catch (error) {
    if (error instanceof AgentError) return error;
    throw error;
  }
  throw new Error('expected an AgentError');
}

beforeEach(() => {
  setupStore();
});

describe('guidance export', () => {
  it('has the portable shape and leaves out ids, statistics, authors and the enabled flag', () => {
    createGuidance({ title: 'One', body: 'First', tags: ['a'], models: ['m'], tiers: ['basic'], always: true }, ADMIN);
    createGuidance({ title: 'Two', body: 'Second', enabled: false }, ADMIN);
    const exported = exportGuidancePack(42);
    expect(exported).toMatchObject({ format: 'aragon-guidance', version: 1, exportedAt: 42, count: 2 });
    expect(Object.keys(exported.items[0] ?? {}).sort()).toEqual(['always', 'body', 'models', 'tags', 'tiers', 'title']);
    expect(exported.items.map((item) => item.title)).toEqual(['One', 'Two']);
  });
});

describe('guidance import (AC-92)', () => {
  it('creates every entry as a disabled draft, whatever the file says', () => {
    const result = importGuidancePack(ADMIN, pack([
      { title: 'Alpha', body: 'a body', enabled: true, always: true },
      { title: 'Beta', body: 'b body', enabled: true },
    ]));
    expect(result).toEqual({ created: 2, duplicate: 0, rejected: [] });
    expect(listGuidance().every((entry) => entry.enabled === false)).toBe(true);
    expect(listGuidance()[0]?.createdBy).toBe(ADMIN);
  });

  it('reports duplicates, secrets, invalid entries and the cap by index and reason', () => {
    createGuidance({ title: 'Alpha', body: 'a body' }, ADMIN);
    const secret = 'sk-abcdefghijklmnopqrstuvwxyz0123';
    const result = importGuidancePack(ADMIN, pack([
      { title: 'Alpha', body: 'a body' },
      { title: 'Leaky', body: `token ${secret}` },
      { title: '', body: 'x' },
      'not an object',
      { title: 'Fine', body: 'fine body' },
    ]));
    expect(result.created).toBe(1);
    expect(result.duplicate).toBe(1);
    expect(result.rejected).toEqual([
      { index: 1, reason: 'secret' },
      { index: 2, reason: 'invalid' },
      { index: 3, reason: 'invalid' },
    ]);
    expect(JSON.stringify(result)).not.toContain(secret);
  });

  it('rejects entries past the 100 entry cap as "cap" and keeps the rest', () => {
    for (let index = 0; index < AGENT_LIMITS.guidanceCap - 1; index += 1) {
      createGuidance({ title: `E${index}`, body: `b${index}` }, ADMIN);
    }
    const result = importGuidancePack(ADMIN, pack([
      { title: 'Fits', body: 'x' },
      { title: 'Too many', body: 'y' },
    ]));
    expect(result.created).toBe(1);
    expect(result.rejected).toEqual([{ index: 1, reason: 'cap' }]);
  });

  it('refuses a foreign wrapper and more than 50 entries before importing anything', () => {
    expect(failure(() => importGuidancePack(ADMIN, { format: 'aragon-genes', version: 1, items: [] })).code).toBe(
      'AGENT_VALIDATION',
    );
    const many = Array.from({ length: AGENT_LIMITS.guidanceImportMaxItems + 1 }, (_, i) => ({ title: `T${i}`, body: 'b' }));
    expect(failure(() => importGuidancePack(ADMIN, pack(many))).details).toEqual({ path: 'items' });
    expect(listGuidance()).toHaveLength(0);
  });

  it('writes one audit row with counts and never the text (AC-93)', () => {
    importGuidancePack(ADMIN, pack([{ title: 'Alpha', body: 'confidential wording' }]));
    const rows = queryAll<{ action: string; detail: string }>('SELECT action, detail FROM agent_audit');
    expect(rows).toEqual([{ action: 'guidance_import', detail: 'created=1 duplicate=0 rejected=0' }]);
  });

  it('keeps the imported draft out of delivery until someone enables it', () => {
    importGuidancePack(ADMIN, pack([{ title: 'Alpha', body: 'a body', always: true }]));
    const [draft] = listGuidance();
    expect(draft && getGuidance(draft.id)?.enabled).toBe(false);
  });
});

describe('capped body reader (R3-6)', () => {
  it('stops reading as soon as the cap is crossed', async () => {
    let pulled = 0;
    const stream = new ReadableStream<Uint8Array>({
      pull(controller) {
        pulled += 1;
        controller.enqueue(new Uint8Array(64 * 1024));
      },
    });
    const request = new Request('http://localhost/x', { method: 'POST', body: stream, duplex: 'half' } as RequestInit);
    const tooLarge = () => new AgentError('AGENT_PAYLOAD_TOO_LARGE', 'too large');
    await expect(readCappedText(request, 200 * 1024, tooLarge)).rejects.toMatchObject({ code: 'AGENT_PAYLOAD_TOO_LARGE' });
    expect(pulled).toBeLessThan(10);
  });
});

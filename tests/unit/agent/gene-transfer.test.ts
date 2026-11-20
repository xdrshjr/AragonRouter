import { beforeEach, describe, expect, it } from 'vitest';
import { GET as exportRoute } from '@/app/api/me/agent/genes/export/route';
import { POST as importRoute } from '@/app/api/me/agent/genes/import/route';
import { MEMORY_LIMITS, AGENT_LIMITS } from '@/lib/agent/limits';
import { queryAll } from '@/lib/db';
import { createGene, listGenes } from '@/lib/agent/gene/repository';
import {
  GENE_PACK_FORMAT,
  exportGenePack,
  importGenePack,
  type GenePack,
} from '@/lib/agent/gene/transfer';
import { setDisabledByAdmin } from '@/lib/agent/prefs';
import { createMemberUser, jsonRequest, memberHeaders, prepareTestEnv, readJson } from '../test-helpers';
import { setupStore } from './helpers/store';

const URL_BASE = 'http://localhost/api/me/agent/genes';
const CTX = { limits: { perUserCap: 300 }, actor: 'user' as const };
const IMPORT_CTX = { genePerUserCap: 300 };

function entry(name: string, extra: Record<string, unknown> = {}): Record<string, unknown> {
  return { type: 'knowledge', name, purpose: 'p', trigger: `when ${name}`, body: `body of ${name}`, tags: ['t'], ...extra };
}

function pack(genes: unknown[]): unknown {
  return { format: GENE_PACK_FORMAT, version: 1, exportedAt: 1, count: genes.length, genes };
}

let a: string;
let b: string;

beforeEach(() => {
  ({ a, b } = setupStore());
});

describe('gene pack export (AC-78)', () => {
  it('exports only published genes and none of the private fields', () => {
    createGene(a, { type: 'knowledge', name: 'Use pnpm', trigger: 'installing', body: 'always pnpm', tags: ['js'] }, CTX);
    createGene(a, { type: 'knowledge', name: 'Candidate one', body: 'x' }, { ...CTX, status: 'candidate' });
    createGene(b, { type: 'knowledge', name: 'Not mine', body: 'x' }, CTX);
    const exported = exportGenePack(a, 42);
    expect(exported).toMatchObject({ format: 'aragon-genes', version: 1, exportedAt: 42, count: 1 });
    const text = JSON.stringify(exported);
    for (const forbidden of ['"id"', 'user_id', 'userId', 'scope', 'fingerprint', 'served', 'revision']) {
      expect(text).not.toContain(forbidden);
    }
    expect(exported.genes[0]).toEqual({
      type: 'knowledge',
      name: 'Use pnpm',
      purpose: '',
      trigger: 'installing',
      body: 'always pnpm',
      tags: ['js'],
    });
  });

  it('answers a no-store attachment named by date', async () => {
    const response = await exportRoute(
      jsonRequest(`${URL_BASE}/export`, { method: 'GET', headers: memberHeaders({ id: a }) }),
    );
    expect(response.status).toBe(200);
    expect(response.headers.get('cache-control')).toBe('no-store');
    expect(response.headers.get('content-disposition')).toMatch(/filename="aragon-genes-\d{8}\.json"/);
  });
});

describe('gene pack import (I2-INV-6)', () => {
  it('round-trips between two users as candidates with identical fingerprints', () => {
    createGene(a, { type: 'knowledge', name: 'Use pnpm', trigger: 'installing', body: 'always pnpm' }, CTX);
    const exported = exportGenePack(a);
    const result = importGenePack(b, exported, IMPORT_CTX);
    expect(result).toEqual({ created: 1, duplicate: 0, rejected: [] });
    const rows = queryAll<{ status: string; trust: string; signal: string; scope_kind: string; fingerprint: string; why: string }>(
      'SELECT status, trust, signal, scope_kind, fingerprint, why FROM agent_genes WHERE user_id = ?',
      [b],
    );
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ status: 'candidate', trust: 'agent', signal: 'import', scope_kind: 'user' });
    const original = queryAll<{ fingerprint: string }>('SELECT fingerprint FROM agent_genes WHERE user_id = ?', [a]);
    expect(rows[0]?.fingerprint).toBe(original[0]?.fingerprint);
    expect(listGenes(b, { status: 'published' }).rows).toHaveLength(0);
  });

  it('never publishes, even a skill, and ignores fields outside the allow-list', () => {
    const sneaky = entry('Sneaky one', { status: 'published', scope: { kind: 'key', keyId: 'k' }, pinned: true, trust: 'human', id: 'x' });
    expect(importGenePack(a, pack([sneaky]), IMPORT_CTX).created).toBe(1);
    const row = queryAll<{ status: string; scope_kind: string; scope_key: string | null; pinned: number; trust: string }>(
      'SELECT status, scope_kind, scope_key, pinned, trust FROM agent_genes WHERE user_id = ?',
      [a],
    )[0];
    expect(row).toEqual({ status: 'candidate', scope_kind: 'user', scope_key: null, pinned: 0, trust: 'agent' });
  });

  it('reports duplicates, invalid entries and secrets by index without echoing them', () => {
    createGene(a, { type: 'knowledge', name: 'Already here', trigger: 'when Already here', body: 'x' }, CTX);
    const secret = 'sk-abcdefghijklmnopqrstuvwxyz';
    const result = importGenePack(
      a,
      pack([
        entry('Already here'),
        entry('Leaky', { body: `use ${secret} here` }),
        'not an object',
        entry('x'),
        { type: 'weird', name: 'Weird gene', body: 'x' },
        entry('Fresh one'),
      ]),
      IMPORT_CTX,
    );
    expect(result.created).toBe(1);
    expect(result.duplicate).toBe(1);
    expect(result.rejected).toEqual([
      { index: 1, reason: 'secret' },
      { index: 2, reason: 'invalid' },
      { index: 3, reason: 'invalid' },
      { index: 4, reason: 'invalid' },
    ]);
    expect(JSON.stringify(result)).not.toContain(secret);
  });

  it('stops at the inbox limit with inbox_full', () => {
    for (let i = 0; i < AGENT_LIMITS.candidateGeneCap - 1; i += 1) {
      createGene(a, { type: 'knowledge', name: `Waiting ${i}`, body: 'x' }, { ...CTX, status: 'candidate' });
    }
    const result = importGenePack(a, pack([entry('Last free'), entry('No room')]), IMPORT_CTX);
    expect(result.created).toBe(1);
    expect(result.rejected).toEqual([{ index: 1, reason: 'inbox_full' }]);
  });

  it('refuses a wrong wrapper and too many genes', () => {
    expect(() => importGenePack(a, { format: 'other', version: 1, genes: [] }, IMPORT_CTX)).toThrow();
    expect(() => importGenePack(a, { format: GENE_PACK_FORMAT, version: 2, genes: [] }, IMPORT_CTX)).toThrow();
    const many = Array.from({ length: AGENT_LIMITS.geneImportMaxGenes + 1 }, (_, i) => entry(`Gene ${i}`));
    expect(() => importGenePack(a, pack(many), IMPORT_CTX)).toThrow(/at most 50/);
  });

  it('keeps the memory import ceilings untouched', () => {
    expect(AGENT_LIMITS.importMaxBytes).toBe(1024 * 1024);
    expect(AGENT_LIMITS.importMaxItems).toBe(200);
    expect(AGENT_LIMITS.geneImportMaxBytes).toBe(512 * 1024);
    expect(MEMORY_LIMITS.bodyMax).toBeGreaterThan(0);
  });
});

describe('gene pack routes', () => {
  async function post(body: unknown, headers: Record<string, string>): Promise<Response> {
    return importRoute(jsonRequest(`${URL_BASE}/import`, { headers, body }));
  }

  it('imports through the member guard and rejects guests and paused users', async () => {
    const user = createMemberUser('gene-importer');
    const ok = await post(pack([entry('Via route')]), memberHeaders(user));
    expect(ok.status).toBe(200);
    const body = await readJson<{ data?: { created: number }; created?: number }>(ok);
    expect(body.data?.created ?? body.created).toBe(1);
    expect((await post(pack([]), {})).status).toBe(401);
    setDisabledByAdmin(user.id, true, 'pause');
    const paused = await post(pack([entry('Another one')]), memberHeaders(user));
    expect(paused.status).toBe(403);
  });

  it('answers 413 above 512 KiB and 400 above 50 genes or on bad JSON', async () => {
    const user = createMemberUser('gene-limits');
    const headers = memberHeaders(user);
    const big = pack([entry('Huge one', { body: 'x'.repeat(AGENT_LIMITS.geneImportMaxBytes) })]);
    const large = await post(big, headers);
    expect(large.status).toBe(413);
    expect((await readJson<{ error: { code: string } }>(large)).error.code).toBe('AGENT_PAYLOAD_TOO_LARGE');
    const many = Array.from({ length: 51 }, (_, i) => entry(`Gene ${i}`));
    const tooMany = await post(pack(many), headers);
    expect(tooMany.status).toBe(400);
    expect((await readJson<{ error: { code: string; details?: { path: string } } }>(tooMany)).error.details?.path).toBe('genes');
    const broken = await post('{not json', headers);
    expect(broken.status).toBe(400);
  });

  it('stops reading a chunked body at the cap instead of buffering it (no Content-Length)', async () => {
    const user = createMemberUser('gene-chunked');
    let pulled = 0;
    const chunk = new TextEncoder().encode('x'.repeat(64 * 1024));
    const stream = new ReadableStream<Uint8Array>({
      pull(controller) {
        pulled += 1;
        if (pulled > 200) controller.close();
        else controller.enqueue(chunk);
      },
    });
    const request = new Request(`${URL_BASE}/import`, {
      method: 'POST',
      headers: { ...memberHeaders(user), 'content-type': 'application/json' },
      body: stream,
      duplex: 'half',
    } as RequestInit);
    const response = await importRoute(request);
    expect(response.status).toBe(413);
    // 512 KiB is eight 64 KiB chunks; reading stopped long before the 200 the stream offered.
    expect(pulled).toBeLessThan(30);
  });

  it('keeps other members out of the imported rows', async () => {
    const one = createMemberUser('gene-one');
    const two = createMemberUser('gene-two');
    await post(pack([entry('Only for one')]), memberHeaders(one));
    expect(listGenes(two.id, { status: 'candidate' }).rows).toHaveLength(0);
    expect(listGenes(one.id, { status: 'candidate' }).rows).toHaveLength(1);
  });
});


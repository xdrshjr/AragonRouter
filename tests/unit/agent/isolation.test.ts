import { beforeEach, describe, expect, it } from 'vitest';
import { execute, queryOne } from '@/lib/db';
import { deleteUser } from '@/lib/users';
import { AgentError } from '@/lib/agent/errors';
import {
  countGenesByStatus,
  createGene,
  deleteGene,
  eraseGenes,
  exportGenes,
  getGene,
  listGeneRevisions,
  listGenes,
  rollbackGene,
  setGeneStatus,
  updateGene,
} from '@/lib/agent/gene/repository';
import { applyGeneFeedback } from '@/lib/agent/gene/feedback';
import { searchGenes } from '@/lib/agent/gene/search';
import { acceptInbox, listInbox } from '@/lib/agent/learn/inbox';
import {
  createMemory,
  deleteMemory,
  exportMemories,
  getMemory,
  listMemories,
  updateMemory,
} from '@/lib/agent/memory/repository';
import { searchMemories } from '@/lib/agent/memory/search';
import { CTX, GENE_INPUT, convOf, setupStore } from './helpers/store';

let a = '';
let b = '';

beforeEach(() => {
  ({ a, b } = setupStore());
});

function code(fn: () => unknown): string | null {
  try {
    fn();
    return null;
  } catch (error) {
    return error instanceof AgentError ? error.code : 'OTHER';
  }
}

describe('user isolation (AC-4)', () => {
  it('keeps same-name, same-fingerprint entries apart in search, lists, export and counts', () => {
    const geneA = createGene(a, GENE_INPUT, CTX);
    const geneB = createGene(b, GENE_INPUT, CTX);
    const memA = createMemory(a, { title: 'Pin', body: 'same body text', load: 'pinned' }, { perUserCap: 500 });
    const memB = createMemory(b, { title: 'Pin', body: 'same body text', load: 'pinned' }, { perUserCap: 500 });
    expect(geneA.id).not.toBe(geneB.id);
    const conv = convOf('writing commit messages');
    expect(searchGenes(a, conv, { keyId: 'k', topK: 5 }).hits.map((h) => h.gene.id)).toEqual([geneA.id]);
    expect(searchGenes(b, conv, { keyId: 'k', topK: 5 }).hits.map((h) => h.gene.id)).toEqual([geneB.id]);
    expect(searchMemories(a, conv, { keyId: 'k', topK: 5 }).pinned.map((m) => m.id)).toEqual([memA.id]);
    expect(listGenes(b).rows.map((g) => g.id)).toEqual([geneB.id]);
    expect(listMemories(b).rows.map((m) => m.id)).toEqual([memB.id]);
    expect(exportGenes(a).map((e) => e.gene.id)).toEqual([geneA.id]);
    expect(exportMemories(b).map((m) => m.id)).toEqual([memB.id]);
    expect(countGenesByStatus(a).published).toBe(1);
  });

  it('answers not found (never forbidden) for another user id on every operation', () => {
    const gene = createGene(a, GENE_INPUT, CTX);
    const note = createMemory(a, { title: 'Mine', body: 'private' }, { perUserCap: 500 });
    expect(getGene(b, gene.id)).toBeNull();
    expect(getMemory(b, note.id)).toBeNull();
    expect(code(() => updateGene(b, gene.id, { body: 'hijack' }, { actor: 'user' }))).toBe('AGENT_NOT_FOUND');
    expect(code(() => deleteGene(b, gene.id))).toBe('AGENT_NOT_FOUND');
    expect(code(() => setGeneStatus(b, gene.id, 'archived', { actor: 'user' }))).toBe('AGENT_NOT_FOUND');
    expect(code(() => applyGeneFeedback(b, gene.id, 'helped'))).toBe('AGENT_NOT_FOUND');
    expect(code(() => listGeneRevisions(b, gene.id))).toBe('AGENT_NOT_FOUND');
    expect(code(() => rollbackGene(b, gene.id, 1, { actor: 'user' }))).toBe('AGENT_NOT_FOUND');
    expect(code(() => updateMemory(b, note.id, { body: 'hijack' }))).toBe('AGENT_NOT_FOUND');
    expect(code(() => deleteMemory(b, note.id))).toBe('AGENT_NOT_FOUND');
    expect(code(() => acceptInbox(b, 'gene', gene.id, undefined, { genePerUserCap: 9, memoryPerUserCap: 9 }))).toBe(
      'AGENT_NOT_FOUND',
    );
    expect(getGene(a, gene.id)?.body).toBe(GENE_INPUT.body);
    expect(listInbox(b).total).toBe(0);
  });

  it('does not let one user erase another user\'s data', () => {
    createGene(a, GENE_INPUT, CTX);
    createGene(b, GENE_INPUT, CTX);
    expect(eraseGenes(a)).toBe(1);
    expect(countGenesByStatus(b).published).toBe(1);
  });

  it('cascades every agent table when the user is deleted and keeps the audit (AC-8)', () => {
    const gene = createGene(a, GENE_INPUT, CTX);
    createMemory(a, { title: 'Mine', body: 'private' }, { perUserCap: 500 });
    execute(
      "INSERT INTO agent_runs (id, user_id, kind, status, created_at) VALUES ('r1', ?, 'inject', 'ok', 1)",
      [a],
    );
    execute("INSERT INTO agent_usage_daily (user_id, day, kind, calls) VALUES (?, '2026-01-01', 'fast', 1)", [a]);
    execute('INSERT INTO agent_user_prefs (user_id, updated_at) VALUES (?, 1)', [a]);
    execute("INSERT INTO agent_audit (id, at, actor_user_id, action, target_user_id) VALUES ('au1', 1, 'x', 'user_erase', ?)", [a]);
    deleteUser(a);
    for (const table of ['agent_genes', 'agent_memories', 'agent_runs', 'agent_usage_daily', 'agent_user_prefs']) {
      expect(queryOne(`SELECT 1 AS x FROM ${table} WHERE user_id = ?`, [a])).toBeUndefined();
    }
    expect(queryOne('SELECT 1 AS x FROM agent_gene_revisions WHERE gene_id = ?', [gene.id])).toBeUndefined();
    expect(queryOne("SELECT 1 AS x FROM agent_audit WHERE id = 'au1'")).toBeDefined();
  });
});

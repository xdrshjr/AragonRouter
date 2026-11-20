import { beforeEach, describe, expect, it } from 'vitest';
import { queryOne } from '@/lib/db';
import { AgentError } from '@/lib/agent/errors';
import {
  countGenesByStatus,
  createGene,
  deleteGene,
  getGene,
  listGeneRevisions,
  listGenes,
  rollbackGene,
  setGeneStatus,
  updateGene,
} from '@/lib/agent/gene/repository';
import { applyGeneFeedback, applyGeneFeedbackDetailed } from '@/lib/agent/gene/feedback';
import { CTX, GENE_INPUT, setupStore } from './helpers/store';

let a = '';

beforeEach(() => {
  a = setupStore().a;
});

function code(fn: () => unknown): string | null {
  try {
    fn();
    return null;
  } catch (error) {
    return error instanceof AgentError ? error.code : 'OTHER';
  }
}

describe('gene lifecycle (AC-30)', () => {
  it('creates a published human gene with revision 1', () => {
    const gene = createGene(a, GENE_INPUT, CTX);
    expect(gene).toMatchObject({ status: 'published', trust: 'human', revision: 1, probationUntil: null });
    expect(gene.id).toMatch(/^gn_[a-z2-7]{8}$/);
    expect(listGeneRevisions(a, gene.id)).toHaveLength(1);
  });

  it('rejects an illegal transition with AGENT_CONFLICT', () => {
    const gene = createGene(a, GENE_INPUT, CTX);
    expect(code(() => setGeneStatus(a, gene.id, 'rejected', { actor: 'user' }))).toBe('AGENT_CONFLICT');
    const archived = setGeneStatus(a, gene.id, 'archived', { actor: 'user' });
    expect(archived.status).toBe('archived');
    expect(setGeneStatus(a, gene.id, 'published', { actor: 'user' }).status).toBe('published');
  });

  it('keeps a rejected gene terminal', () => {
    const gene = createGene(a, GENE_INPUT, { ...CTX, status: 'candidate', actor: 'learner' });
    setGeneStatus(a, gene.id, 'rejected', { actor: 'user' });
    expect(code(() => setGeneStatus(a, gene.id, 'archived', { actor: 'user' }))).toBe('AGENT_CONFLICT');
    expect(code(() => updateGene(a, gene.id, { name: 'Another name' }, { actor: 'user' }))).toBe('AGENT_CONFLICT');
  });

  it('applies optimistic concurrency through expectedRevision', () => {
    const gene = createGene(a, GENE_INPUT, CTX);
    const next = updateGene(a, gene.id, { body: 'Use English only.' }, { actor: 'user', expectedRevision: 1 });
    expect(next.revision).toBe(2);
    expect(code(() => updateGene(a, gene.id, { body: 'again' }, { actor: 'user', expectedRevision: 1 }))).toBe(
      'AGENT_CONFLICT',
    );
  });

  it('keeps ten revisions and rolls back as a new revision', () => {
    const gene = createGene(a, GENE_INPUT, CTX);
    for (let i = 2; i <= 13; i += 1) {
      updateGene(a, gene.id, { body: `Version ${i} of the body` }, { actor: 'user' });
    }
    const revisions = listGeneRevisions(a, gene.id);
    expect(revisions).toHaveLength(10);
    expect(revisions[0]?.revision).toBe(13);
    const restored = rollbackGene(a, gene.id, 5, { actor: 'user' });
    expect(restored.revision).toBe(14);
    expect(restored.body).toBe('Version 5 of the body');
  });

  it('does not bump the revision for a pin-only change', () => {
    const gene = createGene(a, GENE_INPUT, CTX);
    const pinned = updateGene(a, gene.id, { pinned: true }, { actor: 'user' });
    expect(pinned.revision).toBe(1);
    expect(pinned.pinned).toBe(true);
  });

  it('reports a fingerprint clash and the published cap with stable codes', () => {
    createGene(a, GENE_INPUT, CTX);
    expect(code(() => createGene(a, GENE_INPUT, CTX))).toBe('AGENT_CONFLICT');
    const capped = { ...CTX, limits: { perUserCap: 1 } };
    try {
      createGene(a, { ...GENE_INPUT, name: 'Second gene', trigger: 'other' }, capped);
      expect.unreachable();
    } catch (error) {
      expect((error as AgentError).code).toBe('AGENT_LIMIT_REACHED');
      expect((error as AgentError).details).toMatchObject({ limit: 1 });
    }
  });

  it('drops the oldest candidate beyond fifty', () => {
    for (let i = 0; i < 52; i += 1) {
      createGene(
        a,
        { ...GENE_INPUT, name: `Candidate number ${i}`, trigger: `t${i}` },
        { ...CTX, status: 'candidate', actor: 'learner', now: 1000 + i },
      );
    }
    expect(countGenesByStatus(a).candidate).toBe(50);
  });

  it('deletes with cascade to revisions', () => {
    const gene = createGene(a, GENE_INPUT, CTX);
    deleteGene(a, gene.id);
    expect(getGene(a, gene.id)).toBeNull();
    expect(queryOne('SELECT 1 AS x FROM agent_gene_revisions WHERE gene_id = ?', [gene.id])).toBeUndefined();
    expect(code(() => deleteGene(a, gene.id))).toBe('AGENT_NOT_FOUND');
  });

  it('pages with an opaque cursor', () => {
    for (let i = 0; i < 5; i += 1) {
      createGene(a, { ...GENE_INPUT, name: `Paged gene ${i}`, trigger: `p${i}` }, { ...CTX, now: 2000 + i });
    }
    const first = listGenes(a, { limit: 2 });
    expect(first.rows).toHaveLength(2);
    expect(first.nextCursor).not.toBeNull();
    const second = listGenes(a, { limit: 2, cursor: first.nextCursor });
    expect(second.rows.map((g) => g.id)).not.toContain(first.rows[0]?.id);
  });
});

describe('gene validation (AC-31)', () => {
  it('requires Steps: and Done when: for a skill', () => {
    const skill = { ...GENE_INPUT, type: 'skill' as const, body: 'Steps:\n1. do it' };
    try {
      createGene(a, skill, CTX);
      expect.unreachable();
    } catch (error) {
      expect((error as AgentError).code).toBe('AGENT_VALIDATION');
      expect((error as AgentError).details).toMatchObject({ path: 'body' });
    }
    const ok = createGene(a, { ...skill, body: 'Steps:\n1. do it\nDone when: it works' }, CTX);
    expect(ok.type).toBe('skill');
  });

  it('rejects an oversized knowledge body and normalises tags', () => {
    expect(code(() => createGene(a, { ...GENE_INPUT, body: 'x'.repeat(2001) }, CTX))).toBe('AGENT_VALIDATION');
    const gene = createGene(a, { ...GENE_INPUT, tags: ['Git', 'git', ' COMMIT '] }, CTX);
    expect(gene.tags).toEqual(['git', 'commit']);
  });

  it('refuses secrets without echoing them', () => {
    try {
      createGene(a, { ...GENE_INPUT, body: 'use key sk-abcdefghijklmnopqrstuvwx for it' }, CTX);
      expect.unreachable();
    } catch (error) {
      expect((error as AgentError).code).toBe('AGENT_SECRET_DETECTED');
      expect((error as AgentError).message).not.toContain('sk-abc');
    }
  });
});

describe('gene feedback and probation', () => {
  it('counts helped and misleading, and archives a probation gene after two misleading', () => {
    const gene = createGene(a, GENE_INPUT, {
      ...CTX,
      actor: 'learner',
      probationUntil: Date.now() + 86_400_000,
    });
    expect(applyGeneFeedback(a, gene.id, 'helped').helped).toBe(1);
    expect(applyGeneFeedbackDetailed(a, gene.id, 'misleading').autoArchived).toBe(false);
    const second = applyGeneFeedbackDetailed(a, gene.id, 'misleading');
    expect(second.autoArchived).toBe(true);
    expect(second.gene.status).toBe('archived');
  });

  it('never auto-archives a human gene', () => {
    const gene = createGene(a, GENE_INPUT, CTX);
    applyGeneFeedback(a, gene.id, 'misleading');
    applyGeneFeedback(a, gene.id, 'misleading');
    expect(getGene(a, gene.id)?.status).toBe('published');
  });

  it('moves an outdated gene back to the inbox flagged for review', () => {
    const gene = createGene(a, GENE_INPUT, CTX);
    applyGeneFeedback(a, gene.id, 'outdated');
    expect(getGene(a, gene.id)).toMatchObject({ status: 'candidate', needsReview: true });
  });
});

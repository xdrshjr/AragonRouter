import { withTransaction } from '@/lib/db';
import { conflictError, notFoundError } from '@/lib/agent/errors';
import {
  countGenes,
  getGene,
  listGenes,
  setGeneStatus,
  updateGene,
  type GenePatch,
} from '@/lib/agent/gene/repository';
import {
  countMemories,
  getMemory,
  listMemories,
  setMemoryStatus,
  updateMemory,
  type MemoryPatch,
} from '@/lib/agent/memory/repository';
import { clip } from '@/lib/agent/text';
import type { Gene, GeneType, LearnSignalKind, MemoryNote } from '@/lib/agent/types';

export const INBOX_PREVIEW_CHARS = 280;

export interface InboxEntry {
  kind: 'gene' | 'memory';
  id: string;
  name: string;
  why: string | null;
  signal: LearnSignalKind | null;
  preview: string;
  geneType: GeneType | null;
  createdAt: number;
}

export interface InboxListing {
  items: InboxEntry[];
  total: number;
}

function fromGene(gene: Gene): InboxEntry {
  return {
    kind: 'gene',
    id: gene.id,
    name: gene.name,
    why: gene.why,
    signal: gene.signal,
    preview: clip(gene.body, INBOX_PREVIEW_CHARS),
    geneType: gene.type,
    createdAt: gene.createdAt,
  };
}

function fromMemory(note: MemoryNote): InboxEntry {
  return {
    kind: 'memory',
    id: note.id,
    name: note.title,
    why: note.why,
    signal: note.signal,
    preview: clip(note.body, INBOX_PREVIEW_CHARS),
    geneType: null,
    createdAt: note.createdAt,
  };
}

/** Candidate genes and pending memories, newest first. */
export function listInbox(userId: string, limit = 50): InboxListing {
  const genes = listGenes(userId, { status: 'candidate', limit }).rows.map(fromGene);
  const memories = listMemories(userId, { status: 'pending', limit }).rows.map(fromMemory);
  const items = [...genes, ...memories].sort((a, b) => b.createdAt - a.createdAt).slice(0, limit);
  return { items, total: countGenes(userId, 'candidate') + countMemories(userId, 'pending') };
}

export function countInbox(userId: string): number {
  return countGenes(userId, 'candidate') + countMemories(userId, 'pending');
}

export interface AcceptContext {
  genePerUserCap: number;
  memoryPerUserCap: number;
  now?: number;
}

export type InboxEdits = GenePatch & MemoryPatch;

/** Accept an inbox entry, optionally with edits ("edit then accept"), in one transaction. */
export function acceptInbox(
  userId: string,
  kind: 'gene' | 'memory',
  id: string,
  edits: InboxEdits | undefined,
  ctx: AcceptContext,
): InboxEntry {
  return withTransaction(() => {
    if (kind === 'gene') {
      const gene = getGene(userId, id);
      if (!gene) throw notFoundError('gene');
      if (gene.status !== 'candidate') throw conflictError('only a candidate gene can be accepted');
      if (edits) updateGene(userId, id, edits, { actor: 'user', now: ctx.now });
      return fromGene(
        setGeneStatus(userId, id, 'published', {
          actor: 'user',
          now: ctx.now,
          perUserCap: ctx.genePerUserCap,
        }),
      );
    }
    const note = getMemory(userId, id);
    if (!note) throw notFoundError('memory');
    if (note.status !== 'pending') throw conflictError('only a pending memory can be accepted');
    if (edits) updateMemory(userId, id, edits, ctx.now);
    return fromMemory(
      setMemoryStatus(userId, id, 'active', { perUserCap: ctx.memoryPerUserCap, now: ctx.now }),
    );
  });
}

/** Reject an inbox entry: it becomes a 30-day tombstone so the learner never re-proposes it. */
export function rejectInbox(userId: string, kind: 'gene' | 'memory', id: string, now?: number): void {
  if (kind === 'gene') {
    const gene = getGene(userId, id);
    if (!gene) throw notFoundError('gene');
    setGeneStatus(userId, id, 'rejected', { actor: 'user', now });
    return;
  }
  if (!getMemory(userId, id)) throw notFoundError('memory');
  setMemoryStatus(userId, id, 'rejected', { now });
}

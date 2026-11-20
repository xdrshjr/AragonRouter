import { AGENT_LIMITS } from '@/lib/agent/limits';
import { memoryIndex } from '@/lib/agent/gene/index-cache';
import { buildDoc, rankDocs, type IndexedDoc } from '@/lib/agent/gene/rank';
import { buildQuery } from '@/lib/agent/gene/search';
import { listActiveForIndex, toMemory } from '@/lib/agent/memory/repository';
import type { MemoryNote, NeutralConversation } from '@/lib/agent/types';

function toDoc(note: MemoryNote, storedVec: string | null): IndexedDoc<MemoryNote> {
  const tags = note.tags.join(' ');
  return buildDoc(
    note,
    [
      { text: note.title, weight: 3 },
      { text: tags, weight: 2 },
      { text: note.summary, weight: 2 },
      { text: note.body.slice(0, 400), weight: 1 },
    ],
    `${note.title} ${note.summary} ${tags} ${note.body}`,
    storedVec,
    {
      prior: 0,
      pinned: false,
      scopeKey: note.scopeKind === 'key' ? note.scopeKey : null,
      tags: note.tags,
    },
  );
}

export interface MemorySearchOptions {
  keyId: string;
  topK: number;
  now?: number;
  budgetMs?: number;
}

export interface MemorySearchResult {
  pinned: MemoryNote[];
  hits: { memory: MemoryNote; score: number }[];
  partial: boolean;
}

function visibleTo(note: MemoryNote, keyId: string): boolean {
  return note.scopeKind === 'user' || note.scopeKey === keyId;
}

/**
 * Active, enabled memories for one request: pinned ones in full (at most ten, newest
 * first) plus the best `auto` matches. `manual`, `pending` and `rejected` rows never appear.
 */
export function searchMemories(
  userId: string,
  conv: NeutralConversation,
  options: MemorySearchOptions,
): MemorySearchResult {
  const docs = memoryIndex.get(
    userId,
    () => listActiveForIndex(userId, AGENT_LIMITS.indexRowCap).map((row) => toDoc(toMemory(row), row.vec)),
    options.now,
  );
  const pinned = docs
    .map((doc) => doc.item)
    .filter((note) => note.load === 'pinned' && visibleTo(note, options.keyId))
    .slice(0, AGENT_LIMITS.pinnedMemoryCap);
  const autoDocs = docs.filter((doc) => doc.item.load === 'auto');
  const ranked = rankDocs(autoDocs, buildQuery(conv), {
    keyId: options.keyId,
    topK: options.topK,
    budgetMs: options.budgetMs,
  });
  return {
    pinned,
    hits: ranked.hits.map((hit) => ({ memory: hit.item, score: hit.score })),
    partial: ranked.partial,
  };
}

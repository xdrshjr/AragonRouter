import { AGENT_LIMITS } from '@/lib/agent/limits';
import { geneIndex } from '@/lib/agent/gene/index-cache';
import { buildDoc, feedbackPrior, rankDocs, type IndexedDoc } from '@/lib/agent/gene/rank';
import { listPublishedForIndex } from '@/lib/agent/gene/repository';
import { toGene } from '@/lib/agent/gene/rows';
import { clip, singleLine } from '@/lib/agent/text';
import type { Gene, NeutralConversation } from '@/lib/agent/types';

/**
 * Retrieval query (spec 5.8.3): the last user text, the goal, the last three tool names and
 * the most recent tool error summary. Shared by genes and memories.
 */
export function buildQuery(conv: NeutralConversation): string {
  const tools: string[] = [];
  let error = '';
  for (let i = conv.messages.length - 1; i >= 0; i -= 1) {
    const message = conv.messages[i];
    if (!message) continue;
    for (const call of [...message.toolCalls].reverse()) {
      if (tools.length < 3 && !tools.includes(call.name)) tools.push(call.name);
    }
    if (!error) {
      const failed = message.toolResults.find((result) => result.isError);
      if (failed) error = clip(singleLine(failed.preview), 160);
    }
    if (tools.length >= 3 && error) break;
  }
  return [clip(conv.lastUserText, AGENT_LIMITS.lastUserChars), clip(conv.goal, 300), tools.join(' '), error]
    .filter((part) => part.length > 0)
    .join('\n');
}

function toDoc(gene: Gene, storedVec: string | null): IndexedDoc<Gene> {
  const tags = gene.tags.join(' ');
  return buildDoc(
    gene,
    [
      { text: gene.name, weight: 3 },
      { text: gene.trigger, weight: 3 },
      { text: gene.purpose, weight: 2 },
      { text: tags, weight: 2 },
      { text: gene.body.slice(0, 400), weight: 1 },
    ],
    `${gene.name} ${gene.purpose} ${gene.trigger} ${tags} ${gene.body}`,
    storedVec,
    {
      prior: feedbackPrior(gene.stats.helped, gene.stats.misleading, gene.stats.reinforced),
      pinned: gene.pinned,
      scopeKey: gene.scopeKind === 'key' ? gene.scopeKey : null,
      tags: gene.tags,
    },
  );
}

export interface GeneSearchOptions {
  keyId: string;
  topK: number;
  now?: number;
  budgetMs?: number;
}

export interface GeneSearchResult {
  hits: { gene: Gene; score: number }[];
  partial: boolean;
}

/** Published genes visible to this key, best first. Never reads another user's rows. */
export function searchGenes(
  userId: string,
  conv: NeutralConversation,
  options: GeneSearchOptions,
): GeneSearchResult {
  const docs = geneIndex.get(
    userId,
    () =>
      listPublishedForIndex(userId, AGENT_LIMITS.indexRowCap).map((row) => toDoc(toGene(row), row.vec)),
    options.now,
  );
  const ranked = rankDocs(docs, buildQuery(conv), {
    keyId: options.keyId,
    topK: options.topK,
    budgetMs: options.budgetMs,
  });
  return { hits: ranked.hits.map((hit) => ({ gene: hit.item, score: hit.score })), partial: ranked.partial };
}

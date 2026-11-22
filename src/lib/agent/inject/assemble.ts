import type { AgentConfig } from '@/lib/agent/config';
import type { CapabilityPlan } from '@/lib/agent/capability/types';
import { searchGenes } from '@/lib/agent/gene/search';
import { composeInjection, type Composition } from '@/lib/agent/inject/compose';
import type { ReviewLine } from '@/lib/agent/inject/blocks';
import { selectGuidance, scopeOfPlan, type GuidancePick } from '@/lib/agent/guidance/select';
import { searchMemories } from '@/lib/agent/memory/search';
import { skipCounters } from '@/lib/agent/counters';
import type { AgentPlan, Gene, MemoryNote, NeutralConversation } from '@/lib/agent/types';

export interface AssembleInput {
  plan: AgentPlan;
  conv: NeutralConversation;
  config: AgentConfig;
  review: ReviewLine | null;
  /** What capability awareness decided for this request (already planned by the caller). */
  capability?: CapabilityPlan | null;
  notice: string | null;
}

export interface Assembly {
  composition: Composition;
  guidance: GuidancePick[];
  genes: { gene: Gene; score: number }[];
  pinned: MemoryNote[];
  related: { memory: MemoryNote; score: number }[];
  partial: boolean;
}

/**
 * Retrieval plus composition, shared by the live request path and the preview endpoint so the
 * two cannot drift: what the member sees in "Preview" is produced by this exact function.
 * Pure reads (retrieval never writes; served counters are bookkeeping done by the caller).
 */
function pickGuidance(plan: AgentPlan, conv: NeutralConversation, config: AgentConfig): GuidancePick[] {
  if (!plan.guidance) return [];
  try {
    return selectGuidance(scopeOfPlan(plan), conv, config);
  } catch (error) {
    // Losing the organization notes must not cost the user their own genes and memories.
    skipCounters().record('inject_error');
    console.error('[agent] guidance selection failed:', error instanceof Error ? error.message : error);
    return [];
  }
}

export function assembleInjection(input: AssembleInput): Assembly {
  const { plan, conv, config } = input;
  const guidance = pickGuidance(plan, conv, config);
  const genes = plan.features.gene
    ? searchGenes(plan.userId, conv, { keyId: plan.keyId, topK: config.gene.retrieveTopK })
    : { hits: [], partial: false };
  const memories = plan.features.memory
    ? searchMemories(plan.userId, conv, { keyId: plan.keyId, topK: 3 })
    : { pinned: [], hits: [], partial: false };
  const composition = composeInjection({
    review: input.review,
    capability: input.capability ?? null,
    guidance,
    pinned: memories.pinned.map((memory) => ({
      id: memory.id,
      title: memory.title,
      body: memory.body,
      score: 1,
    })),
    related: memories.hits.map(({ memory, score }) => ({
      id: memory.id,
      title: memory.title,
      body: memory.body,
      score,
    })),
    genes: genes.hits.map(({ gene, score }) => ({
      id: gene.id,
      type: gene.type,
      name: gene.name,
      trigger: gene.trigger,
      body: gene.body,
      score,
    })),
    notice: input.notice,
    limits: {
      totalUnits: config.inject.totalBudgetUnits,
      reviewMaxChars: plan.reflection.maxChars,
      memoryUnits: config.memory.contextBudgetUnits,
      geneUnits: config.gene.contextBudgetUnits,
      bodyTopK: config.gene.bodyTopK,
      guidanceUnits: config.guidance.budgetUnits,
      capabilityUnits: config.capability.budgetUnits,
    },
  });
  return {
    composition,
    guidance,
    genes: genes.hits,
    pinned: memories.pinned,
    related: memories.hits,
    partial: genes.partial || memories.partial,
  };
}

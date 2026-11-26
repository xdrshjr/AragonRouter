import type { AgentConfig } from '@/lib/agent/config';
import type { CapabilityPlan } from '@/lib/agent/capability/types';
import { searchGenes } from '@/lib/agent/gene/search';
import { composeInjection, type Composition } from '@/lib/agent/inject/compose';
import type { ReviewLine } from '@/lib/agent/inject/blocks';
import type { GraphCandidate } from '@/lib/agent/inject/budget';
import { selectGuidance, scopeOfPlan, type GuidancePick } from '@/lib/agent/guidance/select';
import { searchMemories } from '@/lib/agent/memory/search';
import { selectSkillCandidates } from '@/lib/agent/skills/select';
import type { SkillCandidate } from '@/lib/agent/skills/types';
import { skipCounters } from '@/lib/agent/counters';
import type { AgentPlan, Gene, MemoryNote, NeutralConversation } from '@/lib/agent/types';

export interface AssembleInput {
  plan: AgentPlan;
  conv: NeutralConversation;
  config: AgentConfig;
  review: ReviewLine | null;
  /** What capability awareness decided for this request (already planned by the caller). */
  capability?: CapabilityPlan | null;
  /** `x-aragon-skills: a,b` slugs: they sort first and are never exempted (spec SK 7.6). */
  skillPromoted?: readonly string[];
  /**
   * The graph node this turn should execute (spec GW 3.1). `null` on the 99% of requests where
   * no workflow is live; the allocator then spends nothing on the segment.
   */
  graph?: GraphCandidate | null;
  notice: string | null;
}

export interface Assembly {
  composition: Composition;
  guidance: GuidancePick[];
  /** Cards the selector handed to the budget (spec SK 5.7); empty when the layer is off. */
  skills: SkillCandidate[];
  /** The graph node the budget placed, or `null` (spec GW 2.5). */
  graph: GraphCandidate | null;
  genes: { gene: Gene; score: number }[];
  pinned: MemoryNote[];
  related: { memory: MemoryNote; score: number }[];
  partial: boolean;
}

function skillScopeOf(plan: AgentPlan) {
  return {
    ownerUserId: plan.userId,
    modelKey: plan.modelKey,
    tier: plan.tier,
    isAdmin: plan.isAdmin,
    keyId: plan.keyId,
  };
}

/**
 * Skill cards for this request. A failure costs the cards, never the request: the throw is
 * caught here and counted as `skill_error`, exactly like guidance (spec SK 4.3-2).
 */
function pickSkills(input: AssembleInput): SkillCandidate[] {
  const { plan, conv, config } = input;
  if (!plan.skill) return [];
  try {
    const origin = config.capability.publicOrigin;
    return selectSkillCandidates(skillScopeOf(plan), conv, config, {
      promoted: input.skillPromoted ?? [],
      origin: origin.length > 0 ? origin : null,
    });
  } catch (error) {
    skipCounters().record('skill_error');
    console.error('[agent] skill selection failed:', error instanceof Error ? error.message : error);
    return [];
  }
}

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

/**
 * Retrieval plus composition, shared by the live request path and the preview endpoint so the
 * two cannot drift: what the member sees in "Preview" is produced by this exact function.
 * Pure reads (retrieval never writes; served counters are bookkeeping done by the caller).
 */
export function assembleInjection(input: AssembleInput): Assembly {
  const { plan, conv, config } = input;
  const guidance = pickGuidance(plan, conv, config);
  const skills = pickSkills(input);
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
    skills,
    graph: input.graph ?? null,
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
      skillUnits: config.skill.budgetUnits,
      skillBodyUnits: config.skill.bodyMaxUnits,
      graphUnits: input.graph ? config.graph.budgetUnits : 0,
    },
  });
  return {
    composition,
    guidance,
    skills,
    graph: input.graph ?? null,
    genes: genes.hits,
    pinned: memories.pinned,
    related: memories.hits,
    partial: genes.partial || memories.partial,
  };
}

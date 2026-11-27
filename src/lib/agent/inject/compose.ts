import type { CapabilityPlan } from '@/lib/agent/capability/types';
import { renderEnvelope } from '@/lib/agent/inject/blocks';
import {
  allocateBudget,
  type BudgetInput,
  type BudgetPlan,
  type GeneCandidate,
  type MemoryCandidate,
  type SkillCardCandidate,
} from '@/lib/agent/inject/budget';
import type { BlockContent, ReviewLine } from '@/lib/agent/inject/blocks';

export interface ComposeInput {
  review: ReviewLine | null;
  capability?: CapabilityPlan | null;
  guidance?: BudgetInput['guidance'];
  pinned: readonly MemoryCandidate[];
  related: readonly MemoryCandidate[];
  genes: readonly GeneCandidate[];
  /** Skill cards, already ordered by the selector (spec SK 5.5). */
  skills?: readonly SkillCardCandidate[];
  /** The graph's current node, when a run is live for this conversation (spec GW 2.5). */
  graph?: BudgetInput['graph'];
  notice: string | null;
  limits: BudgetInput['limits'];
}

export interface Composition {
  /** The envelope to append, or `null` when there is nothing worth saying. */
  text: string | null;
  plan: BudgetPlan;
  /**
   * C-TRACE: the exact content the envelope was rendered from.
   *
   * Added because `renderInjection()` cannot recover it. `{ text, plan }` is lossy - the plan
   * keeps ids and units, never titles or bodies - so re-deriving the lines from it would
   * produce a panel that drifts from the real injection the moment an envelope changes, which
   * is exactly what AC-4 forbids. Optional, so every existing caller and test keeps working
   * and the preview endpoint can ignore it.
   */
  content?: BlockContent;
}

/**
 * Turn retrieved material into the final envelope text and the plan that explains it
 * (the plan is also what the activity stream stores: ids and unit counts, never bodies).
 * The preview endpoint and the live pipeline both call exactly this function, which is what
 * makes "preview == what was injected" true by construction.
 */
export function composeInjection(input: ComposeInput): Composition {
  const allocation = allocateBudget(input);
  const content: BlockContent = {
    memories: allocation.memories,
    genes: allocation.genes,
    review: allocation.review,
    capability: allocation.capability,
    skills: allocation.skills,
    graph: allocation.graph,
    guidance: allocation.guidance,
    notice: input.notice,
  };
  const text = renderEnvelope(content);
  return { text, plan: allocation.plan, content };
}

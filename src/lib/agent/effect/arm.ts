import { bookkeeping } from '@/lib/agent/bookkeeping';
import type { AgentConfig } from '@/lib/agent/config';
import { skipCounters } from '@/lib/agent/counters';
import { isHeldOut } from '@/lib/agent/effect/holdout';
import { measureRequest } from '@/lib/agent/effect/measure';
import type { EffectArm } from '@/lib/agent/effect/repository';
import type { AgentPlan, NeutralConversation } from '@/lib/agent/types';
import { utcDay } from '@/lib/agent/usage';

export interface ArmAssignment {
  plan: AgentPlan;
  /** `null`: not part of the measurement (no control group, no stable key, or reflection is off). */
  arm: EffectArm | null;
}

const NOT_MEASURED = (plan: AgentPlan): ArmAssignment => ({ plan, arm: null });

/** The plan without reflection; the fast model stays because learning shares it. */
function withoutReflection(plan: AgentPlan): AgentPlan {
  return {
    ...plan,
    features: { ...plan.features, reflection: false },
    skipped: { ...plan.skipped, reflection: 'reflection_holdout' },
  };
}

/**
 * Put a conversation into the treated or the control arm (spec P2-11.2). Only reflection is
 * withheld: genes, memories and learning carry on in both arms (I2-INV-5). Never throws; any
 * failure means "not measured" and reflection simply runs as usual.
 */
export function assignArm(plan: AgentPlan, config: AgentConfig, convKey: string | null): ArmAssignment {
  try {
    const percent = config.reflection.holdoutPercent;
    if (!plan.features.reflection || percent <= 0 || !convKey) return NOT_MEASURED(plan);
    if (!isHeldOut(convKey, percent)) return { plan, arm: 'treated' };
    skipCounters().record('reflection_holdout');
    return { plan: withoutReflection(plan), arm: 'holdout' };
  } catch (error) {
    console.error('[agent] effect arm failed; reflection runs as usual:', describe(error));
    return NOT_MEASURED(plan);
  }
}

/** True while something other than reflection is still going to happen for this request. */
export function hasWorkLeft(plan: AgentPlan): boolean {
  const { features, learning } = plan;
  const learns = learning.gene !== 'off' || learning.memory !== 'off';
  // Guidance reaches both arms alike, otherwise the measurement would credit it to reflection.
  // Capability hints are functional, not part of the measurement: both arms get them (AC-CA-14).
  return features.gene || features.memory || learns || plan.guidance || plan.capability === true;
}

/**
 * Count this request into its arm (memory only; the buffer writes it later). The first
 * measurable request of a conversation is the one whose `assistantTurns` is 2.
 */
export function recordEffect(plan: AgentPlan, conv: NeutralConversation, arm: EffectArm | null): void {
  if (!arm) return;
  try {
    const measure = measureRequest(conv);
    if (!measure) return;
    bookkeeping().push({
      kind: 'effect',
      day: utcDay(),
      modelIdLower: plan.modelKey.toLowerCase(),
      arm,
      requests: 1,
      conversations: conv.assistantTurns === 2 ? 1 : 0,
      toolResults: measure.toolResults,
      toolErrors: measure.toolErrors,
      repeatCalls: measure.repeatedCall,
    });
  } catch (error) {
    console.error('[agent] effect measurement failed:', describe(error));
  }
}

function describe(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

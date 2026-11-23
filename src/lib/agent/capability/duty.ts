import type { AgentConfig } from '@/lib/agent/config';
import { listUsableCapabilities } from '@/lib/agent/capability/availability';
import type { AgentPlan } from '@/lib/agent/types';
import type { CapabilityId } from '@/lib/media/types';

/**
 * The capabilities the fast model may name on its `NEED:` line for this member: the second
 * duty of reflection (spec CA 5.10). Empty when the duty is off, or when nothing is usable, in
 * which case the reviewer's prompt stays byte for byte the one it always was. A failed
 * availability read also yields an empty list: the duty is lost, the review is not.
 */
export function reviewCatalogue(plan: AgentPlan, config: AgentConfig): CapabilityId[] {
  return catalogueFor(plan, config, 'reflection');
}

/** The same list for the task-intake triage: the source gate is `sources.intake`. */
export function intakeCatalogue(plan: AgentPlan, config: AgentConfig): CapabilityId[] {
  return catalogueFor(plan, config, 'intake');
}

function catalogueFor(plan: AgentPlan, config: AgentConfig, source: 'reflection' | 'intake'): CapabilityId[] {
  const { sources, exclude } = config.capability;
  if (!plan.capability || !sources[source]) return [];
  try {
    return listUsableCapabilities(plan)
      .map((view) => view.id)
      .filter((id) => !exclude.includes(id));
  } catch (error) {
    console.error('[agent] capability catalogue failed:', error instanceof Error ? error.message : error);
    return [];
  }
}

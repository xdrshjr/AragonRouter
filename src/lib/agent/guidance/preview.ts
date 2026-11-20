import { loadAgentConfig, type AgentConfig } from '@/lib/agent/config';
import { loadAllGuidanceDocs } from '@/lib/agent/guidance/cache';
import { explainGuidance, type ExcludedGuidance, type GuidanceScope } from '@/lib/agent/guidance/select';
import { composeInjection } from '@/lib/agent/inject/compose';
import {
  readPreviewRequest,
  toConversation,
  type PreviewRequest,
} from '@/lib/agent/member-service';
import { AgentError, validationError } from '@/lib/agent/errors';
import type { AgentTier } from '@/lib/agent/types';

export type DryRunTier = AgentTier | 'admin';
const DRY_RUN_TIERS: readonly DryRunTier[] = ['basic', 'standard', 'premium', 'admin'] as const;

export interface DryRunRequest extends PreviewRequest {
  tier: DryRunTier;
}

export interface DryRunDto {
  /** `config.guidance.enabled`: a dry-run works while guidance is off, so content can be prepared. */
  enabled: boolean;
  picks: { id: string; title: string; always: boolean; score: number; units: number }[];
  excluded: { id: string; title: string; reason: ExcludedGuidance['reason'] | 'budget' }[];
  /** The envelope as it would be rendered with guidance only. */
  block: string | null;
  units: number;
  budgetUnits: number;
}

export function readDryRunRequest(body: Record<string, unknown>): DryRunRequest {
  const base = readPreviewRequest(body);
  const tier = DRY_RUN_TIERS.find((candidate) => candidate === body.tier);
  if (!tier) throw validationError('tier', 'tier must be basic, standard, premium or admin');
  return { ...base, tier };
}

function scopeOf(request: DryRunRequest): GuidanceScope {
  if (request.tier === 'admin') {
    return { modelKey: request.model, tier: 'premium', isAdmin: true, keyId: 'console' };
  }
  return { modelKey: request.model, tier: request.tier, isAdmin: false, keyId: 'console' };
}

function limitsOf(config: AgentConfig) {
  return {
    totalUnits: config.inject.totalBudgetUnits,
    reviewMaxChars: config.reflection.maxChars,
    memoryUnits: config.memory.contextBudgetUnits,
    geneUnits: config.gene.contextBudgetUnits,
    bodyTopK: config.gene.bodyTopK,
    guidanceUnits: config.guidance.budgetUnits,
  };
}

/**
 * What the given model and plan tier would be sent for this message: the same selection routine
 * and the same composition as the live path, so the answer is what a real request would get with
 * guidance only. Read-only: nothing is written, queued, audited or sent to a model. A real
 * request may fit fewer entries because a member's pinned memories and a pending review also
 * take budget; this reports the upper bound.
 */
export function dryRunGuidance(request: DryRunRequest): DryRunDto {
  const config = loadAgentConfig();
  const conv = toConversation(request);
  if (!conv) throw new AgentError('AGENT_VALIDATION', 'unable to read the message', { path: 'message' });
  const explanation = explainGuidance(loadAllGuidanceDocs(), scopeOf(request), conv, config);
  const composition = composeInjection({
    review: null,
    guidance: explanation.picks,
    pinned: [],
    related: [],
    genes: [],
    notice: null,
    limits: limitsOf(config),
  });
  const delivered = new Map(composition.plan.guidance.map((entry) => [entry.id, entry.units]));
  const titles = new Map(explanation.picks.map((pick) => [pick.id, pick.title]));
  const skippedForBudget = composition.plan.degraded
    .filter((entry) => entry.kind === 'guidance')
    .map((entry) => ({ id: entry.id, title: titles.get(entry.id) ?? entry.id, reason: 'budget' as const }));
  return {
    enabled: config.guidance.enabled,
    picks: explanation.picks
      .filter((pick) => delivered.has(pick.id))
      .map((pick) => ({
        id: pick.id,
        title: pick.title,
        always: pick.always,
        score: pick.score,
        units: delivered.get(pick.id) ?? 0,
      })),
    excluded: [...explanation.excluded, ...skippedForBudget],
    block: composition.text,
    units: composition.plan.units,
    budgetUnits: config.guidance.budgetUnits,
  };
}

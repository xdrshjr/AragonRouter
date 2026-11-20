import type { AgentConfig } from '@/lib/agent/config';
import { buildQuery } from '@/lib/agent/gene/search';
import { rankDocs } from '@/lib/agent/gene/rank';
import { loadGuidanceDocs, type GuidanceDoc } from '@/lib/agent/guidance/cache';
import { AGENT_LIMITS } from '@/lib/agent/limits';
import { policyKey } from '@/lib/agent/policy-repo';
import type { AgentPlan, AgentTier, NeutralConversation } from '@/lib/agent/types';

/** Who is asking: the only inputs that decide which entries apply. */
export interface GuidanceScope {
  modelKey: string;
  tier: AgentTier;
  isAdmin: boolean;
  keyId: string;
}

export interface GuidancePick {
  id: string;
  title: string;
  body: string;
  always: boolean;
  score: number;
}

export type ExcludedReason = 'disabled' | 'model' | 'tier' | 'not_relevant';

export interface ExcludedGuidance {
  id: string;
  title: string;
  reason: ExcludedReason;
}

export interface GuidanceExplanation {
  picks: GuidancePick[];
  excluded: ExcludedGuidance[];
}

/** The one conversion from a plan to a scope (live path, preview and dry-run all use it). */
export function scopeOfPlan(plan: AgentPlan): GuidanceScope {
  return { modelKey: plan.modelKey, tier: plan.tier, isAdmin: plan.isAdmin, keyId: plan.keyId };
}

function exclusionOf(doc: GuidanceDoc, scope: GuidanceScope): ExcludedReason | null {
  const entry = doc.item;
  if (!entry.enabled) return 'disabled';
  if (entry.models !== null && !entry.models.includes(policyKey(scope.modelKey))) return 'model';
  // Administrator accounts bypass the tier matrix everywhere else, so they bypass it here too.
  if (!scope.isAdmin && entry.tiers !== null && !entry.tiers.includes(scope.tier)) return 'tier';
  return null;
}

function pickOf(doc: GuidanceDoc, score: number): GuidancePick {
  const { id, title, body, always } = doc.item;
  return { id, title, body, always, score };
}

function excludedOf(doc: GuidanceDoc, reason: ExcludedReason): ExcludedGuidance {
  return { id: doc.item.id, title: doc.item.title, reason };
}

/** Pick by relevance; `rankDocs` is skipped when it cannot return anything (RV3-12). */
function pickRelevant(
  candidates: readonly GuidanceDoc[],
  scope: GuidanceScope,
  conv: NeutralConversation,
  topK: number,
): Map<string, number> {
  const scores = new Map<string, number>();
  if (candidates.length === 0 || topK <= 0) return scores;
  const ranked = rankDocs(candidates, buildQuery(conv), {
    keyId: scope.keyId,
    topK,
    budgetMs: AGENT_LIMITS.searchBudgetMs,
  });
  if (ranked.partial) return scores;
  for (const hit of ranked.hits) scores.set(hit.item.id, hit.score);
  return scores;
}

/**
 * The single selection routine behind the live path, the member preview and the administrator
 * dry-run: they cannot disagree because there is only this one (spec P3-5.4).
 */
function classify(
  docs: readonly GuidanceDoc[],
  scope: GuidanceScope,
  conv: NeutralConversation,
  config: AgentConfig,
): GuidanceExplanation {
  const excluded: ExcludedGuidance[] = [];
  const always: GuidanceDoc[] = [];
  const rest: GuidanceDoc[] = [];
  for (const doc of docs) {
    const reason = exclusionOf(doc, scope);
    if (reason) excluded.push(excludedOf(doc, reason));
    else (doc.item.always ? always : rest).push(doc);
  }
  const scores = pickRelevant(rest, scope, conv, config.guidance.retrieveTopK);
  const relevant = rest
    .filter((doc) => scores.has(doc.item.id))
    .sort((a, b) => (scores.get(b.item.id) ?? 0) - (scores.get(a.item.id) ?? 0));
  for (const doc of rest) {
    if (!scores.has(doc.item.id)) excluded.push(excludedOf(doc, 'not_relevant'));
  }
  const picks = [
    ...always.map((doc) => pickOf(doc, 1)),
    ...relevant.map((doc) => pickOf(doc, scores.get(doc.item.id) ?? 0)),
  ];
  return { picks, excluded };
}

/** Entries to hand to the budget, `always` first, then the relevant ones by score. */
export function selectGuidance(
  scope: GuidanceScope,
  conv: NeutralConversation,
  config: AgentConfig,
): GuidancePick[] {
  return classify(loadGuidanceDocs(), scope, conv, config).picks;
}

/** Same decision as {@link selectGuidance} over the given entries, with the reasons for the rest. */
export function explainGuidance(
  docs: readonly GuidanceDoc[],
  scope: GuidanceScope,
  conv: NeutralConversation,
  config: AgentConfig,
): GuidanceExplanation {
  return classify(docs, scope, conv, config);
}

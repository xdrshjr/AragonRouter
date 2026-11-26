/**
 * The candidate set and its ranking (spec GW §2.4, AC-GW-10).
 *
 * Stage one of the two-stage trigger: deterministic, explainable, zero model calls. The scope
 * predicate runs in SQL (`repository.listCandidates`), so a private graph of one member cannot
 * reach another member's candidate list even if the ranking is wrong. Ranking reuses the exact
 * vector and lexical machinery the gene / skill retrieval already uses: `embed()` from
 * `gene/hashvec` (`VEC_DIM = 256`, never redefined here) and `tokenize()` from `gene/tokenize`.
 */
import { cosine, embed } from '@/lib/agent/gene/hashvec';
import { tokenize } from '@/lib/agent/gene/tokenize';
import { listCandidates, type CandidateRow } from '@/lib/agent/graph/repository';
import { triggerTextByWorkflow } from '@/lib/agent/graph/triggers';
import type { GraphDefinition, GraphNode } from '@/lib/agent/graph/types';
import { AGENT_GRAPH_HEADER } from '@/lib/agent/limits';
import type { AgentPlan, NeutralConversation } from '@/lib/agent/types';

export interface GraphScope {
  ownerUserId: string;
  modelKey: string;
  tier: string;
  isAdmin: boolean;
}

export interface GraphCandidate {
  id: string;
  name: string;
  scope: 'user' | 'platform';
  definition: GraphDefinition;
  revision: number;
  /** 0 … 100, the number the immediate-judgement threshold is compared against. */
  score: number;
  entryNodeId: string;
}

/** Weights of the three signals. Cosine dominates; the trigger list is the strongest prior. */
const WEIGHT = { cosine: 0.45, lexical: 0.3, trigger: 0.25 } as const;

function entryOf(definition: GraphDefinition): string {
  const entry = definition.nodes.find((node) => node.kind === 'entry');
  return entry?.id ?? definition.entryNodeId;
}

/** The text a candidate is scored against: its name, its node titles and its trigger values. */
function candidateText(candidate: CandidateRow, triggerText: string): string {
  const titles = candidate.definition.nodes.map((node: GraphNode) => node.title).join(' ');
  return `${candidate.name} ${titles} ${triggerText}`.trim();
}

function lexicalOverlap(query: readonly string[], text: string): number {
  if (query.length === 0) return 0;
  const tokens = new Set(tokenize(text));
  let hits = 0;
  for (const token of query) if (tokens.has(token)) hits += 1;
  return Math.min(1, hits / Math.max(1, Math.min(query.length, 12)));
}

function triggerOverlap(query: string, triggerText: string): number {
  if (triggerText.length === 0) return 0;
  const lower = query.toLowerCase();
  let hits = 0;
  for (const value of triggerText.split(/\s+/)) {
    const needle = value.toLowerCase();
    if (needle.length >= 2 && lower.includes(needle)) hits += 1;
  }
  return Math.min(1, hits / 2);
}

/**
 * Rank the candidates one request may trigger. Returns at most `topK`, highest score first,
 * with the score already scaled to 0…100 so `triggerImmediateScore` is a product decision and
 * not a unit conversion.
 */
export function rankGraphCandidates(
  scope: GraphScope,
  conv: NeutralConversation,
  topK: number,
  options: { promotedSlugs?: readonly string[] } = {},
): GraphCandidate[] {
  if (topK <= 0) return [];
  const rows = listCandidates({
    userId: scope.ownerUserId,
    modelKey: scope.modelKey,
    tier: scope.tier,
    isAdmin: scope.isAdmin,
  });
  if (rows.length === 0) return [];
  const triggers = triggerTextByWorkflow(rows.map((row) => row.id));
  const query = `${conv.goal} ${conv.lastUserText}`.trim();
  const tokens = tokenize(query);
  const queryVec = embed(query);
  const promoted = new Set(options.promotedSlugs ?? []);
  const scored: GraphCandidate[] = [];
  for (const row of rows) {
    const triggerText = triggers.get(row.id) ?? '';
    const text = candidateText(row, triggerText);
    const cosineScore = Math.max(0, cosine(queryVec, embed(text)));
    const lex = lexicalOverlap(tokens, text);
    const trig = triggerOverlap(query, triggerText);
    let score = WEIGHT.cosine * cosineScore + WEIGHT.lexical * lex + WEIGHT.trigger * trig;
    // A promoted slug only sorts first; it never exempts a graph from the gates (spec GW §6.5).
    if (promoted.has(row.id) || promoted.has(row.name.toLowerCase())) score = Math.max(score, 0.99);
    if (score <= 0) continue;
    scored.push({
      id: row.id,
      name: row.name,
      scope: row.scope,
      definition: row.definition,
      revision: row.revision,
      score: Math.round(score * 100),
      entryNodeId: entryOf(row.definition),
    });
  }
  scored.sort((a, b) => b.score - a.score || a.id.localeCompare(b.id));
  return scored.slice(0, topK);
}

/** Parsed `x-aragon-graph`: `off`, or up to three promotion slugs (spec GW §6.5). */
export interface GraphHeader {
  off: boolean;
  slugs: string[];
}

/**
 * `off` is judged **before** the slug list, always.
 *
 * The two meanings share one header, and a slug called `off` would otherwise disable nothing
 * while also being treated as a promotion - which is exactly how the skill header's P2-4 bug
 * happened. Slugs stay lowercase and capped at three; they only ever change the order.
 */
export function parseGraphHeader(raw: string | null | undefined): GraphHeader {
  const value = (raw ?? '').trim();
  if (value.length === 0) return { off: false, slugs: [] };
  if (value.toLowerCase() === 'off') return { off: true, slugs: [] };
  const slugs: string[] = [];
  for (const part of value.split(',')) {
    const slug = part.trim().toLowerCase();
    if (slug.length === 0 || slug.length > 64 || slugs.includes(slug)) continue;
    slugs.push(slug);
    if (slugs.length >= 3) break;
  }
  return { off: false, slugs };
}

export function readGraphHeader(request: Request): GraphHeader {
  return parseGraphHeader(request.headers.get(AGENT_GRAPH_HEADER));
}

/** The plan fields the selector needs, kept in one place so no route re-derives them. */
export function graphScopeOf(plan: AgentPlan): GraphScope {
  return {
    ownerUserId: plan.userId,
    modelKey: plan.modelKey,
    tier: plan.tier,
    isAdmin: plan.isAdmin,
  };
}

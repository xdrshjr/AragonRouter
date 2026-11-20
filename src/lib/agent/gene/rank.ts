import { AGENT_LIMITS, GENE_SCORE } from '@/lib/agent/limits';
import { cosine, decodeVec, embed } from '@/lib/agent/gene/hashvec';
import { tokenize, uniqueTokens } from '@/lib/agent/gene/tokenize';

/** One searchable text with its retrieval weight (name x3, trigger x3, ...). */
export interface WeightedField {
  text: string;
  weight: number;
}

/** A row prepared for ranking. Gene and memory indexes share this shape. */
export interface IndexedDoc<T> {
  item: T;
  vec: Float32Array;
  tf: Map<string, number>;
  tags: string[];
  /** Feedback prior in [-1, 1]. */
  prior: number;
  pinned: boolean;
  scopeKey: string | null;
}

export interface DocMeta {
  prior: number;
  pinned: boolean;
  scopeKey: string | null;
  tags: string[];
}

export function buildDoc<T>(
  item: T,
  fields: readonly WeightedField[],
  vecText: string,
  storedVec: string | null,
  meta: DocMeta,
): IndexedDoc<T> {
  const tf = new Map<string, number>();
  for (const field of fields) {
    for (const token of tokenize(field.text)) tf.set(token, (tf.get(token) ?? 0) + field.weight);
  }
  return {
    item,
    vec: decodeVec(storedVec) ?? embed(vecText),
    tf,
    tags: meta.tags,
    prior: meta.prior,
    pinned: meta.pinned,
    scopeKey: meta.scopeKey,
  };
}

export interface RankOptions {
  keyId: string;
  topK: number;
  budgetMs?: number;
  now?: () => number;
}

export interface RankResult<T> {
  hits: { item: T; score: number }[];
  partial: boolean;
}

/** Feedback prior: helped counts, misleading counts double against, reinforcement half. */
export function feedbackPrior(helped: number, misleading: number, reinforced: number): number {
  return Math.max(-1, Math.min(1, (helped - 2 * misleading + 0.5 * reinforced) / 6));
}

function lexicalScore(
  tf: Map<string, number>,
  tokens: readonly string[],
  idf: Map<string, number>,
  total: number,
): number {
  if (total === 0) return 0;
  let matched = 0;
  for (const token of tokens) {
    const weight = tf.get(token);
    if (weight) matched += (idf.get(token) ?? 0) * Math.min(1, weight / 3);
  }
  return matched / total;
}

function tagScore(tags: readonly string[], queryText: string): number {
  if (tags.length === 0) return 0;
  const lower = queryText.toLowerCase();
  const found = tags.filter((tag) => lower.includes(tag)).length;
  return Math.min(1, found / Math.min(3, tags.length));
}

function inverseDocFrequency(
  docs: readonly IndexedDoc<unknown>[],
  tokens: readonly string[],
): { idf: Map<string, number>; total: number } {
  const idf = new Map<string, number>();
  let total = 0;
  for (const token of tokens) {
    let df = 0;
    for (const doc of docs) if (doc.tf.has(token)) df += 1;
    const value = Math.log(1 + (docs.length + 1) / (df + 1));
    idf.set(token, value);
    total += value;
  }
  return { idf, total };
}

/**
 * The shared scoring kernel (spec 5.8.3):
 * `0.55 cosine + 0.30 lexical + 0.10 tag + 0.05 prior`, pinned +0.15, key scope +0.05,
 * floor 0.18 and 0.6 x top. Stops early (`partial`) when the CPU budget runs out.
 */
export function rankDocs<T>(
  docs: readonly IndexedDoc<T>[],
  queryText: string,
  options: RankOptions,
): RankResult<T> {
  const clock = options.now ?? (() => performance.now());
  const budget = options.budgetMs ?? AGENT_LIMITS.searchBudgetMs;
  const tokens = uniqueTokens(queryText);
  if (tokens.length === 0 || docs.length === 0) return { hits: [], partial: false };
  const scoped = docs.filter((d) => d.scopeKey === null || d.scopeKey === options.keyId);
  const { idf, total } = inverseDocFrequency(scoped, tokens);
  const queryVec = embed(queryText);
  const started = clock();
  const scored: { item: T; score: number }[] = [];
  let partial = false;
  for (let i = 0; i < scoped.length; i += 1) {
    if (i % 32 === 31 && clock() - started > budget) {
      partial = true;
      break;
    }
    const doc = scoped[i] as IndexedDoc<T>;
    const cos = Math.max(0, cosine(queryVec, doc.vec));
    const lex = lexicalScore(doc.tf, tokens, idf, total);
    const tag = tagScore(doc.tags, queryText);
    // Pins and priors only break ties between relevant rows; they never create relevance.
    if (lex === 0 && tag === 0 && cos < 0.1) continue;
    let score =
      GENE_SCORE.cosine * cos +
      GENE_SCORE.lexical * lex +
      GENE_SCORE.tag * tag +
      GENE_SCORE.prior * doc.prior;
    if (doc.pinned) score += GENE_SCORE.pinnedBonus;
    if (doc.scopeKey !== null) score += GENE_SCORE.keyScopeBonus;
    if (score >= GENE_SCORE.minScore) scored.push({ item: doc.item, score });
  }
  scored.sort((a, b) => b.score - a.score);
  const top = scored[0]?.score ?? 0;
  const kept = scored.filter((s) => s.score >= GENE_SCORE.relativeFloor * top);
  return { hits: kept.slice(0, options.topK), partial };
}

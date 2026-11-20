import { AGENT_LIMITS } from '@/lib/agent/limits';
import type { GeneType } from '@/lib/agent/types';

export interface Proposal {
  kind: 'gene' | 'memory';
  type: GeneType;
  scope: 'user' | 'key';
  name: string;
  purpose: string;
  trigger: string;
  body: string;
  tags: string[];
  confidence: number;
  why: string;
}

export type ParseResult = { ok: true; proposals: Proposal[] } | { ok: false; reason: string };

const MAX_TEXT = 16_000;

function stripFence(text: string): string {
  const fenced = /^```(?:json)?\s*([\s\S]*?)\s*```$/i.exec(text.trim());
  return fenced?.[1] ?? text.trim();
}

function str(value: unknown, fallback = ''): string | null {
  if (value === undefined || value === null) return fallback;
  return typeof value === 'string' ? value : null;
}

function readProposal(raw: unknown): Proposal | null {
  if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) return null;
  const item = raw as Record<string, unknown>;
  if (item.kind !== 'gene' && item.kind !== 'memory') return null;
  const name = str(item.name);
  const body = str(item.body);
  const purpose = str(item.purpose);
  const trigger = str(item.trigger);
  const why = str(item.why);
  if (name === null || body === null || purpose === null || trigger === null || why === null) return null;
  if (typeof item.confidence !== 'number' || !Number.isFinite(item.confidence)) return null;
  const tags = item.tags === undefined ? [] : item.tags;
  if (!Array.isArray(tags) || tags.some((tag) => typeof tag !== 'string')) return null;
  return {
    kind: item.kind,
    type: item.type === 'skill' ? 'skill' : 'knowledge',
    scope: item.scope === 'key' ? 'key' : 'user',
    name,
    purpose,
    trigger,
    body,
    tags: tags as string[],
    confidence: item.confidence,
    why,
  };
}

/**
 * Strict parse of the learner's reply (spec 5.10.2): one JSON object with a `proposals`
 * array of at most three well-typed entries. Anything else is `invalid_output` - and the
 * caller must not count that against the circuit breaker (it is the model's problem).
 */
export function parseProposals(text: string): ParseResult {
  if (text.length > MAX_TEXT) return { ok: false, reason: 'too_long' };
  let parsed: unknown;
  try {
    parsed = JSON.parse(stripFence(text));
  } catch {
    return { ok: false, reason: 'not_json' };
  }
  const list = (parsed as { proposals?: unknown } | null)?.proposals;
  if (typeof parsed !== 'object' || parsed === null || !Array.isArray(list)) {
    return { ok: false, reason: 'no_proposals_array' };
  }
  if (list.length > AGENT_LIMITS.maxProposals) return { ok: false, reason: 'too_many' };
  const proposals: Proposal[] = [];
  for (const raw of list) {
    const proposal = readProposal(raw);
    if (!proposal) return { ok: false, reason: 'bad_proposal' };
    proposals.push(proposal);
  }
  return { ok: true, proposals };
}

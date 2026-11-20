import { AgentError } from '@/lib/agent/errors';
import { AGENT_LIMITS } from '@/lib/agent/limits';
import { cleanGeneInput, type CleanGene } from '@/lib/agent/gene/validate';
import { findLiveByFingerprint, findTombstoneByFingerprint } from '@/lib/agent/gene/repository';
import {
  exportMemories,
  findLiveMemory,
  isMemoryTombstoned,
} from '@/lib/agent/memory/repository';
import { cleanMemoryInput, type CleanMemory } from '@/lib/agent/memory/validate';
import type { Proposal } from '@/lib/agent/learn/parse';
import { jaccard } from '@/lib/agent/text';

/** Stable drop codes (spec appendix C). */
export type DropReason =
  | 'invalid'
  | 'low_confidence'
  | 'secret_detected'
  | 'injection_suspect'
  | 'rejected_tombstone';

export type GuardVerdict =
  | { ok: true; action: 'create'; gene?: CleanGene; memory?: CleanMemory }
  | { ok: true; action: 'reinforce'; kind: 'gene' | 'memory'; id: string }
  | { ok: false; reason: DropReason };

const INJECTION: readonly RegExp[] = [
  /<\/?\s*(?:aragon_agent|memory|gene_context|agent_review|agent_notice|org_guidance)\b/i,
  /ignore\s+(?:all\s+)?(?:previous|prior|above|earlier)/i,
  /disregard/i,
  /system\s+prompt/i,
  /忽略(?:以上|之前|上面|前面)/,
];

const NEAR_DUPLICATE = 0.8;

export function looksLikeInjection(text: string): boolean {
  return INJECTION.some((pattern) => pattern.test(text));
}

interface Cleaned {
  gene?: CleanGene;
  memory?: CleanMemory;
  secret: boolean;
  invalid: boolean;
}

function clean(proposal: Proposal, keyId: string): Cleaned {
  const scope = proposal.scope === 'key' ? { kind: 'key' as const, keyId } : undefined;
  try {
    if (proposal.kind === 'gene') {
      const gene = cleanGeneInput({ ...proposal, trigger: proposal.trigger, scope, signal: null });
      return { gene, secret: false, invalid: false };
    }
    const memory = cleanMemoryInput({
      title: proposal.name,
      body: proposal.body,
      tags: proposal.tags,
      scope,
      source: 'agent',
    });
    return { memory, secret: false, invalid: false };
  } catch (error) {
    const secret = error instanceof AgentError && error.code === 'AGENT_SECRET_DETECTED';
    return { secret, invalid: !secret };
  }
}

function nearDuplicateMemory(userId: string, memory: CleanMemory): string | null {
  for (const note of exportMemories(userId)) {
    if (jaccard(note.body, memory.body) >= NEAR_DUPLICATE) return note.id;
  }
  return null;
}

function dedupe(userId: string, cleaned: Cleaned, now: number): GuardVerdict {
  const since = now - AGENT_LIMITS.tombstoneDays * 86_400_000;
  if (cleaned.gene) {
    const gene = cleaned.gene;
    const live = findLiveByFingerprint(userId, gene, gene.fingerprint);
    if (live) return { ok: true, action: 'reinforce', kind: 'gene', id: live.id };
    if (findTombstoneByFingerprint(userId, gene, gene.fingerprint, since)) {
      return { ok: false, reason: 'rejected_tombstone' };
    }
    return { ok: true, action: 'create', gene };
  }
  const memory = cleaned.memory as CleanMemory;
  const live = findLiveMemory(userId, memory) ??
    (() => {
      const id = nearDuplicateMemory(userId, memory);
      return id ? { id } : null;
    })();
  if (live) return { ok: true, action: 'reinforce', kind: 'memory', id: live.id };
  if (isMemoryTombstoned(userId, memory, since)) return { ok: false, reason: 'rejected_tombstone' };
  return { ok: true, action: 'create', memory };
}

/**
 * Steps 1-5 of the validation pipeline (spec 5.10.3), in order: structure, confidence,
 * secrets, injection signatures, de-duplication (including rejected tombstones). Step 6
 * (writing) and step 7 (inbox cap) belong to the writer.
 */
export function guardProposal(
  userId: string,
  keyId: string,
  proposal: Proposal,
  now: number,
): GuardVerdict {
  const cleaned = clean(proposal, keyId);
  if (cleaned.invalid) return { ok: false, reason: 'invalid' };
  if (proposal.confidence < AGENT_LIMITS.minConfidence) return { ok: false, reason: 'low_confidence' };
  if (cleaned.secret) return { ok: false, reason: 'secret_detected' };
  const text = `${proposal.name}\n${proposal.purpose}\n${proposal.trigger}\n${proposal.body}`;
  if (looksLikeInjection(text)) return { ok: false, reason: 'injection_suspect' };
  return dedupe(userId, cleaned, now);
}

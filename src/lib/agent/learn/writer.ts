import { execute } from '@/lib/db';
import { AgentError } from '@/lib/agent/errors';
import { AGENT_LIMITS } from '@/lib/agent/limits';
import { memoryIndex } from '@/lib/agent/gene/index-cache';
import {
  bumpReinforced,
  countGenes,
  createGene,
} from '@/lib/agent/gene/repository';
import { createMemory, countMemories, enforcePendingCap } from '@/lib/agent/memory/repository';
import { guardProposal } from '@/lib/agent/learn/guard';
import type { Proposal } from '@/lib/agent/learn/parse';
import type { LearnSignalKind, LearningMode } from '@/lib/agent/types';

export interface WriterContext {
  modes: { gene: LearningMode; memory: LearningMode };
  probationDays: number;
  genePerUserCap: number;
  memoryPerUserCap: number;
  signal: LearnSignalKind | null;
  now?: number;
}

export interface WriteSummary {
  created: number;
  reinforced: number;
  dropped: Record<string, number>;
}

function drop(summary: WriteSummary, reason: string): void {
  summary.dropped[reason] = (summary.dropped[reason] ?? 0) + 1;
}

function writeGene(
  userId: string,
  proposal: Proposal,
  keyId: string,
  ctx: WriterContext,
  now: number,
): 'created' | string {
  const auto = ctx.modes.gene === 'auto' && proposal.type === 'knowledge';
  const status = auto ? 'published' : 'candidate';
  let overflow = false;
  if (status === 'candidate' && countGenes(userId, 'candidate') >= AGENT_LIMITS.candidateGeneCap) {
    overflow = true;
  }
  createGene(
    userId,
    {
      ...proposal,
      scope: proposal.scope === 'key' ? { kind: 'key', keyId } : undefined,
      why: proposal.why,
      signal: ctx.signal,
    },
    {
      limits: { perUserCap: ctx.genePerUserCap },
      actor: 'learner',
      status,
      trust: 'agent',
      probationUntil: auto && ctx.probationDays > 0 ? now + ctx.probationDays * 86_400_000 : null,
      now,
    },
  );
  return overflow ? 'inbox_overflow' : 'created';
}

function writeMemory(
  userId: string,
  proposal: Proposal,
  keyId: string,
  ctx: WriterContext,
  now: number,
): 'created' | string {
  const status = ctx.modes.memory === 'auto' ? 'active' : 'pending';
  let overflow = false;
  if (status === 'pending' && countMemories(userId, 'pending') >= AGENT_LIMITS.pendingMemoryCap) {
    enforcePendingCap(userId, AGENT_LIMITS.pendingMemoryCap - 1);
    overflow = true;
  }
  createMemory(
    userId,
    {
      title: proposal.name,
      body: proposal.body,
      tags: proposal.tags,
      scope: proposal.scope === 'key' ? { kind: 'key', keyId } : undefined,
      source: 'agent',
      why: proposal.why,
      signal: ctx.signal,
    },
    { perUserCap: ctx.memoryPerUserCap, status, now },
  );
  return overflow ? 'inbox_overflow' : 'created';
}

function touchMemory(userId: string, id: string, now: number): void {
  execute('UPDATE agent_memories SET updated_at = ? WHERE id = ? AND user_id = ?', [now, id, userId]);
  memoryIndex.bump(userId);
}

/**
 * Steps 5-7 of spec 5.10.3 for every proposal: guard, then write according to the mode x type
 * matrix (`suggest` -> candidate/pending, `auto` -> published knowledge / active memory, skills
 * always candidates), reinforcing instead of duplicating, dropping the oldest inbox entry when
 * the inbox is full. Never throws for a single bad proposal.
 */
export function writeProposals(
  userId: string,
  keyId: string,
  proposals: readonly Proposal[],
  ctx: WriterContext,
): WriteSummary {
  const now = ctx.now ?? Date.now();
  const summary: WriteSummary = { created: 0, reinforced: 0, dropped: {} };
  for (const proposal of proposals) {
    if (ctx.modes[proposal.kind] === 'off') {
      drop(summary, 'mode_off');
      continue;
    }
    const verdict = guardProposal(userId, keyId, proposal, now);
    if (!verdict.ok) {
      drop(summary, verdict.reason);
      continue;
    }
    if (verdict.action === 'reinforce') {
      if (verdict.kind === 'gene') bumpReinforced(userId, verdict.id, now);
      else touchMemory(userId, verdict.id, now);
      summary.reinforced += 1;
      continue;
    }
    try {
      const outcome =
        proposal.kind === 'gene'
          ? writeGene(userId, proposal, keyId, ctx, now)
          : writeMemory(userId, proposal, keyId, ctx, now);
      summary.created += 1;
      if (outcome === 'inbox_overflow') drop(summary, 'inbox_overflow');
    } catch (error) {
      if (!(error instanceof AgentError)) throw error;
      drop(summary, error.code === 'AGENT_CONFLICT' ? 'duplicate' : 'limit_reached');
    }
  }
  return summary;
}

import { AGENT_LIMITS } from '@/lib/agent/limits';
import { searchGenes } from '@/lib/agent/gene/search';
import type { FastCallInput, FastCallResult } from '@/lib/agent/fast/types';
import { buildLearnDigest } from '@/lib/agent/learn/digest';
import { parseProposals } from '@/lib/agent/learn/parse';
import { LEARN_SYSTEM_PROMPT } from '@/lib/agent/learn/prompt';
import type { LearnSignal } from '@/lib/agent/learn/signals';
import { writeProposals } from '@/lib/agent/learn/writer';
import { searchMemories } from '@/lib/agent/memory/search';
import type {
  LearningMode,
  NeutralConversation,
  ResolvedFastTarget,
  TurnOutcome,
} from '@/lib/agent/types';

export interface LearnJob {
  userId: string;
  keyId: string;
  modelKey: string;
  conversationKey: string;
  conv: NeutralConversation;
  outcome: TurnOutcome | null;
  signals: LearnSignal[];
  fast: ResolvedFastTarget;
  modes: { gene: LearningMode; memory: LearningMode };
  limits: {
    probationDays: number;
    genePerUserCap: number;
    memoryPerUserCap: number;
    maxTokens: number;
    timeoutMs: number;
  };
}

export interface LearnDeps {
  callFast?: (input: FastCallInput) => Promise<FastCallResult>;
  now?: () => number;
}

export interface LearnResult {
  status: 'ok' | 'invalid_output' | 'failed';
  proposals: number;
  created: number;
  reinforced: number;
  dropped: Record<string, number>;
  inputTokens: number | null;
  outputTokens: number | null;
  /** `FastFailure` code or parse failure reason; absent on success. */
  reason?: string;
}

const EMPTY: Omit<LearnResult, 'status'> = {
  proposals: 0,
  created: 0,
  reinforced: 0,
  dropped: {},
  inputTokens: null,
  outputTokens: null,
};

/** Names of the entries closest to this conversation, so the model does not re-propose them. */
function existingNames(job: LearnJob): string[] {
  const opts = { keyId: job.keyId, topK: 8 };
  const genes = searchGenes(job.userId, job.conv, opts).hits.map((hit) => hit.gene.name);
  const memories = searchMemories(job.userId, job.conv, opts);
  const notes = [...memories.pinned, ...memories.hits.map((hit) => hit.memory)].map((m) => m.title);
  return [...genes, ...notes].slice(0, 8);
}

async function defaultCall(input: FastCallInput): Promise<FastCallResult> {
  const { callFastModel } = await import('@/lib/agent/fast/call');
  return callFastModel(input);
}

/**
 * One learning pass: digest -> fast model -> strict parse -> guard -> write (spec 5.10).
 * Writes nothing to `agent_runs` (the pipeline does) and nothing at all on invalid output.
 * Never throws: every failure becomes a `failed` result.
 */
export async function runLearning(job: LearnJob, deps: LearnDeps = {}): Promise<LearnResult> {
  try {
    const call = deps.callFast ?? defaultCall;
    const digest = buildLearnDigest(job.conv, existingNames(job));
    const reply = await call({
      resolved: job.fast,
      system: LEARN_SYSTEM_PROMPT,
      user: digest,
      maxTokens: job.limits.maxTokens || AGENT_LIMITS.learnOutputTokens,
      timeoutMs: job.limits.timeoutMs,
    });
    if (!reply.ok) return { ...EMPTY, status: 'failed', reason: reply.reason };
    const tokens = { inputTokens: reply.inputTokens, outputTokens: reply.outputTokens };
    const parsed = parseProposals(reply.text);
    if (!parsed.ok) return { ...EMPTY, ...tokens, status: 'invalid_output', reason: parsed.reason };
    const summary = writeProposals(job.userId, job.keyId, parsed.proposals, {
      modes: job.modes,
      probationDays: job.limits.probationDays,
      genePerUserCap: job.limits.genePerUserCap,
      memoryPerUserCap: job.limits.memoryPerUserCap,
      signal: job.signals[0]?.kind ?? null,
      now: deps.now?.(),
    });
    return { ...summary, ...tokens, status: 'ok', proposals: parsed.proposals.length };
  } catch (error) {
    const reason = error instanceof Error ? error.name : 'unknown';
    return { ...EMPTY, status: 'failed', reason };
  }
}

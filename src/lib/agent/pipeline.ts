import { loadAgentConfig, type AgentConfig } from '@/lib/agent/config';
import {
  noteTaskArrival,
  planIntakeTicket,
  type IntakeTurnDeps,
} from '@/lib/agent/capability/intake/ticket';
import { planCapabilityHints } from '@/lib/agent/capability/plan';
import { needStore, type NeedEntry } from '@/lib/agent/capability/needs';
import { capabilityStates } from '@/lib/agent/capability/state';
import {
  NO_CAPABILITY,
  type CapabilityOutcome,
  type CapabilityPlan,
} from '@/lib/agent/capability/types';
import { bookkeeping } from '@/lib/agent/bookkeeping';
import { skipCounters } from '@/lib/agent/counters';
import { conversationKey } from '@/lib/agent/digest/key';
import { parseConversation } from '@/lib/agent/digest/messages';
import { assignArm, hasWorkLeft, recordEffect } from '@/lib/agent/effect/arm';
import type { GraphCandidate } from '@/lib/agent/inject/budget';
import { finishGraphTurn } from '@/lib/agent/graph/finish';
import { getRun, closeRun } from '@/lib/agent/graph/runner';
import { pendingGraphs, type PendingGraph } from '@/lib/agent/graph/pending';
import { getWorkflowById } from '@/lib/agent/graph/repository';
import { recordEvent } from '@/lib/agent/graph/events';
import { bumpGraphUsage } from '@/lib/agent/graph/usage';
import { readGraphHeader } from '@/lib/agent/graph/select';
import { nominateForNextTurn } from '@/lib/agent/graph/nominate';
import { assembleInjection, type Assembly } from '@/lib/agent/inject/assemble';
import type { BudgetPlan } from '@/lib/agent/inject/budget';
import type { ReviewLine } from '@/lib/agent/inject/blocks';
import { injectEnvelope } from '@/lib/agent/inject/tail';
import { AGENT_CAPABILITY_HEADER, AGENT_HEADER, AGENT_LIMITS } from '@/lib/agent/limits';
import { readSkillHeader } from '@/lib/agent/skills/select';
import { detectMemoryCommand, saveMemoryCommand } from '@/lib/agent/memory/commands';
import { finishAgentTurn } from '@/lib/agent/pipeline-finish';
import { planPreflightTicket, type PreflightDeps } from '@/lib/agent/pipeline-preflight';
import { resolveAgentPlan } from '@/lib/agent/policy';
import { getPrefs } from '@/lib/agent/prefs';
import { observeInjection } from '@/lib/agent/placement-watch';
import { pendingReviews, type PendingReview } from '@/lib/agent/reflection/pending';
import { recordSkip } from '@/lib/agent/skips';
import { tapResponse } from '@/lib/agent/tap';
import { utcDay } from '@/lib/agent/usage';
import type { CapabilityId } from '@/lib/media/types';
import type {
  AgentTurn,
  PreflightTicket,
  TriageOutcome,
  TurnExtra,
} from '@/lib/agent/turn-types';
import {
  type AgentPlan,
  type NeutralConversation,
  type Protocol,
  type SkipReason,
} from '@/lib/agent/types';

import { recordInjectionTrace, recordResponseOutcome } from '@/lib/trace/capture';
import type { TraceRecorder } from '@/lib/trace/recorder';

type Json = Record<string, unknown>;

export interface BeginInput {
  protocol: Protocol;
  request: Request;
  body: Json;
  apiKeyId: string | null;
  ownerUserId: string | null;
  conversationHint: string | null;
  /**
   * C-TRACE: the request's forensic collector (spec §5.5).
   *
   * Optional so every existing caller and test keeps compiling, and so the agent layer
   * still works with no forensics at all. When absent the phase simply is not recorded -
   * the injection itself is byte-for-byte the same request either way.
   */
  trace?: TraceRecorder | null;
}

export type { AgentTurn, PreflightTicket };

const IDENTITY_TAP = (response: Response): Response => response;
const HINT_PATTERN = /^[A-Za-z0-9._-]{1,64}$/;

export function passthrough(body: Json): AgentTurn {
  return { active: false, body, applied: null, tap: IDENTITY_TAP, preflight: null };
}

let lastErrorAt = 0;

/** At most one console line a minute: a broken table must not flood the log per request. */
function reportFailure(scope: string, error: unknown): void {
  const now = Date.now();
  if (now - lastErrorAt < 60_000) return;
  lastErrorAt = now;
  console.error(`[agent] ${scope} failed; request forwarded unchanged:`, error instanceof Error ? error.message : error);
}

export function readConversationHint(request: Request): string | null {
  const raw = request.headers.get('x-aragon-conversation')?.trim() ?? '';
  return HINT_PATTERN.test(raw) ? raw : null;
}

function reviewLineOf(entry: PendingReview): ReviewLine {
  return { text: entry.text, turn: entry.turn, label: entry.fastLabel };
}

function commandNotice(result: ReturnType<typeof saveMemoryCommand>): string | null {
  if (result.status === 'saved') {
    return `The gateway saved the text after the command to the user's memory as ${result.id}. Confirm in one short sentence.`;
  }
  return result.status === 'secret' ? 'The text looked like a secret and was not saved.' : null;
}

function runMemoryCommand(plan: AgentPlan, conv: NeutralConversation, config: AgentConfig): string | null {
  if (!plan.features.memory || !config.memory.explicitCommands) return null;
  if (!getPrefs(plan.userId).explicitCommands) return null;
  const text = detectMemoryCommand(conv);
  if (!text) return null;
  const result = saveMemoryCommand(plan.userId, plan.keyId, text, { perUserCap: config.memory.perUserCap });
  bookkeeping().push({
    kind: 'run',
    run: {
      userId: plan.userId,
      apiKeyId: plan.keyId,
      modelId: plan.modelKey,
      kind: 'command',
      status: result.status === 'saved' ? 'ok' : 'failed',
      reason: result.status === 'secret' ? 'AGENT_SECRET_DETECTED' : null,
      detail: result.status === 'saved' ? { memoryId: result.id, reused: result.reused } : {},
    },
  });
  return commandNotice(result);
}

/** Take the pending review for this conversation, recording why a stale one was dropped. */
function takeReview(plan: AgentPlan, convKey: string | null, conv: NeutralConversation): PendingReview | null {
  if (!plan.features.reflection || !convKey) return null;
  const taken = pendingReviews().take(convKey, conv);
  if ('entry' in taken) return taken.entry;
  if (taken.dropped !== 'none') {
    bookkeeping().push({
      kind: 'run',
      run: {
        userId: plan.userId,
        apiKeyId: plan.keyId,
        modelId: plan.modelKey,
        kind: 'reflection',
        status: 'dropped',
        reason: taken.dropped,
        conversationKey: convKey,
      },
    });
  }
  return null;
}

/** Needs taken off the store for this request, with what is needed to put them back. */
interface TakenNeeds {
  entry: NeedEntry;
  expiresAt: number;
}

/** What this request consumed: it goes back if the request never reached the model. */
interface Parked {
  review: PendingReview | null;
  needs: TakenNeeds | null;
  /** The graph node this request consumed; put back if the request never reached the model. */
  graph: PendingGraph | null;
}

/**
 * Take the parked needs of this conversation. They do not depend on the reflection feature. A
 * need whose conversation moved on is dropped and counted, never silent: either the history was
 * rewritten or expired, or a newer task has replaced the one the triage answered (CA2-INV-11).
 */
function takeNeeds(plan: AgentPlan, convKey: string | null, conv: NeutralConversation): TakenNeeds | null {
  if (!plan.capability || !convKey) return null;
  const taken = needStore().take(convKey, conv);
  if (!('entry' in taken)) {
    if (taken.dropped !== 'none') skipCounters().record('intake_stale');
    return null;
  }
  const { arrivalHash } = taken.entry;
  if (arrivalHash !== null && arrivalHash !== capabilityStates().get(convKey).arrival?.hash) {
    skipCounters().record('intake_stale');
    return null;
  }
  return taken;
}

/** What one injection carried: counts only, so nothing identifying reaches headers or logs. */
export interface AppliedCounts {
  review: boolean;
  genes: number;
  memories: number;
  guidance: number;
  /** Capability cards, reminders or pointers placed (absent reads as 0). */
  capabilities?: number;
  /** Skill cards placed (absent reads as 0, spec SK 5.3). */
  skills?: number;
  /** Graph run injected (0 or 1, spec GW 2.5): the `w1` segment of the applied code. */
  graph?: number;
}

/** `r1o2c1g3m1`: reflection, guidance, capability, gene and memory counts, zero segments omitted. */
export function appliedCode(counts: AppliedCounts): string | null {
  const { review, genes, memories, guidance } = counts;
  const capabilities = counts.capabilities ?? 0;
  const skills = counts.skills ?? 0;
  const graph = counts.graph ?? 0;
  // Order is fixed by spec GW P1-4: `w1` sits between `c` and `s`, so the eight older
  // combinations keep their relative order and `r1w1s2g1` stays a legal example.
  const code = [
    review ? 'r1' : '',
    guidance > 0 ? `o${guidance}` : '',
    capabilities > 0 ? `c${capabilities}` : '',
    graph > 0 ? `w${graph}` : '',
    skills > 0 ? `s${skills}` : '',
    genes > 0 ? `g${genes}` : '',
    memories > 0 ? `m${memories}` : '',
  ].join('');
  return code.length > 0 ? code : null;
}

function waitSegment(waitedMs: number): string {
  return `wait=${Math.max(0, Math.round(waitedMs))}`;
}

/**
 * `reflection; guidance=1; capability=1; triage=hit; gene=2; memory=3`: counts and one of five
 * enumerated triage words, never ids or content.
 */
export function headerValue(
  counts: AppliedCounts,
  waitedMs: number | null = null,
  triage: TriageOutcome | null = null,
): string | null {
  const capabilities = counts.capabilities ?? 0;
  const parts = [
    counts.review ? 'reflection' : '',
    counts.guidance > 0 ? `guidance=${counts.guidance}` : '',
    capabilities > 0 ? `capability=${capabilities}` : '',
    (counts.skills ?? 0) > 0 ? `skill=${counts.skills}` : '',
    (counts.graph ?? 0) > 0 ? `graph=${counts.graph}` : '',
    triage === null ? '' : `triage=${triage}`,
    counts.genes > 0 ? `gene=${counts.genes}` : '',
    counts.memories > 0 ? `memory=${counts.memories}` : '',
    waitedMs === null ? '' : waitSegment(waitedMs),
  ];
  const value = parts.filter(Boolean).join('; ');
  return value.length > 0 ? value : null;
}

interface InjectionOutcome {
  body: Json;
  applied: string | null;
  header: string | null;
  /** What was placed, so the header can be built once the triage and the wait are known. */
  counts: AppliedCounts | null;
  /** The envelope really went into the body (a notice-only envelope has no `applied` code). */
  injected: boolean;
  /** The review that rode along; it counts as delivered only once the upstream answered 2xx. */
  reviewRunId: string | null;
  /** The workflow run this turn carried, so the end of the turn can advance it. */
  graph: { runId: string; workflowId: string } | null;
}

const NOT_INJECTED = {
  applied: null,
  header: null,
  counts: null,
  injected: false,
  reviewRunId: null,
  graph: null,
} as const;
const NO_COUNTS: AppliedCounts = { review: false, genes: 0, memories: 0, guidance: 0 };

/** Put what was taken back for the next request; a preflight review was already spent. */
function parkAgain(parked: Parked): void {
  const { review, needs, graph } = parked;
  if (review && !review.ephemeral) pendingReviews().restore(review);
  if (needs) needStore().restore(needs.entry, needs.expiresAt);
  if (graph) pendingGraphs().restore(graph);
}

/**
 * The node this request executes, or `null`.
 *
 * A parked node is only usable while its run is still live and its graph still exists. Both
 * are re-read here rather than trusted: the member may have deleted the graph, or the client
 * may have abandoned the run, between the two turns.
 */
function graphCandidateOf(parts: TurnParts, parked: PendingGraph | null): GraphCandidate | null {
  const { plan } = parts;
  if (!plan.graph || !parked) return null;
  try {
    const run = getRun(parked.runId);
    if (!run || run.status !== 'active') return null;
    const workflow = getWorkflowById(parked.workflowId);
    if (!workflow) return null;
    return {
      definition: workflow.definition,
      workflowTitle: workflow.name,
      nodeId: run.currentNodeId,
      runId: run.id,
      stepIndex: run.stepsDone + 1,
      stepTotal: Math.max(1, workflow.definition.nodes.length),
      workflowId: parked.workflowId,
      scope: workflow.scope === 'platform' ? 'platform' : 'user',
    };
  } catch (error) {
    reportFailure('graph', error);
    skipCounters().record('graph_error');
    return null;
  }
}

/**
 * Take the parked node for this conversation (spec GW 2.7.1, the stale check).
 *
 * A node whose `arrivalHash` no longer matches means the history was rewritten between the two
 * turns: the workflow the user was in is gone, so its run is converged with
 * `end_reason='stale'` instead of being injected into a task it does not describe.
 */
function takeGraphPending(parts: TurnParts): PendingGraph | null {
  const { plan, convKey } = parts;
  if (!plan.graph || !convKey) return null;
  const arrivalHash = capabilityStates().get(convKey).arrival?.hash ?? null;
  const taken = pendingGraphs().take(convKey, arrivalHash);
  if ('entry' in taken) return taken.entry;
  if (taken.dropped === 'arrival_mismatch') {
    skipCounters().record('graph_stale');
    abandonStale(convKey);
  }
  return null;
}

/** A stale park converges its run: leaving it `active` is what blocks the graph forever. */
function abandonStale(convKey: string): void {
  const parked = pendingGraphs().take(convKey, null);
  if (!('entry' in parked)) return;
  try {
    const run = getRun(parked.entry.runId);
    if (!run) return;
    closeRun({ run, status: 'abandoned', reason: 'stale', event: 'abandoned' });
  } catch (error) {
    reportFailure('graph', error);
  }
}

/** Capability awareness plans on its own try/catch: losing a card must not cost the rest. */
function planCapability(parts: TurnParts, parked: Parked, extra: TurnExtra): CapabilityOutcome {
  const { input, plan, conv, config, convKey } = parts;
  if (!plan.capability) return NO_CAPABILITY;
  const needs = new Map([...(parked.needs?.entry.needs ?? []), ...(extra.needs ?? [])]);
  const note = extra.note ?? parked.needs?.entry.note ?? null;
  try {
    return planCapabilityHints({
      plan,
      conv,
      config,
      request: input.request,
      convKey,
      needs,
      note,
      triage: extra.triage ?? null,
    });
  } catch (error) {
    reportFailure('capability', error);
    skipCounters().record('inject_error');
    return NO_CAPABILITY;
  }
}

function inject(parts: TurnParts, parked: Parked, extra: TurnExtra): InjectionOutcome {
  const { input, plan, conv, config } = parts;
  const { review } = parked;
  const notice = runMemoryCommand(plan, conv, config);
  const outcome = planCapability(parts, parked, extra);
  const graph = extra.graph ?? graphCandidateOf(parts, parked.graph);
  const assembly = assembleInjection({
    plan,
    conv,
    config,
    review: review ? reviewLineOf(review) : null,
    capability: outcome.plan,
    skillPromoted: parts.skillPromoted,
    graph,
    notice,
  });
  const { text, plan: budget } = assembly.composition;
  const none: InjectionOutcome = { ...NOT_INJECTED, body: input.body };
  recordUnmet(plan, outcome);
  if (text === null) {
    parkAgain(parked);
    return none;
  }
  const placed = injectEnvelope(input.protocol, input.body, text, plan.placement);
  if (!placed.ok) {
    recordSkip(placed.reason === 'no_user_tail' ? 'no_user_tail' : 'already_injected', plan);
    parkAgain(parked);
    return none;
  }
  const counts: AppliedCounts = {
    review: budget.review,
    genes: budget.genes.length,
    memories: budget.memories.length,
    guidance: budget.guidance.length,
    capabilities: budget.capability.length > 0 ? 1 : 0,
    skills: budget.skill.length,
    graph: budget.graph.length > 0 ? 1 : 0,
  };
  recordInjection(plan, assembly, {
    budget,
    capability: outcome.plan,
    trace: input.trace ?? null,
    applied: appliedCode(counts),
    placement: plan.placement,
    partial: assembly.partial,
    names: injectionNames(assembly),
  });
  if (graph && budget.graph.length === 0) {
    // Triggered but not placed: the budget threw the segment away. That is a number an
    // administrator has to be able to see, so it is both counted and aggregated.
    skipCounters().record('graph_budget');
    bumpGraphUsage({ workflowId: graph.workflowId, source: graph.scope, counter: 'unmet' });
  }
  return {
    body: placed.body,
    applied: appliedCode(counts),
    header: headerValue(counts),
    counts,
    injected: true,
    reviewRunId: budget.review && review ? review.runId : null,
    graph: budget.graph.length > 0 && graph ? { runId: graph.runId, workflowId: graph.workflowId } : null,
  };
}

/** Wanted but not usable: the administrator's "restock" signal (spec CA 5.12). */
function recordUnmet(plan: AgentPlan, outcome: CapabilityOutcome): void {
  for (const hit of outcome.unmet) {
    bookkeeping().push({
      kind: 'capability',
      day: utcDay(),
      capability: hit.id,
      source: hit.source,
      hints: 0,
      unmet: 1,
    });
  }
}

interface Placed {
  budget: BudgetPlan;
  capability: CapabilityPlan | null;
  /** C-TRACE: the request's collector; absent = no forensics for this request. */
  trace?: TraceRecorder | null;
  /** The `x-aragon-agent` code (`r1g2m3`), stamped on the injection span. */
  applied?: string | null;
  /** Where the envelope was placed; `tail` appends, `system` merges into the system prompt. */
  placement: 'tail' | 'system';
  /** True when retrieval was partial (a shard was unavailable); surfaced, never hidden. */
  partial?: boolean;
  /** Entity id -> display name, because the budget plan keeps ids and units only (AC-5). */
  names?: Readonly<Record<string, string>>;
}

/**
 * Display names for everything the injection could place.
 *
 * `BudgetPlan` deliberately stores ids, units and scores - it is a ledger, not a view - so the
 * names come from the assembled candidates and travel with the span's detail. Without them the
 * RSI panel could only ever show opaque ids, and AC-5 asks for a name per item.
 */
function injectionNames(assembly: Assembly): Record<string, string> {
  const names: Record<string, string> = {};
  for (const entry of assembly.genes) names[entry.gene.id] = entry.gene.name;
  for (const note of assembly.pinned) names[note.id] = note.title;
  for (const entry of assembly.related) names[entry.memory.id] = entry.memory.title;
  for (const entry of assembly.guidance) names[entry.id] = entry.title;
  for (const entry of assembly.skills) names[entry.id] = entry.name;
  return names;
}

/** The activity-row detail of a placed capability block: ids, sources, mode, units. Never text. */
function capabilityDetail(placed: Placed): Record<string, unknown> | null {
  const { budget, capability } = placed;
  if (!capability || budget.capability.length === 0) return null;
  const ids = budget.capability.map((entry) => entry.id);
  const sources = capability.ids.flatMap((id, index) => (ids.includes(id) ? [capability.sources[index]] : []));
  const units = budget.capability.reduce((sum, entry) => sum + entry.units, 0);
  const reactsTo = capability.reactsTo ? { reactsTo: capability.reactsTo } : {};
  return { ids, sources, mode: capability.mode, units, ...reactsTo };
}

/**
 * One aggregate increment per placed card, and one per card the budget dropped (spec R2 §4.4).
 *
 * `unmet` used to be hardcoded to 0, so the console's headline "nothing went unmet" was
 * arithmetically unable to move. Its new meaning is "the selector picked this card but the
 * budget could not fit it", which is exactly what `allocateSkills` pushes into `plan.degraded`.
 * A card lands in one of the two lists, never both, so nothing is counted twice.
 */
function recordSkillHints(
  placed: readonly { id: string; units: number }[],
  degraded: readonly { id: string; kind: string; reason: string }[],
): void {
  for (const entry of placed) {
    bookkeeping().push({
      kind: 'skill',
      day: utcDay(),
      skillId: entry.id,
      source: 'card',
      hints: 1,
      fetched: 0,
      unmet: 0,
    });
  }
  for (const drop of degraded) {
    if (drop.kind !== 'skill') continue;
    bookkeeping().push({
      kind: 'skill',
      day: utcDay(),
      skillId: drop.id,
      source: 'budget',
      hints: 0,
      fetched: 0,
      unmet: 1,
    });
  }
}

/** One aggregate increment per placed capability (spec CA 5.12); buffered, never a sync write. */
function recordHints(detail: Record<string, unknown> | null): void {
  if (!detail) return;
  const ids = detail.ids as CapabilityId[];
  const sources = detail.sources as CapabilityPlan['sources'];
  ids.forEach((capability, index) => {
    const source = sources[index];
    if (!source) return;
    bookkeeping().push({ kind: 'capability', day: utcDay(), capability, source, hints: 1, unmet: 0 });
  });
}

function recordInjection(plan: AgentPlan, assembly: Assembly, placed: Placed): number | null {
  const { budget } = placed;
  // C-TRACE: the real injected text plus its budget plan (spec §5.4 / §5.2 row 6). The
  // evidence and the activity row below are built from the same `budget`, so their numbers
  // can never disagree. The returned seq is the activity row's anchor into that trace.
  const traceSeq = recordInjectionTrace(placed.trace, {
    composition: assembly.composition,
    budget,
    placement: placed.placement,
    applied: placed.applied ?? null,
    capabilityPlan: placed.capability ?? null,
    partial: placed.partial,
    names: placed.names,
  });
  const capability = capabilityDetail(placed);
  recordHints(capability);
  bookkeeping().push({
    kind: 'served',
    userId: plan.userId,
    geneIds: budget.genes.map((gene) => gene.id),
    memoryIds: budget.memories.map((memory) => memory.id),
    guidanceIds: budget.guidance.map((entry) => entry.id),
    skillIds: budget.skill.map((entry) => entry.id),
    at: Date.now(),
  });
  recordSkillHints(budget.skill, budget.degraded);
  const titles = new Map(assembly.guidance.map((entry) => [entry.id, entry.title]));
  bookkeeping().push({
    kind: 'run',
    run: {
      userId: plan.userId,
      apiKeyId: plan.keyId,
      modelId: plan.modelKey,
      kind: 'inject',
      status: 'ok',
      conversationKey: null,
      // Spec §6.2: the activity row points back at the evidence it produced. No foreign key -
      // the trace may be pruned before the row is, and vice versa.
      traceId: placed.trace?.traceId ?? null,
      traceSeq,
      detail: {
        genes: budget.genes,
        memories: budget.memories,
        review: budget.review,
        ...(budget.guidance.length > 0
          ? {
              guidance: budget.guidance.map((entry) => ({
                id: entry.id,
                title: (titles.get(entry.id) ?? '').slice(0, 120),
                always: entry.always,
              })),
            }
          : {}),
          ...(capability ? { capability } : {}),
          ...(budget.skill.length > 0
            ? {
                skills: {
                  ids: budget.skill.map((entry) => entry.id),
                  units: budget.skill.reduce((sum, entry) => sum + entry.units, 0),
                  forms: budget.skill.map((entry) => entry.form),
                },
              }
            : {}),
          degraded: budget.degraded,
        units: budget.units,
        partial: assembly.partial,
      },
    },
  });
  return traceSeq;
}

/** The advice reached the model only if the upstream accepted the request (spec P3-8, RV3-4). */
function markDelivered(plan: AgentPlan, outcome: InjectionOutcome): void {
  if (!outcome.reviewRunId) return;
  bookkeeping().push({ kind: 'delivered', userId: plan.userId, runId: outcome.reviewRunId });
}

function buildTurn(parts: TurnParts, parked: Parked, outcome: InjectionOutcome): AgentTurn {
  const { input, plan, conv, convKey } = parts;
  const config = loadAgentConfig();
  // Read once, at finish time: the arrival of *this* request is the anchor the parked decision
  // of the next one is judged against (spec GW 2.7.1).
  const arrivalHash = convKey ? capabilityStates().get(convKey).arrival?.hash ?? null : null;
  return {
    active: true,
    body: outcome.body,
    applied: outcome.applied,
    preflight: null,
    tap(response, stream) {
      const wrapped = tapResponse(
        response,
        { protocol: input.protocol, stream, applied: outcome.header },
        (turnOutcome) => {
          try {
            // C-TRACE: the parsed answer is the response evidence (spec §5.2 RV-06). It is
            // recorded here because `tap` is the only place that ever sees a `TurnOutcome`,
            // and it is one no-op call when this request was not captured.
            recordResponseOutcome(input.trace ?? null, turnOutcome);
            // The parsed answer was the last piece: release the parked flush (spec defect D-1).
            input.trace?.seal();
            const failedStatus = turnOutcome.status < 200 || turnOutcome.status >= 300;
            if (failedStatus) parkAgain(parked);
            else markDelivered(plan, outcome);
            observeInjection(plan, outcome.injected, turnOutcome.status);
            finishAgentTurn({
            plan,
            conv,
            convKey,
            outcome: turnOutcome,
            config,
            graph: outcome.graph,
            graphPromoted: parts.graphPromoted,
            arrivalHash,
          });
          } catch (error) {
            reportFailure('finish', error);
          }
        },
      );
      return wrapped;
    },
  };
}

interface TurnParts {
  input: BeginInput;
  plan: AgentPlan;
  conv: NeutralConversation;
  config: AgentConfig;
  convKey: string | null;
  /** Needs this request consumed from the store (preflight adds its own through `compose`). */
  needs: TakenNeeds | null;
  /** `x-aragon-skills: a,b`: ordering only, never a gate exemption (spec SK 7.6). */
  skillPromoted: readonly string[];
  /** `x-aragon-graph: a,b`: the same rule for workflows (spec GW 6.5). */
  graphPromoted: readonly string[];
}

const NO_EXTRA: TurnExtra = {};

/** The answer of a triage that came after its own request: it rides the next one (`triage=late`). */
function carriedLateTriage(parked: Parked): boolean {
  return [...(parked.needs?.entry.needs.values() ?? [])].includes('intake');
}

/**
 * Inject (fail-open) and wrap the result in a turn; `waitedMs` is set by a waiting stage only
 * (preflight or triage), and `extra` carries what that stage learned.
 */
function composeTurn(
  parts: TurnParts,
  review: PendingReview | null,
  waitedMs: number | null,
  extra: TurnExtra = NO_EXTRA,
  graph: PendingGraph | null = null,
): AgentTurn {
  const parked: Parked = { review, needs: parts.needs, graph };
  let outcome: InjectionOutcome = { ...NOT_INJECTED, body: parts.input.body };
  try {
    outcome = inject(parts, parked, extra);
  } catch (error) {
    reportFailure('inject', error);
    recordSkip('inject_error', parts.plan);
    parkAgain(parked);
  }
  const triage = extra.triage ?? (carriedLateTriage(parked) && outcome.injected ? 'late' : null);
  if (waitedMs !== null || triage !== null) {
    const header = headerValue(outcome.counts ?? NO_COUNTS, waitedMs, triage);
    outcome = { ...outcome, header };
  }
  return buildTurn(parts, parked, outcome);
}

function preflightDeps(parts: TurnParts): PreflightDeps {
  return {
    compose: (review, waitedMs, needs) => composeTurn(parts, review, waitedMs, { needs }),
    passthrough: () => {
      parkAgain({ review: null, needs: parts.needs, graph: null });
      return passthrough(parts.input.body);
    },
  };
}

/** What the triage ticket may do with this request; an abort puts back the review it holds. */
function intakeDeps(parts: TurnParts, review: PendingReview | null): IntakeTurnDeps {
  return {
    compose: (held, waitedMs, extra) => composeTurn(parts, held, waitedMs, extra),
    passthrough: () => {
      parkAgain({ review, needs: parts.needs, graph: null });
      return passthrough(parts.input.body);
    },
  };
}

/**
 * The only entry point the relay calls (spec 5.1): decide, retrieve, compose and place the
 * injection. Never throws; any failure forwards the request unchanged. When the answer is
 * `PASSTHROUGH` (`active: false`) the body is the caller's own object, no tap is installed and
 * nothing was read beyond the plan: that is invariant I-1, "all off means exactly as before".
 */
export function beginAgentTurn(input: BeginInput): AgentTurn {
  try {
    const config = loadAgentConfig();
    const modelKey = typeof input.body.model === 'string' ? input.body.model : '';
    if (!input.apiKeyId || modelKey.length === 0) {
      const reason: SkipReason = input.ownerUserId ? 'model_not_enabled' : 'no_subject';
      if (config.enabled) skipCounters().record(reason);
      return passthrough(input.body);
    }
    const headerOff = input.request.headers.get(AGENT_HEADER)?.trim().toLowerCase() === 'off';
    const capabilityHeaderOff =
      input.request.headers.get(AGENT_CAPABILITY_HEADER)?.trim().toLowerCase() === 'off';
    // One parse for both meanings of `x-aragon-skills`: `off` and the promotion slugs. Reading
    // it twice is how the two rules drift apart (spec SK P2-4: `off` is judged first).
    const skillHeader = readSkillHeader(input.request);
    // One parse for both meanings of `x-aragon-graph`: `off` and the promotion slugs.
    const graphHeader = readGraphHeader(input.request);
    const planned = resolveAgentPlan(
      {
        keyId: input.apiKeyId,
        ownerUserId: input.ownerUserId,
        modelKey,
        headerOff,
        capabilityHeaderOff,
        skillHeaderOff: skillHeader.off,
        graphHeaderOff: graphHeader.off,
      },
      config,
    );
    if (!planned.ok) {
      skipCounters().record(planned.reason);
      return passthrough(input.body);
    }
    const conv = parseConversation(input.protocol, input.body);
    if (!conv) {
      recordSkip('no_conversation', null);
      return passthrough(input.body);
    }
    const convKey = conversationKey(input.apiKeyId, conv, input.conversationHint);
    const { plan, arm } = assignArm(planned.plan, config, convKey);
    recordEffect(plan, conv, arm);
    if (arm === 'holdout' && !hasWorkLeft(plan)) return passthrough(input.body);
    // The arrival is written before the parked needs are taken: a need triaged for the previous
    // task must be judged stale against this one.
    const arrival = noteTaskArrival({ plan, conv, convKey, config });
    const parts: TurnParts = {
      input,
      plan,
      conv,
      config,
      convKey,
      needs: takeNeeds(plan, convKey, conv),
      skillPromoted: plan.skill ? skillHeader.slugs : [],
      graphPromoted: plan.graph ? graphHeader.slugs : [],
    };
    // The parked node is taken after the arrival is written, so a decision taken for the
    // previous task is judged stale against this one (spec GW 2.7.1).
    const graphParked = takeGraphPending(parts);
    // Preflight reviews in the request itself; a review parked by an earlier mode is left to
    // expire rather than consumed and overwritten.
    const isPreflight = plan.reflection.mode === 'preflight';
    const review = isPreflight ? null : takeReview(plan, convKey, conv);
    const intake = arrival
      ? planIntakeTicket({ plan, conv, convKey, config, arrival }, { review, deps: intakeDeps(parts, review) })
      : {};
    if (intake.ticket) return { ...passthrough(input.body), active: true, preflight: intake.ticket };
    if (isPreflight) {
      const ticket = planPreflightTicket({ plan, conv, convKey, config }, preflightDeps(parts));
      if (ticket) return { ...passthrough(input.body), active: true, preflight: ticket };
    }
    return composeTurn(parts, review, null, intake.extra, graphParked);
  } catch (error) {
    reportFailure('plan', error);
    skipCounters().record('plan_error');
    return passthrough(input.body);
  }
}

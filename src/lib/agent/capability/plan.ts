import type { AgentConfig } from '@/lib/agent/config';
import {
  listUsableCapabilities,
  type CapabilityView,
} from '@/lib/agent/capability/availability';
import { CAPABILITY_HINTS } from '@/lib/agent/capability/catalog';
import {
  cardHead,
  compactCard,
  continueBlock,
  escalatedHead,
  formatUntil,
  fullCard,
  pointerBlock,
  reminderHead,
  retryLine,
  terminalBlock,
  waitLine,
  type CardContext,
} from '@/lib/agent/capability/card';
import { classifyMediaFailure, type MediaFailure } from '@/lib/agent/capability/failure';
import {
  classifyExecutor,
  recordExecutorClass,
  unclassifiedTools,
} from '@/lib/agent/capability/executors';
import { detectIntent } from '@/lib/agent/capability/intent';
import { planCapabilityMenu } from '@/lib/agent/capability/menu';
import type { NeedSource } from '@/lib/agent/capability/needs';
import { resolveOrigin } from '@/lib/agent/capability/origin';
import { shellFlavorOf } from '@/lib/agent/capability/shell';
import {
  capabilityStates,
  type CapabilityState,
  type TaskLedger,
} from '@/lib/agent/capability/state';
import {
  NO_CAPABILITY,
  type CapabilityOutcome,
  type CapabilityPlan,
  type CapabilitySource,
  type UnmetHit,
} from '@/lib/agent/capability/types';
import { calledSince } from '@/lib/agent/capability/usage-trace';
import { skipCounters } from '@/lib/agent/counters';
import {
  CAPABILITY_CARD_VERSION,
  CAPABILITY_CARD_VERSION_DIRECTIVE,
  CAPABILITY_LIMITS,
} from '@/lib/agent/limits';
import type { TriageOutcome } from '@/lib/agent/turn-types';
import type { AgentPlan, NeutralConversation, SkipReason } from '@/lib/agent/types';
import { mintCapabilityPass } from '@/lib/media/pass';
import type { CapabilityId, MediaFailureCode } from '@/lib/media/types';

/** What the member sees in the preview instead of a real, signed pass (spec CA 5.8). */
export const PREVIEW_PASS = 'arp1.preview';

export interface PlanHintsInput {
  plan: AgentPlan;
  conv: NeutralConversation;
  config: AgentConfig;
  request: Request;
  /** Conversation key; without one nothing is remembered between requests. */
  convKey: string | null;
  /** Needs the fast model, the triage or the gap detector parked for this request. */
  needs: ReadonlyMap<CapabilityId, NeedSource> | null;
  /** The triage sentence (already sanitized) that goes with the needs; shown on directive cards. */
  note?: string | null;
  /** This request's triage outcome (round 3): only the arrival menu reads it. */
  triage?: TriageOutcome | null;
  /** Preview: placeholder pass, nothing remembered, nothing counted. */
  preview?: boolean;
  now?: number;
}

const ASSET_MARK = '/api/v1/media/assets/';
const SUCCEEDED_MARK = '"status":"succeeded"';
const FAILED_MARK = '"status":"failed"';

/** One sentence that tells the Agent a `recover` action is why the pass it saw has changed. */
const PASS_EXPIRED_LINE = 'The previous pass expired; this one is new.';

function count(input: PlanHintsInput, reason: SkipReason): void {
  if (!input.preview) skipCounters().record(reason);
}

/** Which capabilities this request asks for, and why: the lexicon first, then parked needs. */
function collectWants(input: PlanHintsInput): Map<CapabilityId, CapabilitySource> {
  const { config, conv } = input;
  const wants = new Map<CapabilityId, CapabilitySource>();
  const { sources, exclude, maxCards } = config.capability;
  if (sources.lexicon) {
    for (const hit of detectIntent(conv)) wants.set(hit.id, 'lexicon');
  }
  for (const [id, source] of input.needs ?? []) {
    if (sources[source] && !wants.has(id)) wants.set(id, source);
  }
  for (const id of [...wants.keys()]) if (exclude.includes(id)) wants.delete(id);
  return new Map([...wants].slice(0, maxCards));
}

/**
 * Did the Agent already call this capability? The parse-time trace is read first because `arg` is
 * clipped to 120 characters, which a command carrying a 168-character pass pushes the endpoint
 * past (spec CA2 D-CA2-10); a fixture without the trace still falls back to `arg`. `confirm` is
 * the optional second opinion from `request_logs` (spec CG 4.6) and runs only when the history
 * says "not called", so a compacted history is not mistaken for an unused capability.
 */
function usedInHistory(
  conv: NeutralConversation,
  id: CapabilityId,
  confirm?: (id: CapabilityId) => boolean,
): boolean {
  const fragment = CAPABILITY_HINTS[id].pathFragment;
  const seen = conv.messages.some((message) =>
    message.toolCalls.some((call) => call.media?.includes(id) || call.arg.includes(fragment)),
  );
  if (seen) return true;
  return confirm ? confirm(id) : false;
}

/** Directive (`cap-v2`) wording is on whenever the triage feature is on, even for a lexicon-only card. */
function isDirective(input: PlanHintsInput): boolean {
  const { intake, sources } = input.config.capability;
  return intake.enabled && sources.intake;
}

function lastToolPreviews(conv: NeutralConversation): string[] {
  for (let index = conv.messages.length - 1; index >= 0; index -= 1) {
    const message = conv.messages[index];
    if (message && message.toolResults.length > 0) return message.toolResults.map((r) => r.preview);
  }
  return [];
}

/** Resolve the printed values; `null` when no valid origin exists (then there is no card). */
function cardContext(input: PlanHintsInput, ids: readonly CapabilityId[]): CardContext | null {
  const { config, plan, request, now = Date.now() } = input;
  const origin = resolveOrigin({ publicOrigin: config.capability.publicOrigin, request });
  if (!origin) {
    count(input, 'capability_no_origin');
    return null;
  }
  const ttlSec = config.capability.pass.ttlSec;
  const until = formatUntil(now + ttlSec * 1000);
  const shell = shellFlavorOf(input.conv.toolNames);
  if (!config.capability.pass.enabled) return { origin, pass: null, until, shell };
  if (input.preview) return { origin, pass: PREVIEW_PASS, until, shell };
  try {
    const pass = mintCapabilityPass({ keyId: plan.keyId, capabilities: ids, ttlSec, now });
    return { origin, pass, until, shell };
  } catch (error) {
    count(input, 'capability_pass_failed');
    console.error('[agent] unable to mint a capability pass:', error instanceof Error ? error.message : error);
    return { origin, pass: null, until, shell };
  }
}

/**
 * What a pointer-shaped answer needs: the origin only (spec CG 4.5). The terminal block tells the
 * Agent to stop calling, so minting a pass for it would be a credential nobody may use.
 */
function pointerContext(input: PlanHintsInput): CardContext | null {
  const { config, request, now = Date.now() } = input;
  const origin = resolveOrigin({ publicOrigin: config.capability.publicOrigin, request });
  if (!origin) {
    count(input, 'capability_no_origin');
    return null;
  }
  return { origin, pass: null, until: formatUntil(now), shell: shellFlavorOf(input.conv.toolNames) };
}

/** `null` when availability could not be read: a database error means "no card" (CA-INV-2). */
function usableViews(input: PlanHintsInput): CapabilityView[] | null {
  try {
    return listUsableCapabilities(input.plan, input.now);
  } catch (error) {
    skipCounters().record('inject_error');
    console.error('[agent] capability availability failed:', error instanceof Error ? error.message : error);
    return null;
  }
}

function remember(input: PlanHintsInput, plan: CapabilityPlan): void {
  const { convKey, conv, config, preview } = input;
  if (preview || !convKey) return;
  const now = input.now ?? Date.now();
  const store = capabilityStates();
  const state = store.get(convKey, now);
  const turn = conv.assistantTurns + 1;
  const shown = { ...state.shown };
  for (const id of plan.ids) shown[id] = { atMs: now, turn };
  const sticky = stickyOf(plan, { conv, config, turn });
  const task = plan.mode === 'card' ? ledgerOf(input, plan, state, turn) : state.task;
  store.update(convKey, { shown, sticky: plan.mode === 'card' ? sticky : state.sticky, task }, now);
}

/**
 * Re-open the same task's ledger without spending its counters (spec CG `P1-9`): an escalation
 * re-displays the card, which must not reset `reminders`, `waits` or `escalations`. Only the
 * labels of the task (`ids` / `note` / `source`) are refreshed.
 */
function carryLedger(
  prev: TaskLedger,
  next: { ids: CapabilityId[]; note: string | null; source: CapabilitySource },
): TaskLedger {
  return {
    hash: prev.hash,
    startedTurn: prev.startedTurn,
    ids: [...next.ids],
    note: next.note,
    source: next.source,
    reminders: prev.reminders,
    lastReminderTurn: prev.lastReminderTurn,
    escalations: prev.escalations,
    waits: prev.waits,
    retries: prev.retries,
    retriedResultIds: [...prev.retriedResultIds],
    terminal: prev.terminal,
    lastError: prev.lastError,
    mutedUntilTurn: prev.mutedUntilTurn,
  };
}

/**
 * The task ledger opens with the card (spec CA2 15.4.7): it remembers which capabilities the
 * task needs so a later request can re-send the call shape if the Agent still has not used them.
 * Its hash is the latest arrival, so a mid-task card from the reviewer hangs under the same task,
 * and a card of the same task keeps the failure counters it already spent (spec CG `P1-9`).
 */
function ledgerOf(
  input: PlanHintsInput,
  plan: CapabilityPlan,
  state: CapabilityState,
  turn: number,
): CapabilityState['task'] {
  if (!input.config.capability.intake.followThrough) return state.task;
  const next = { ids: [...plan.ids], note: input.note ?? null, source: plan.sources[0] ?? 'lexicon' };
  const arrivalHash = state.arrival?.hash;
  // An absent arrival never matches: `'' === ''` would hang a new task under the previous ledger.
  if (state.task && arrivalHash !== undefined && state.task.hash === arrivalHash) {
    return carryLedger(state.task, next);
  }
  return {
    hash: arrivalHash ?? '',
    startedTurn: turn,
    ...next,
    reminders: 0,
    lastReminderTurn: turn,
    escalations: 0,
    waits: 0,
    retries: 0,
    retriedResultIds: [],
    terminal: false,
    lastError: null,
    mutedUntilTurn: 0,
  };
}

function stickyOf(
  plan: CapabilityPlan,
  context: { conv: NeutralConversation; config: AgentConfig; turn: number },
): CapabilityState['sticky'] {
  const { stickyTurns } = context.config.capability;
  if (stickyTurns === 0 || !context.conv.hasTools || plan.mode !== 'card') return null;
  const isAsync = plan.ids.some((id) => CAPABILITY_HINTS[id].isAsync);
  const span = isAsync ? Math.max(stickyTurns, CAPABILITY_LIMITS.asyncStickyTurns) : stickyTurns;
  return { ids: [...plan.ids], untilTurn: context.turn + span };
}

/**
 * A triage answer that only adds its sentence to a capability this task already received in full
 * (the lexicon card of the same request, sent before the answer was in) gets the compact card.
 */
function isShownForThisTask(input: PlanHintsInput, id: CapabilityId, source: CapabilitySource): boolean {
  if (source !== 'intake' || !input.convKey) return false;
  const now = input.now ?? Date.now();
  const state = capabilityStates().get(input.convKey, now);
  const shown = state.shown[id];
  const windowMs = input.config.capability.compactWithinSec * 1000;
  const arrivalTurn = state.arrival?.turn ?? Number.MAX_SAFE_INTEGER;
  return shown !== undefined && shown.turn >= arrivalTurn && now - shown.atMs <= windowMs;
}

function cardPlan(
  input: PlanHintsInput,
  wants: ReadonlyMap<CapabilityId, CapabilitySource>,
  parts: { context: CardContext; views: readonly CapabilityView[] },
): CapabilityPlan {
  const { context, views } = parts;
  const directive = isDirective(input);
  const items = [...wants].map(([id, source]) => {
    const compact = compactCard(id);
    const full = isShownForThisTask(input, id, source) ? compact : fullCard(id, views.find((view) => view.id === id));
    return { id, source, full, compact };
  });
  return {
    mode: 'card',
    head: cardHead(context, directive ? { note: input.note ?? null } : undefined),
    items,
    ids: items.map((item) => item.id),
    sources: items.map((item) => item.source),
    version: directive ? CAPABILITY_CARD_VERSION_DIRECTIVE : CAPABILITY_CARD_VERSION,
  };
}

function textPlan(
  mode: 'continue' | 'pointer',
  ids: readonly CapabilityId[],
  sources: readonly CapabilitySource[],
  text: string,
  version: CapabilityPlan['version'] = CAPABILITY_CARD_VERSION,
): CapabilityPlan {
  return { mode, head: text, items: [], ids: [...ids], sources: [...sources], version };
}

/** A repeat within the window is only worth a reminder if the Agent already used the capability. */
function isRepeat(input: PlanHintsInput, wants: ReadonlyMap<CapabilityId, CapabilitySource>): boolean {
  if (!input.convKey || wants.size === 0) return false;
  const now = input.now ?? Date.now();
  const state = capabilityStates().get(input.convKey, now);
  const windowMs = input.config.capability.compactWithinSec * 1000;
  return [...wants].every(([id, source]) => {
    const shown = state.shown[id];
    // A request the user just typed is a new ask: it always gets the full card (spec CA RV-4).
    return source !== 'lexicon' && shown !== undefined && now - shown.atMs <= windowMs &&
      usedInHistory(input.conv, id);
  });
}

function splitUnmet(
  wants: ReadonlyMap<CapabilityId, CapabilitySource>,
  views: readonly CapabilityView[],
): { usable: Map<CapabilityId, CapabilitySource>; unmet: UnmetHit[] } {
  const ready = new Set(views.map((view) => view.id));
  const usable = new Map<CapabilityId, CapabilitySource>();
  const unmet: UnmetHit[] = [];
  for (const [id, source] of wants) {
    if (ready.has(id)) usable.set(id, source);
    else unmet.push({ id, source });
  }
  return { usable, unmet };
}

function planForWants(
  input: PlanHintsInput,
  wants: ReadonlyMap<CapabilityId, CapabilitySource>,
): CapabilityOutcome {
  const views = usableViews(input);
  if (!views) return NO_CAPABILITY;
  const { usable, unmet } = splitUnmet(wants, views);
  unmet.forEach(() => count(input, 'capability_unmet'));
  if (usable.size === 0) return { plan: null, unmet };
  const executor = classifyExecutor(input.conv.toolNames);
  if (!input.preview) {
    unclassifiedTools().note(input.conv.toolNames);
    recordExecutorClass(executor);
  }
  const ids = [...usable.keys()];
  const context = cardContext(input, ids);
  if (!context) return { plan: null, unmet };
  const sources = [...usable.values()];
  if (executor === 'shell' || executor === 'script') {
    const plan = isRepeat(input, usable)
      ? textPlan('continue', ids, sources, continueBlock(ids, context))
      : cardPlan(input, usable, { context, views });
    remember(input, plan);
    return { plan, unmet };
  }
  count(input, 'capability_no_executor');
  if (!input.config.capability.studioPointer) return { plan: null, unmet };
  return { plan: textPlan('pointer', ids, sources, pointerBlock(ids, context)), unmet };
}

/** Ids whose task is over, judged from the previews of the last tool results. */
function finishedIds(conv: NeutralConversation, ids: readonly CapabilityId[]): Set<CapabilityId> {
  const previews = lastToolPreviews(conv).join('\n');
  const done = new Set<CapabilityId>();
  for (const id of ids) {
    const isAsync = CAPABILITY_HINTS[id].isAsync;
    const ended = isAsync
      ? previews.includes(SUCCEEDED_MARK) || previews.includes(FAILED_MARK)
      : previews.includes(ASSET_MARK) || previews.includes(SUCCEEDED_MARK);
    if (ended) done.add(id);
  }
  return done;
}

function reminderOf(
  input: PlanHintsInput,
  ids: readonly CapabilityId[],
  source: CapabilitySource,
): CapabilityOutcome {
  const views = usableViews(input);
  if (!views) return NO_CAPABILITY;
  const live = ids.filter((id) => views.some((view) => view.id === id));
  if (live.length === 0) return NO_CAPABILITY;
  const context = cardContext(input, live);
  if (!context) return NO_CAPABILITY;
  const sources = live.map(() => source);
  return { plan: textPlan('continue', live, sources, continueBlock(live, context)), unmet: [] };
}

/** The sticky ids still running at this turn, pruned of the ones whose task is over (store updated). */
function pruneSticky(input: PlanHintsInput, state: CapabilityState, turn: number): CapabilityId[] | null {
  const { conv, convKey } = input;
  if (!state.sticky || turn > state.sticky.untilTurn || !convKey) return null;
  const done = finishedIds(conv, state.sticky.ids);
  const ids = state.sticky.ids.filter((id) => !done.has(id));
  if (!input.preview) {
    capabilityStates().update(convKey, { sticky: ids.length > 0 ? { ...state.sticky, ids } : null }, input.now ?? Date.now());
  }
  return ids;
}

/** What the ledger still owes, and which of those the gateway proved were already called. */
interface LedgerDue {
  unused: CapabilityId[];
  confirmed: CapabilityId[];
}

/**
 * What the ledger still owes the Agent at this request, or `null` when nothing is due (spec CA2
 * 15.4.7). Read-only on purpose (spec CG `P1-11`): the caller writes the state, so a preview
 * request changes nothing. A `wait` action buys silence through `mutedUntilTurn` (spec CG 4.5).
 */
function dueLedger(
  input: PlanHintsInput,
  state: CapabilityState,
  turn: number,
  confirm?: (id: CapabilityId) => boolean,
): LedgerDue | null {
  const { task } = state;
  if (!task || !input.config.capability.intake.followThrough) return null;
  if (turn <= task.mutedUntilTurn) return null;
  // The card's own request is the first of the eager ones: reminders follow on requests 2 and 3.
  const age = turn - task.startedTurn;
  const isInSpan = age >= 0 && age <= CAPABILITY_LIMITS.ledgerSpanTurns;
  const isTurn =
    age < CAPABILITY_LIMITS.ledgerEagerTurns ||
    turn - task.lastReminderTurn >= CAPABILITY_LIMITS.ledgerSpacingTurns;
  if (!isInSpan || !isTurn || task.reminders >= CAPABILITY_LIMITS.ledgerReminderMax) return null;
  const unused: CapabilityId[] = [];
  const confirmed: CapabilityId[] = [];
  for (const id of task.ids) {
    if (usedInHistory(input.conv, id)) continue;
    if (confirm?.(id)) confirmed.push(id);
    else unused.push(id);
  }
  return unused.length > 0 || confirmed.length > 0 ? { unused, confirmed } : null;
}

/**
 * The per-request "did the gateway see this call?" oracle (spec CG 4.6): one indexed read per
 * capability, memoised for the request, bounded by `maxCards`, and anchored at the earliest
 * moment the task could have started (muting more is safe, reminding wrongly is not).
 */
function traceOracle(
  input: PlanHintsInput,
  state: CapabilityState,
  now: number,
): ((id: CapabilityId) => boolean) | undefined {
  const { convKey, config } = input;
  if (!convKey || !config.capability.intake.followThrough) return undefined;
  const keyId = input.plan.keyId;
  const cache = new Map<CapabilityId, boolean>();
  const windowStart = now - CAPABILITY_LIMITS.adoptionWindowMs;
  const earliest = Math.min(state.menu?.atMs ?? Number.POSITIVE_INFINITY, windowStart);
  let queries = 0;
  return (id: CapabilityId): boolean => {
    const known = cache.get(id);
    if (known !== undefined) return known;
    if (queries >= config.capability.maxCards) return false;
    queries += 1;
    const sinceMs = Math.min(earliest, state.shown[id]?.atMs ?? Number.POSITIVE_INFINITY);
    // Only a failed query reports here: "the log has no call" is the normal answer (AC-CG-13).
    const called = calledSince(
      { keyId, capability: id, sinceMs },
      { onError: () => count(input, 'capability_usage_trace_error') },
    );
    cache.set(id, called);
    return called;
  };
}

/** Drop the ids the gateway saw being called from the ledger, once per id (spec CG 4.6). */
function settleConfirmed(input: PlanHintsInput, state: CapabilityState, confirmed: readonly CapabilityId[]): CapabilityState {
  const { task } = state;
  const { convKey } = input;
  if (!task || confirmed.length === 0 || !convKey) return state;
  for (const _id of confirmed) count(input, 'capability_usage_trace');
  if (input.preview) return state;
  const ids = task.ids.filter((id) => !confirmed.includes(id));
  const next = { ...state, task: { ...task, ids } };
  capabilityStates().update(convKey, { task: next.task }, input.now ?? Date.now());
  return next;
}

function ledgerReminder(
  input: PlanHintsInput,
  state: CapabilityState,
  parts: { unused: CapabilityId[]; polling: CapabilityId[]; turn: number },
): CapabilityOutcome {
  const { convKey } = input;
  const views = usableViews(input);
  const task = state.task;
  if (!views || !task || !convKey) return NO_CAPABILITY;
  const live = parts.unused.filter((id) => views.some((view) => view.id === id));
  const context = live.length > 0 ? cardContext(input, live) : null;
  if (!context) return NO_CAPABILITY;
  const plan = reminderPlan(live, context, { note: task.note, poll: parts.polling.length > 0 });
  if (!input.preview) {
    const next = { ...task, reminders: task.reminders + 1, lastReminderTurn: parts.turn };
    capabilityStates().update(convKey, { task: next }, input.now ?? Date.now());
  }
  return { plan, unmet: [] };
}

/** One block of compact cards; past the size bound only the first capability is re-sent. */
function reminderPlan(
  ids: readonly CapabilityId[],
  context: CardContext,
  extra: { note: string | null; poll: boolean },
): CapabilityPlan {
  const build = (list: readonly CapabilityId[]): CapabilityPlan => ({
    mode: 'reminder',
    head: reminderHead(list, context, extra),
    items: list.map((id) => ({ id, source: 'sticky', full: compactCard(id), compact: compactCard(id) })),
    ids: [...list],
    sources: list.map(() => 'sticky' as const),
    version: CAPABILITY_CARD_VERSION_DIRECTIVE,
  });
  const whole = build(ids);
  const chars = whole.head.length + whole.items.reduce((sum, item) => sum + item.full.length + 1, 0);
  const first = ids[0];
  return chars > CAPABILITY_LIMITS.reminderMaxChars && first !== undefined ? build([first]) : whole;
}

/**
 * The capabilities the Agent actually reached in this conversation, read from the parse-time trace
 * of the last tool call that named one. A failure body rarely prints an endpoint, so the call
 * itself is the most reliable witness of what the task was trying to do.
 */
function calledIds(conv: NeutralConversation): CapabilityId[] {
  for (let index = conv.messages.length - 1; index >= 0; index -= 1) {
    const calls = conv.messages[index]?.toolCalls ?? [];
    const media = calls.flatMap((call) => call.media ?? []);
    if (media.length > 0) return media;
  }
  return [];
}

/**
 * A failure that arrives before any card did still proves the task needs the capability, so the
 * task gets a ledger at that moment (spec CG `P1-3`). Without this, a menu-only session would have
 * no ledger and every bounded failure action would silently do nothing. Pure memory, no DDL.
 */
function ledgerForFailure(
  input: PlanHintsInput,
  state: CapabilityState,
  parts: { failure: MediaFailure; turn: number },
): TaskLedger {
  if (state.task) return state.task;
  const { failure, turn } = parts;
  const called = calledIds(input.conv);
  const shown = Object.keys(state.shown) as CapabilityId[];
  const ledger: TaskLedger = {
    hash: state.menu?.hash ?? state.arrival?.hash ?? `failure:${failure.code}`,
    startedTurn: turn,
    // The classifier's own answer first, then the call the Agent really made, then what it saw.
    ids: failure.id ? [failure.id] : called.length > 0 ? called : shown,
    note: null,
    source: 'sticky',
    reminders: 0,
    lastReminderTurn: turn,
    escalations: 0,
    waits: 0,
    retries: 0,
    retriedResultIds: [],
    terminal: false,
    lastError: failure.code,
    mutedUntilTurn: 0,
  };
  if (!input.preview && input.convKey) {
    capabilityStates().update(input.convKey, { task: ledger }, input.now ?? Date.now());
  }
  return ledger;
}

/** Record what the task last answered, without spending any counter (the `silent` action). */
function rememberError(input: PlanHintsInput, code: MediaFailureCode): void {
  const { convKey, preview } = input;
  if (!convKey || preview) return;
  const now = input.now ?? Date.now();
  const store = capabilityStates();
  const { task } = store.get(convKey, now);
  if (!task) return;
  store.update(convKey, { task: { ...task, lastError: code } }, now);
}

/** The pass expired: a new one is minted and the sentence says why (the old 401 path, widened). */
function recoverFailure(
  input: PlanHintsInput,
  state: CapabilityState,
  failure: MediaFailure,
): CapabilityOutcome | null {
  if (state.refreshes >= CAPABILITY_LIMITS.passRefreshMax) return null;
  // Re-issue the call that was just refused: its own trace names it even when the body does not.
  const called = calledIds(input.conv);
  const remembered = (Object.keys(state.shown) as CapabilityId[]).filter((id) =>
    usedInHistory(input.conv, id),
  );
  const ids = failure.id ? [failure.id] : called.length > 0 ? called : remembered;
  if (ids.length === 0) return null;
  const context = cardContext(input, ids);
  if (!context) return null;
  const text = `${continueBlock(ids, context)}\n${PASS_EXPIRED_LINE}`;
  const plan = textPlan('continue', ids, ids.map(() => 'sticky'), text, CAPABILITY_CARD_VERSION_DIRECTIVE);
  if (!input.preview && input.convKey) {
    capabilityStates().update(input.convKey, { refreshes: state.refreshes + 1 }, input.now ?? Date.now());
  }
  count(input, 'capability_failure_recover');
  rememberError(input, failure.code);
  return { plan, unmet: [] };
}

/**
 * The parameter-level block, once per task (spec CG 4.5): the compact card cannot carry the
 * request shape, so the block is replaced by a field-by-field one derived from the documentation.
 */
function escalateFailure(
  input: PlanHintsInput,
  state: CapabilityState,
  parts: { failure: MediaFailure; turn: number },
): CapabilityOutcome | null {
  const { failure } = parts;
  if (!input.config.capability.failureRecovery.escalate) return null;
  const task = ledgerForFailure(input, state, parts);
  if (task.escalations >= CAPABILITY_LIMITS.escalatePerTaskMax) return null;
  const id = failure.id ?? task.ids[0];
  if (!id) return null;
  const context = cardContext(input, [id]);
  if (!context) return null;
  const plan: CapabilityPlan = {
    mode: 'card',
    head: escalatedHead(id, { code: failure.code, context }),
    items: [{ id, source: 'sticky', full: compactCard(id), compact: compactCard(id) }],
    ids: [id],
    sources: ['sticky'],
    version: CAPABILITY_CARD_VERSION_DIRECTIVE,
    reactsTo: failure.code,
  };
  if (!input.preview && input.convKey) {
    const carried = carryLedger(task, { ids: task.ids, note: task.note, source: task.source });
    capabilityStates().update(
      input.convKey,
      { task: { ...carried, escalations: task.escalations + 1, lastError: failure.code } },
      input.now ?? Date.now(),
    );
  }
  count(input, 'capability_failure_escalate');
  return { plan, unmet: [] };
}

/**
 * One line for a call that is only busy or out of quota (spec CG 4.5), followed by a few silent
 * turns: repeating the card would say nothing new, and retrying now would hit the same state.
 */
function waitFailure(
  input: PlanHintsInput,
  state: CapabilityState,
  parts: { failure: MediaFailure; turn: number },
): CapabilityOutcome | null {
  const { failure, turn } = parts;
  const task = ledgerForFailure(input, state, parts);
  if (task.waits >= CAPABILITY_LIMITS.waitPerTaskMax) return null;
  const id = failure.id ?? task.ids[0];
  if (!id) return null;
  const plan = textPlan('continue', [id], ['sticky'], waitLine(id, failure), CAPABILITY_CARD_VERSION_DIRECTIVE);
  if (!input.preview && input.convKey) {
    const mute = input.config.capability.failureRecovery.muteTurns;
    capabilityStates().update(
      input.convKey,
      { task: { ...task, waits: task.waits + 1, mutedUntilTurn: turn + mute, lastError: failure.code } },
      input.now ?? Date.now(),
    );
  }
  count(input, 'capability_failure_wait');
  return { plan, unmet: [] };
}

/**
 * The call provably never left the machine (spec CG 4.7): one line saying that a retry is free, and
 * the opposite advice to `wait`.
 *
 * It is deliberately not muted — the failure is not a busy signal, so silencing the next two
 * requests would delete the very sentence that saves the call — but it is bounded twice: the
 * `retryPerTaskMax` counter, and the `tool_use_id` of the failing result. Without the second bound a
 * client that replays the same `tool_result` (a stream retry, a resent request) would get the same
 * sentence again and again, and each copy would occupy the one block a request may carry (AC-CG-11).
 */
function retryFailure(
  input: PlanHintsInput,
  state: CapabilityState,
  parts: { failure: MediaFailure; turn: number },
): CapabilityOutcome | null {
  const { failure } = parts;
  const task = ledgerForFailure(input, state, parts);
  if (task.retries >= CAPABILITY_LIMITS.retryPerTaskMax) return null;
  const { resultId } = failure;
  if (resultId !== null && task.retriedResultIds.includes(resultId)) return null;
  const id = failure.id ?? task.ids[0];
  if (!id) return null;
  const plan = textPlan(
    'continue',
    [id],
    ['sticky'],
    retryLine(id, failure.code),
    CAPABILITY_CARD_VERSION_DIRECTIVE,
  );
  if (!input.preview && input.convKey) {
    const retriedResultIds =
      resultId === null ? task.retriedResultIds : [...task.retriedResultIds, resultId];
    const next = { ...task, retries: task.retries + 1, retriedResultIds };
    // `lastError` means "the code this task last answered", so every answering action writes
    // it: a retry that left it alone would leave the ledger describing the failure before it.
    capabilityStates().update(
      input.convKey,
      { task: { ...next, lastError: failure.code } },
      input.now ?? Date.now(),
    );
  }
  count(input, 'capability_failure_retry');
  return { plan, unmet: [] };
}

/**
 * The task is over (spec CG 4.5): this caller can never make the call, so the ledger is cleared
 * and the Agent is told once, with the Studio as the way out.
 */
function terminalFailure(
  input: PlanHintsInput,
  state: CapabilityState,
  parts: { failure: MediaFailure; turn: number },
): CapabilityOutcome | null {
  const { failure } = parts;
  const task = ledgerForFailure(input, state, parts);
  if (task.terminal) return null;
  const ids = failure.id ? [failure.id] : task.ids.slice(0, 1);
  const first = ids[0];
  if (first === undefined) return null;
  const context = pointerContext(input);
  if (!context) return null;
  const text = terminalBlock([first], {
    code: failure.code,
    context,
    studioPointer: input.config.capability.studioPointer,
  });
  const plan = textPlan('pointer', ids, ['sticky'], text, CAPABILITY_CARD_VERSION_DIRECTIVE);
  if (!input.preview && input.convKey) {
    // The task owes nothing any more and must never say this twice: the ledger stays as the
    // tombstone (`terminal`, no ids) so the same failed result cannot re-open it, and a genuinely
    // new task still replaces it with a fresh arrival.
    capabilityStates().update(
      input.convKey,
      { task: { ...task, terminal: true, ids: [] }, sticky: null },
      input.now ?? Date.now(),
    );
  }
  count(input, 'capability_failure_terminal');
  return { plan, unmet: [] };
}

/**
 * Answer a failed media call with the smallest block that changes the agent's next move
 * (spec CG 4.5). One action per request; every action is bounded per task, and the counter
 * that proves it happened is a skip-counter, never a body.
 */
function planFailureResponse(
  input: PlanHintsInput,
  state: CapabilityState,
  parts: { failure: MediaFailure; turn: number },
): CapabilityOutcome | null {
  if (!input.convKey) return null;
  const { failure } = parts;
  switch (failure.action) {
    case 'recover':
      return recoverFailure(input, state, failure);
    case 'escalate':
      return escalateFailure(input, state, parts);
    case 'wait':
      return waitFailure(input, state, parts);
    case 'retry':
      return retryFailure(input, state, parts);
    case 'terminal':
      return terminalFailure(input, state, parts);
    default:
      count(input, 'capability_failure_silent');
      rememberError(input, failure.code);
      return null;
  }
}

/**
 * Requests that carry no new ask (spec CA 5.11, CA2 15.4.7). A failed media call is answered
 * first (spec CG 4.5); then the task ledger, while the Agent has not called a capability the task
 * needs; otherwise the sticky reminder. Either way the sticky ids are pruned, and one request
 * produces at most one block.
 */
function planContinuation(input: PlanHintsInput): CapabilityOutcome {
  const { conv, convKey, config } = input;
  if (conv.tailKind !== 'tool_result' || !convKey || conv.assistantTurns === 0) return NO_CAPABILITY;
  const now = input.now ?? Date.now();
  const state = capabilityStates().get(convKey, now);
  const turn = conv.assistantTurns + 1;
  const sticky = pruneSticky(input, state, turn);
  // A `wait` action buys silence: the same failed result must not be answered twice (AC-CG-11).
  const muted = state.task !== null && turn <= state.task.mutedUntilTurn;
  const failure = !muted && config.capability.failureRecovery.enabled ? classifyMediaFailure(conv) : null;
  const reacted = failure ? planFailureResponse(input, state, { failure, turn }) : null;
  if (reacted) return reacted;
  const due = dueLedger(input, state, turn, traceOracle(input, state, now));
  if (due) {
    const pruned = settleConfirmed(input, state, due.confirmed);
    if (due.unused.length > 0) {
      const polling = (sticky ?? []).filter(
        (id) => CAPABILITY_HINTS[id].isAsync && !due.unused.includes(id),
      );
      return ledgerReminder(input, pruned, { unused: due.unused, polling, turn });
    }
  }
  if (sticky) return sticky.length > 0 ? reminderOf(input, sticky, 'sticky') : NO_CAPABILITY;
  return planPassRecovery(input, state);
}

/** The pass expired and the Agent keeps getting 401: it cannot see this block, so say it again. */
function planPassRecovery(input: PlanHintsInput, state: CapabilityState): CapabilityOutcome {
  const { conv, convKey } = input;
  if (!convKey || state.refreshes >= CAPABILITY_LIMITS.passRefreshMax) return NO_CAPABILITY;
  if (!lastToolPreviews(conv).some((text) => text.includes('authentication_error'))) return NO_CAPABILITY;
  const ids = (Object.keys(state.shown) as CapabilityId[]).filter((id) => usedInHistory(conv, id));
  if (ids.length === 0) return NO_CAPABILITY;
  const outcome = reminderOf(input, ids, 'sticky');
  if (outcome.plan && !input.preview) {
    capabilityStates().update(convKey, { refreshes: state.refreshes + 1 }, input.now ?? Date.now());
  }
  return outcome;
}

/**
 * The single entry point of capability awareness (spec CA 5.1): decide whether this request
 * gets a card, a reminder, a menu or a pointer, and build it. Pure apart from the small in-memory
 * session state, and never throws on a database failure (CA-INV-2): the caller wraps it anyway.
 */
export function planCapabilityHints(input: PlanHintsInput): CapabilityOutcome {
  if (!input.plan.capability) return NO_CAPABILITY;
  const wants = collectWants(input);
  if (wants.size > 0) return planForWants(input, wants);
  const menu = planCapabilityMenu({
    plan: input.plan,
    conv: input.conv,
    config: input.config,
    convKey: input.convKey,
    triage: input.triage ?? null,
    request: input.request,
    preview: input.preview,
    now: input.now,
  });
  if (menu) return menu;
  return planContinuation(input);
}

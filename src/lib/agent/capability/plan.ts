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
  formatUntil,
  fullCard,
  pointerBlock,
  reminderHead,
  type CardContext,
} from '@/lib/agent/capability/card';
import {
  classifyExecutor,
  recordExecutorClass,
  unclassifiedTools,
} from '@/lib/agent/capability/executors';
import { detectIntent } from '@/lib/agent/capability/intent';
import type { NeedSource } from '@/lib/agent/capability/needs';
import { resolveOrigin } from '@/lib/agent/capability/origin';
import { shellFlavorOf } from '@/lib/agent/capability/shell';
import { capabilityStates, type CapabilityState } from '@/lib/agent/capability/state';
import {
  NO_CAPABILITY,
  type CapabilityOutcome,
  type CapabilityPlan,
  type CapabilitySource,
  type UnmetHit,
} from '@/lib/agent/capability/types';
import { skipCounters } from '@/lib/agent/counters';
import {
  CAPABILITY_CARD_VERSION,
  CAPABILITY_CARD_VERSION_DIRECTIVE,
  CAPABILITY_LIMITS,
} from '@/lib/agent/limits';
import type { AgentPlan, NeutralConversation, SkipReason } from '@/lib/agent/types';
import { mintCapabilityPass } from '@/lib/media/pass';
import type { CapabilityId } from '@/lib/media/types';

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
  /** Preview: placeholder pass, nothing remembered, nothing counted. */
  preview?: boolean;
  now?: number;
}

const ASSET_MARK = '/api/v1/media/assets/';
const SUCCEEDED_MARK = '"status":"succeeded"';
const FAILED_MARK = '"status":"failed"';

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
 * past (spec CA2 D-CA2-10); a fixture without the trace still falls back to `arg`.
 */
function usedInHistory(conv: NeutralConversation, id: CapabilityId): boolean {
  const fragment = CAPABILITY_HINTS[id].pathFragment;
  return conv.messages.some((message) =>
    message.toolCalls.some((call) => call.media?.includes(id) || call.arg.includes(fragment)),
  );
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
 * The task ledger opens with the card (spec CA2 15.4.7): it remembers which capabilities the
 * task needs so a later request can re-send the call shape if the Agent still has not used them.
 * Its hash is the latest arrival, so a mid-task card from the reviewer hangs under the same task.
 */
function ledgerOf(
  input: PlanHintsInput,
  plan: CapabilityPlan,
  state: CapabilityState,
  turn: number,
): CapabilityState['task'] {
  if (!input.config.capability.intake.followThrough) return state.task;
  return {
    hash: state.arrival?.hash ?? '',
    startedTurn: turn,
    ids: [...plan.ids],
    note: input.note ?? null,
    source: plan.sources[0] ?? 'lexicon',
    reminders: 0,
    lastReminderTurn: turn,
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
): CapabilityPlan {
  return { mode, head: text, items: [], ids: [...ids], sources: [...sources], version: CAPABILITY_CARD_VERSION };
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

/** What the ledger still owes the Agent at this request, or `null` when nothing is due (spec CA2 15.4.7). */
function dueLedger(input: PlanHintsInput, state: CapabilityState, turn: number): CapabilityId[] | null {
  const { task } = state;
  if (!task || !input.config.capability.intake.followThrough) return null;
  // The card's own request is the first of the eager ones: reminders follow on requests 2 and 3.
  const age = turn - task.startedTurn;
  const isInSpan = age >= 0 && age <= CAPABILITY_LIMITS.ledgerSpanTurns;
  const isTurn =
    age < CAPABILITY_LIMITS.ledgerEagerTurns ||
    turn - task.lastReminderTurn >= CAPABILITY_LIMITS.ledgerSpacingTurns;
  if (!isInSpan || !isTurn || task.reminders >= CAPABILITY_LIMITS.ledgerReminderMax) return null;
  const unused = task.ids.filter((id) => !usedInHistory(input.conv, id));
  return unused.length > 0 ? unused : null;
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
 * Requests that carry no new ask (spec CA 5.11, CA2 15.4.7). The task ledger comes first: while
 * the Agent has not called a capability the task needs, its compact card is re-sent, because the
 * original card lived in one upstream request only. Otherwise the sticky reminder; either way the
 * sticky ids are pruned, and one request produces at most one block.
 */
function planContinuation(input: PlanHintsInput): CapabilityOutcome {
  const { conv, convKey } = input;
  if (conv.tailKind !== 'tool_result' || !convKey || conv.assistantTurns === 0) return NO_CAPABILITY;
  const state = capabilityStates().get(convKey, input.now ?? Date.now());
  const turn = conv.assistantTurns + 1;
  const sticky = pruneSticky(input, state, turn);
  const unused = dueLedger(input, state, turn);
  if (unused) {
    const polling = (sticky ?? []).filter((id) => CAPABILITY_HINTS[id].isAsync && !unused.includes(id));
    return ledgerReminder(input, state, { unused, polling, turn });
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
 * gets a card, a reminder or a pointer, and build it. Pure apart from the small in-memory
 * session state, and never throws on a database failure (CA-INV-2): the caller wraps it anyway.
 */
export function planCapabilityHints(input: PlanHintsInput): CapabilityOutcome {
  if (!input.plan.capability) return NO_CAPABILITY;
  const wants = collectWants(input);
  if (wants.size > 0) return planForWants(input, wants);
  return planContinuation(input);
}

import type { AgentConfig } from '@/lib/agent/config';
import { listUsableCapabilities, type CapabilityView } from '@/lib/agent/capability/availability';
import { menuTextOf } from '@/lib/agent/capability/card';
import {
  classifyExecutor,
  recordExecutorClass,
  unclassifiedTools,
  type ExecutorClass,
} from '@/lib/agent/capability/executors';
import { detectTaskArrival, type TaskArrival } from '@/lib/agent/capability/intake/arrival';
import { resolveOrigin } from '@/lib/agent/capability/origin';
import { capabilityStates } from '@/lib/agent/capability/state';
import { NO_CAPABILITY, type CapabilityOutcome } from '@/lib/agent/capability/types';
import { skipCounters } from '@/lib/agent/counters';
import { CAPABILITY_CARD_VERSION } from '@/lib/agent/limits';
import type { TriageOutcome } from '@/lib/agent/turn-types';
import type { AgentPlan, NeutralConversation, SkipReason } from '@/lib/agent/types';
import type { CapabilityId } from '@/lib/media/types';

/** What the menu needs from the request; a subset of `PlanHintsInput`, so tests stay cheap. */
export interface MenuInput {
  plan: AgentPlan;
  conv: NeutralConversation;
  config: AgentConfig;
  convKey: string | null;
  /** This request's triage outcome; `null` and `'none'` both leave the arrival to the menu. */
  triage: TriageOutcome | null;
  /** Where the origin comes from, exactly as for the cards. */
  request: Request;
  preview?: boolean;
  now?: number;
}

/** Why the menu was not sent, or everything it needs to be sent (spec CG 4.3, gates 1..9). */
export type MenuVerdict =
  | { ok: false; reason: string; counter: SkipReason | null }
  | { ok: true; arrival: TaskArrival; executor: ExecutorClass; ids: CapabilityId[] };

/** A reason that is also a counter (everything except "no conversation key", which is silent). */
function rejection(reason: SkipReason): MenuVerdict {
  return { ok: false, reason, counter: reason };
}

/** `null` when availability could not be read: a database error means "no menu" (CA-INV-2). */
function usableViews(input: MenuInput): CapabilityView[] | null {
  try {
    return listUsableCapabilities(input.plan, input.now);
  } catch (error) {
    console.error(
      '[agent] capability availability failed:',
      error instanceof Error ? error.message : error,
    );
    return null;
  }
}

/**
 * What a menu needs: the origin, and nothing else (spec CG 4.3). Deliberately NOT `cardContext`:
 * a menu is background knowledge, not "the gateway judged this task needs it", so it must never
 * mint a pass (`L-CG-1`). Same origin gate as the cards, so a deployment without a resolvable
 * ORIGIN still gets no menu instead of a broken URL.
 */
export function menuContext(input: MenuInput): { origin: string } | null {
  const origin = resolveOrigin({
    publicOrigin: input.config.capability.publicOrigin,
    request: input.request,
  });
  return origin === null ? null : { origin };
}

/** The ids the menu may name: usable today, not excluded, at most `menu.maxIds`, in id order. */
function menuIds(input: MenuInput, views: readonly CapabilityView[]): CapabilityId[] {
  const { exclude, menu } = input.config.capability;
  return views
    .map((view) => view.id)
    .filter((id) => !exclude.includes(id))
    .slice(0, menu.maxIds);
}

/** Judge the nine gates (spec CG 4.3) without counting anything or writing any state. */
export function evaluateMenu(input: MenuInput): MenuVerdict {
  const { config, conv, convKey, now = Date.now() } = input;
  const { menu } = config.capability;
  if (!menu.enabled) return rejection('capability_menu_off');
  // The triage speaks for the arrival unless it said "nothing needed" (gate 2, `P1-1`).
  if (input.triage !== null && input.triage !== 'none') {
    return rejection('capability_menu_superseded');
  }
  // Without a conversation key nothing is remembered, so the menu could not be sent only once.
  if (!convKey) return { ok: false, reason: 'capability_menu_no_session', counter: null };
  const threshold = { minChars: menu.minChars, minCjkChars: menu.minCjkChars };
  // The menu reads the arrival with its own (lower) thresholds, never the triage's (CG-5).
  const arrival = detectTaskArrival(conv, threshold);
  if (!arrival) return rejection('capability_menu_no_arrival');
  const executor = classifyExecutor(conv.toolNames);
  if (executor !== 'shell' && executor !== 'script') return rejection('capability_no_executor');
  const views = usableViews(input);
  if (!views) return rejection('inject_error');
  if (views.length === 0) return rejection('capability_unmet');
  if (!menuContext(input)) return rejection('capability_no_origin');
  const state = capabilityStates().get(convKey, now);
  if (state.menu?.hash === arrival.hash) return rejection('capability_menu_dedup');
  const ids = menuIds(input, views);
  if (ids.length === 0) return rejection('capability_menu_empty');
  if (!menuTextOf(ids)) return rejection('capability_menu_empty');
  return { ok: true, arrival, executor, ids };
}

function count(input: MenuInput, verdict: MenuVerdict): void {
  if (input.preview || verdict.ok || verdict.counter === null) return;
  skipCounters().record(verdict.counter);
}

/** The read-only answer the dry run prints: what a real request of this shape would get. */
export interface MenuDecision {
  wouldShow: boolean;
  reason: string | null;
  ids: CapabilityId[];
}

/** The same nine gates, described instead of applied (spec CG 4.7.5): reads no state but `menu`. */
export function describeMenuDecision(input: MenuInput): MenuDecision {
  const verdict = evaluateMenu(input);
  return verdict.ok
    ? { wouldShow: true, reason: null, ids: [...verdict.ids] }
    : { wouldShow: false, reason: verdict.reason, ids: [] };
}

/**
 * The deterministic fallback (spec CG 4.3): when nothing else speaks for a new task, one short
 * block names the capabilities this caller may use today. No model call, no wait, at most once
 * per task, no pass. `null` means "not this request".
 */
export function planCapabilityMenu(input: MenuInput): CapabilityOutcome | null {
  const verdict = evaluateMenu(input);
  count(input, verdict);
  if (!verdict.ok) return null;
  const text = menuTextOf(verdict.ids);
  if (!text) return NO_CAPABILITY;
  const { conv, convKey, now = Date.now() } = input;
  if (!input.preview && convKey) {
    unclassifiedTools().note(conv.toolNames);
    recordExecutorClass(verdict.executor);
    const turn = conv.assistantTurns + 1;
    const menu = { hash: verdict.arrival.hash, atMs: now, turn };
    capabilityStates().update(convKey, { menu }, now);
  }
  return {
    plan: {
      mode: 'menu',
      head: text.text,
      items: [],
      ids: [...text.ids],
      sources: text.ids.map(() => 'menu' as const),
      version: CAPABILITY_CARD_VERSION,
    },
    unmet: [],
  };
}

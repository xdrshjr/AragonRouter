import { AGENT_LIMITS } from '@/lib/agent/limits';
import type { LearnSignalKind, NeutralConversation, TurnOutcome } from '@/lib/agent/types';

export interface LearnSignal {
  kind: LearnSignalKind;
}

/** "不对" but not "不对称" (asymmetric): the lookahead is the counter-example guard. */
const CORRECTION =
  /不对(?!称)|不是这样|错了|应该是|别用|不要再|that'?s wrong|\bno,? (?:use|it)\b|\binstead\b|don'?t use|stop (?:using|doing)/i;

const PREFERENCE =
  /以后|从现在起|默认|总是|永远不要|from now on|\balways\b|\bnever\b|\bprefer\b|\bI (?:like|want) you to\b/i;

/** Tool names by call id, so a result can be attributed to the tool that produced it. */
function toolNamesById(conv: NeutralConversation): Map<string, string> {
  const names = new Map<string, string>();
  for (const message of conv.messages) {
    for (const call of message.toolCalls) if (call.id) names.set(call.id, call.name);
  }
  return names;
}

/** A tool failed and a later call to the same tool succeeded: a repair path worth keeping. */
function hasRecovery(conv: NeutralConversation): boolean {
  const names = toolNamesById(conv);
  const failed = new Set<string>();
  for (const message of conv.messages) {
    for (const result of message.toolResults) {
      const name = result.id ? names.get(result.id) : undefined;
      if (!name) continue;
      if (result.isError) failed.add(name);
      else if (failed.has(name)) return true;
    }
  }
  return false;
}

/**
 * Cheap, deterministic pre-filter (spec 5.10.1): which learning signals does this turn carry?
 * The model is only called when at least one is present. Corrections and preferences are read
 * from a plain user turn only, so a tool-result iteration does not re-trigger them.
 */
export function detectLearnSignals(
  conv: NeutralConversation,
  _outcome: TurnOutcome | null,
): LearnSignal[] {
  const signals: LearnSignal[] = [];
  if (conv.tailKind === 'user_text') {
    if (CORRECTION.test(conv.lastUserText)) signals.push({ kind: 'user_correction' });
    if (PREFERENCE.test(conv.lastUserText)) signals.push({ kind: 'explicit_preference' });
  }
  if (hasRecovery(conv)) signals.push({ kind: 'recovery' });
  const turn = conv.assistantTurns + 1;
  if (conv.hasTools && conv.assistantTurns > 0 && turn % AGENT_LIMITS.learnEveryTurns === 0) {
    signals.push({ kind: 'periodic' });
  }
  return signals;
}

import type { AgentConfig } from '@/lib/agent/config';
import { listUsableCapabilities } from '@/lib/agent/capability/availability';
import { classifyExecutor } from '@/lib/agent/capability/executors';
import { needStore } from '@/lib/agent/capability/needs';
import { CAPABILITY_LIMITS } from '@/lib/agent/limits';
import type { AgentPlan, NeutralConversation, TurnOutcome } from '@/lib/agent/types';
import type { CapabilityId } from '@/lib/media/types';

/**
 * Wording of a refusal ("I can't generate images", spec CA appendix C). The two patterns name a
 * limitation and a thing to generate; the noun decides which capability was missed. The table is
 * data: extend it together with its test corpus.
 */
const REFUSAL_EN =
  /(can'?t|cannot|unable to|don'?t have (the )?(ability|tools?) to)[^.]{0,40}(generate|create|produce|make)[^.]{0,20}(images?|pictures?|videos?|audio|speech|voice)/i;
const REFUSAL_ZH = /(无法|不能|没法|做不到|不支持)[^。\n]{0,10}(生成|制作|绘制|合成)[^。\n]{0,10}(图片|图像|图|视频|语音|音频)/;

const NOUN_TO_CAPABILITY: readonly { noun: RegExp; id: CapabilityId }[] = [
  { noun: /image|picture|图/i, id: 'ai_image' },
  { noun: /video|视频/i, id: 'ai_video' },
  { noun: /audio|speech|voice|语音|音频/i, id: 'tts' },
];

/** The capability a refusal names, or `null` when the text is not a refusal. */
export function detectRefusal(text: string): CapabilityId | null {
  const match = REFUSAL_EN.exec(text) ?? REFUSAL_ZH.exec(text);
  if (!match) return null;
  const noun = match[match.length - 1] ?? '';
  return NOUN_TO_CAPABILITY.find((entry) => entry.noun.test(noun))?.id ?? null;
}

const lastParked = new Map<string, number>();
const COOLDOWN_CAP = 2000;

/** At most one parked need per conversation and capability per cooldown window. */
function isCoolingDown(key: string, now: number): boolean {
  const at = lastParked.get(key);
  return at !== undefined && now - at < CAPABILITY_LIMITS.gapCooldownMs;
}

function markParked(key: string, now: number): void {
  lastParked.delete(key);
  lastParked.set(key, now);
  while (lastParked.size > COOLDOWN_CAP) {
    const oldest = lastParked.keys().next().value;
    if (oldest === undefined) break;
    lastParked.delete(oldest);
  }
}

export interface GapInput {
  plan: AgentPlan;
  conv: NeutralConversation;
  convKey: string | null;
  outcome: TurnOutcome;
  config: AgentConfig;
  now?: number;
}

function canCall(conv: NeutralConversation): boolean {
  const executor = classifyExecutor(conv.toolNames);
  return conv.hasTools && (executor === 'shell' || executor === 'script');
}

/**
 * The model said it cannot do something the gateway can: park a need so the conversation's
 * next request carries the card (spec CA 5.11). It costs no model call, needs neither the fast
 * model nor the reflection slot, and stays quiet for a client that has no way to call the API.
 *
 * @returns the capability that was parked, or `null`.
 */
export function detectCapabilityGap(input: GapInput): CapabilityId | null {
  const { plan, conv, convKey, outcome, config } = input;
  if (!plan.capability || !config.capability.sources.gap || !convKey || !canCall(conv)) return null;
  const id = detectRefusal(outcome.textTail.slice(-CAPABILITY_LIMITS.gapScanChars));
  if (!id || config.capability.exclude.includes(id)) return null;
  const now = input.now ?? Date.now();
  const key = `${convKey}|${id}`;
  if (isCoolingDown(key, now)) return null;
  if (!listUsableCapabilities(plan, now).some((view) => view.id === id)) return null;
  markParked(key, now);
  needStore().put(
    { conversationKey: convKey, conv, needs: [id], source: 'gap', now },
    plan.reflection.ttlSec * 1000,
  );
  return id;
}

export function resetGapCooldownsForTests(): void {
  lastParked.clear();
}

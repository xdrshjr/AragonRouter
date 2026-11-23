import { taskTextOf } from '@/lib/agent/digest/messages';
import { CAPABILITY_LIMITS } from '@/lib/agent/limits';
import { EN_LEXICON } from '@/lib/agent/capability/lexicon-en';
import type { Lexicon, LexiconRule } from '@/lib/agent/capability/lexicon-types';
import { ZH_LEXICON } from '@/lib/agent/capability/lexicon-zh';
import type { NeutralConversation } from '@/lib/agent/types';
import { CAPABILITY_IDS, type CapabilityId } from '@/lib/media/types';

export interface IntentHit {
  id: CapabilityId;
  source: 'lexicon';
  /** The stable name of the rule that matched. */
  rule: string;
}

const FEATURE_NAMES =
  'tts|text[- ]to[- ](speech|image|video)|speech synthesis|image generation|video generation|image search|stock|' +
  '文生图|文生视频|文字转语音|文本转语音|语音合成|图像生成|图片生成|视频生成|生图';

/** "Implement TTS" builds the feature; it does not ask for its output (spec CA 5.5 rule 4). */
const BUILD_FEATURE = new RegExp(
  `(\\b(implement|integrate|integration|build|add support for|wire up|hook up|develop|refactor)\\b[^.\\n]{0,30}(${FEATURE_NAMES}))|` +
    `((实现|集成|接入|开发|添加|支持|重构)[^，。！？\\n]{0,12}(${FEATURE_NAMES}))`,
  'i',
);

const FENCED_CODE = /```[\s\S]*?```/g;
const INLINE_CODE = /`[^`\n]*`/g;

const RULES: Lexicon = [...ZH_LEXICON, ...EN_LEXICON];

/** Prose only: a match inside a code fence or an inline code span is never a request. */
function proseOf(text: string): string {
  return text.replace(FENCED_CODE, ' ').replace(INLINE_CODE, ' ');
}

function matches(rule: LexiconRule, text: string): boolean {
  return rule.strong.test(text) && !(rule.veto && rule.veto.test(text));
}

/**
 * What the gate reads: the head and the tail of the task, each end stripped of code on its own
 * and then joined by a newline (spec CA2 15.4.3). Stripping after the join would let a fence that
 * opens in the head and closes in the tail glue unrelated prose together. A text short enough to
 * be read whole is not cut at all.
 */
function windowOf(taskText: string): string {
  const each = CAPABILITY_LIMITS.lexiconTextMax;
  if (taskText.length <= each * 2) return proseOf(taskText);
  return `${proseOf(taskText.slice(0, each))}
${proseOf(taskText.slice(taskText.length - each))}`;
}

/**
 * Deterministic, bilingual, microsecond intent gate (spec CA 5.5). It reads only what the user
 * just typed (CA-INV-9): never a tool result, a web page or the system prompt, because those
 * are exactly where a prompt injection would hide. Returns every matching capability once, in
 * catalogue order; the caller applies `maxCards`.
 */
export function detectIntent(conv: NeutralConversation): IntentHit[] {
  if (conv.tailKind !== 'user_text') return [];
  const text = windowOf(taskTextOf(conv));
  if (text.trim().length === 0 || BUILD_FEATURE.test(text)) return [];
  const found = new Map<CapabilityId, IntentHit>();
  for (const rule of RULES) {
    if (!found.has(rule.id) && matches(rule, text)) {
      found.set(rule.id, { id: rule.id, source: 'lexicon', rule: rule.rule });
    }
  }
  return CAPABILITY_IDS.flatMap((id) => {
    const hit = found.get(id);
    return hit ? [hit] : [];
  });
}

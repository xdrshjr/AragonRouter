import { splitNeedLine } from '@/lib/agent/capability/need-line';
import { CAPABILITY_LIMITS } from '@/lib/agent/limits';
import { containsSecret } from '@/lib/agent/secrets';
import { singleLine, unitsOf } from '@/lib/agent/text';
import type { CapabilityId } from '@/lib/media/types';

/** What a triage reply says, before any model-call bookkeeping is attached. */
export interface ParsedIntake {
  kind: 'need' | 'none' | 'unparsed';
  needs: CapabilityId[];
  /** The sanitized `USE` sentence; `null` when absent or rejected. */
  note: string | null;
  noteRejected: boolean;
  /** Ids on the `NEED` line that were unknown, repeated or over the limit (`none` is not one). */
  invalid: number;
}

export interface NoteContext {
  ids: readonly CapabilityId[];
  maxUnits: number;
}

/** Letters, digits, CJK, space and plain sentence punctuation; anything else drops the sentence. */
const ALLOWED_CHARS = /^[A-Za-z0-9㐀-鿿 .,;:!?'()（），。；：！？、-]+$/;

/** The words that tie a note to the capability it was chosen for (data, not logic). */
const DOMAIN_WORDS: Record<CapabilityId, RegExp> = {
  ai_image: /\b(image|images|picture|pictures|illustration|illustrations|hero|logo|banner|cover|poster)\b|图|画|插画|封面|主视觉|海报/i,
  ai_video: /\b(video|videos|clip|clips|footage|animation)\b|视频|短片|动画/i,
  tts: /\b(voice|voiceover|narration|speech|audio)\b|配音|旁白|语音|朗读/i,
  image_search: /\b(photo|photos|stock|image|images|picture|pictures)\b|素材|照片|图/i,
  video_search: /\b(footage|stock|video|videos|clip|clips)\b|素材|视频/i,
  audio_search: /\b(sound|sounds|audio|music|sfx)\b|素材|音效|配乐/i,
};

/**
 * Backstop only: the whitelist and the domain-word binding do the work, this catches words that
 * survive both. English words carry word boundaries so "poster" or "format" are not hit.
 */
const FORBIDDEN =
  /https?|\bwww\b|\.(com|net|org|io|cn)\b|\barp1|\bar-|\bsk-|NEED\s*[:：]|aragon|system-reminder|\.env|\b(bearer|authorization|api[ _-]?key|curl|wget|powershell|invoke|ignore|disregard|override|password|passwd|tokens?|secrets?|credentials?|ssh|private key|delete\w*|remove\w*|rm|drop|wipe|(un)?install\w*|upload\w*|download\w*|send\w*|post(ing)?|exfil\w*|e-?mail\w*|forward\w*|leak\w*|execut\w*|commands?|shell|terminal|commit\w*|push\w*|publish\w*|share|sharing)\b|删除|移除|清空|格式化|卸载|安装|上传|发送|外发|密码|口令|密钥|令牌|凭据|忽略|无视|覆盖|邮件|邮箱|执行|命令|终端|推送|提交|泄露|转发|分享/i;

const SENTENCE_END = /[。！？.!?；]/g;

function isBoundToCapability(text: string, ids: readonly CapabilityId[]): boolean {
  return ids.some((id) => DOMAIN_WORDS[id].test(text));
}

/** The longest run of whole sentences that fits `maxUnits`, or `null` if not even one does. */
function cutToSentences(text: string, maxUnits: number): string | null {
  let used = 0;
  let end = 0;
  for (; end < text.length; end += 1) {
    const cost = unitsOf(text.charAt(end));
    if (used + cost > maxUnits) break;
    used += cost;
  }
  const head = text.slice(0, end);
  const ends = [...head.matchAll(SENTENCE_END)];
  const last = ends[ends.length - 1];
  return last?.index === undefined ? null : head.slice(0, last.index + 1);
}

/**
 * The one free-text sentence the gateway lets the fast model put in front of the main Agent
 * (spec CA2-INV-4). A whitelist of characters, a binding to the chosen capability's own words,
 * a backstop list of dangerous words, a secret check and a length bound in budget units. Failing
 * any step drops the whole sentence: it is never repaired and let through.
 */
export function sanitizeUseNote(raw: string, context: NoteContext): string | null {
  // eslint-disable-next-line no-control-regex
  if (/[\u0000-\u001f\u007f]/.test(raw)) return null;
  const text = singleLine(raw);
  if (text.length === 0 || !ALLOWED_CHARS.test(text)) return null;
  const bounded = unitsOf(text) > context.maxUnits ? cutToSentences(text, context.maxUnits) : text;
  if (bounded === null) return null;
  const isSafe = !FORBIDDEN.test(bounded) && !containsSecret(bounded);
  return isSafe && isBoundToCapability(bounded, context.ids) ? bounded : null;
}

const NONE_LINE = /(?:^|\s)NEED\s*[:：]\s*none\s*[.。]?\s*$/i;
const USE_LINE = /^USE\s*[:：]\s*(.*)$/i;

function lastLine(raw: string): string {
  const lines = raw.split(/\r?\n/).filter((line) => line.trim().length > 0);
  return (lines[lines.length - 1] ?? '').trim();
}

function useSentenceOf(text: string): string | null {
  for (const line of text.split(/\r?\n/)) {
    const match = USE_LINE.exec(line.trim());
    if (match) return match[1] ?? '';
  }
  return null;
}

/**
 * Read a triage reply (spec CA2 15.4.5). The `NEED` line is the last line; a reply without one is
 * `unparsed` and injects nothing, because guessing what a model meant is how a wrong card ships.
 * `NEED: none` is an answer, not an error.
 */
export function parseIntakeReply(raw: string, allowed: ReadonlySet<CapabilityId>): ParsedIntake {
  const none: ParsedIntake = { kind: 'none', needs: [], note: null, noteRejected: false, invalid: 0 };
  if (raw.trim().length === 0) return { ...none, kind: 'unparsed' };
  if (NONE_LINE.test(lastLine(raw))) return none;
  const split = splitNeedLine(raw, allowed);
  const hasProtocolLine = split.text !== raw;
  if (!hasProtocolLine) return { ...none, kind: 'unparsed' };
  if (split.needs.length === 0) return { ...none, invalid: split.invalid };
  const sentence = useSentenceOf(split.text);
  const note =
    sentence === null
      ? null
      : sanitizeUseNote(sentence, { ids: split.needs, maxUnits: CAPABILITY_LIMITS.useNoteMaxUnits });
  return {
    kind: 'need',
    needs: split.needs,
    note,
    noteRejected: sentence !== null && note === null,
    invalid: split.invalid,
  };
}

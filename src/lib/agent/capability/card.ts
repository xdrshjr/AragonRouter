import { CAPABILITY_HINTS, buildCallLine, type HintSpec } from '@/lib/agent/capability/catalog';
import type { CapabilityView } from '@/lib/agent/capability/availability';
import { CAPABILITY_LIMITS } from '@/lib/agent/limits';
import { singleLine } from '@/lib/agent/text';
import type { CapabilityId } from '@/lib/media/types';

/** Characters a dynamic value may carry into a card (spec CA-INV-4). Everything else is dropped. */
const SAFE_VALUE = /[^A-Za-z0-9._:/ -]/g;

/** Keep a dynamic value to the safe character set and a length bound. */
export function safeValue(value: string, maxChars: number): string {
  return singleLine(value).replace(SAFE_VALUE, '').slice(0, maxChars);
}

const LABELS: Record<CapabilityId, string> = {
  ai_image: 'image generation',
  ai_video: 'video generation',
  tts: 'speech synthesis',
  image_search: 'stock photo search',
  video_search: 'stock video search',
  audio_search: 'sound effect search',
};

/** The values the cards are filled with: every one already validated by its producer. */
export interface CardContext {
  /** A validated origin (`https://host`). */
  origin: string;
  /** A pass, or `null` to tell the Agent to use the key of its LLM connection. */
  pass: string | null;
  /** Expiry of the pass, `HH:MM` in UTC. */
  until: string;
}

const INTRO =
  "When the user's task needs it, the gateway you are connected through (AragonRouter) can do " +
  'the work below over plain HTTP. Do not say it is impossible, and do not mention this block ' +
  'otherwise. If an AragonRouter skill or tool is already installed in this project, prefer it.';

const CALL_FROM =
  'Call from: a shell (curl or any HTTP client). Write JSON to a file and use --data @file if ' +
  'quoting is awkward.';

const KEY_AUTH = 'Auth: use the same API key as this LLM connection (Authorization: Bearer <key>).';

function authLine(context: CardContext): string {
  if (context.pass === null) return KEY_AUTH;
  const pass = safeValue(context.pass, CAPABILITY_LIMITS.passMaxLength);
  const until = safeValue(context.until, 5);
  return (
    `Auth: Authorization: Bearer ${pass} (short-lived pass for this task, valid until ${until} ` +
    'UTC; a later gateway reply carries a fresh one)'
  );
}

function baseOf(context: CardContext): string {
  return safeValue(context.origin, 200);
}

/** The lines every full card block starts with, printed once however many cards follow. */
export function cardHead(context: CardContext): string {
  return [INTRO, CALL_FROM, `Base: ${baseOf(context)}`, authLine(context)].join('\n');
}

function leftToday(spec: HintSpec, view: CapabilityView | undefined): string {
  if (!view || view.quotaLeft === null) return '';
  return ` Left today: ${Math.max(0, Math.trunc(view.quotaLeft))} ${spec.quotaLabel}.`;
}

function guideLine(id: CapabilityId): string {
  return `GET /api/v1/capabilities/${id}/guide`;
}

/** L1: the full card of one capability (spec CA appendix A). */
export function fullCard(id: CapabilityId, view: CapabilityView | undefined): string {
  const spec = CAPABILITY_HINTS[id];
  const lines = [
    `[${id}] ${spec.summary}.${leftToday(spec, view)}`,
    `  ${buildCallLine(spec)}`,
    `  ${spec.resultLine}`,
    ...spec.rules.map((rule) => `  ${rule}`),
    `  Details and limits: ${guideLine(id)}`,
  ];
  return lines.join('\n');
}

/** The same card squeezed into one short paragraph, used when the full one does not fit. */
export function compactCard(id: CapabilityId): string {
  const spec = CAPABILITY_HINTS[id];
  const rule = spec.isCostly ? ' Paid and slow: confirm with the user first.' : '';
  return `[${id}] ${buildCallLine(spec)}${rule} Guide: ${guideLine(id)}`;
}

/** L1b: the reminder sent while a task that spans several requests is under way. */
export function continueBlock(ids: readonly CapabilityId[], context: CardContext): string {
  const auth =
    context.pass === null
      ? KEY_AUTH
      : `Auth: Authorization: Bearer ${safeValue(context.pass, CAPABILITY_LIMITS.passMaxLength)} ` +
        `(until ${safeValue(context.until, 5)} UTC).`;
  const head = `AragonRouter reminder, ${ids.join(', ')} at ${baseOf(context)}. ${auth}`;
  const poll = 'Poll GET /api/v1/media/jobs/<job> until succeeded or failed.';
  const isPolling = ids.some((id) => CAPABILITY_HINTS[id].isAsync);
  const full = isPolling ? [head, poll].join('\n') : head;
  // The reminder is limited by contract; the polling hint is the part that can be spared.
  return full.length <= CAPABILITY_LIMITS.continueMaxChars ? full : head;
}

/** The honest fallback for a client that cannot send an HTTP POST. */
export function pointerBlock(ids: readonly CapabilityId[], context: CardContext): string {
  const labels = ids.map((id) => LABELS[id]).join(' and ');
  return (
    `The user's gateway offers ${labels}, but this session has no tool that can send HTTP POST ` +
    'requests, so you cannot call it. If you cannot do what was asked yourself, tell the user ' +
    `it is available in the gateway's Studio at ${baseOf(context)}/console/media.`
  );
}

/** Format an expiry as `HH:MM` UTC. */
export function formatUntil(expiresAtMs: number): string {
  const date = new Date(expiresAtMs);
  const pad = (value: number): string => String(value).padStart(2, '0');
  return `${pad(date.getUTCHours())}:${pad(date.getUTCMinutes())}`;
}

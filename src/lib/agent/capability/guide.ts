import { CAPABILITY_HINTS, buildCallLine, operationOf } from '@/lib/agent/capability/catalog';
import { CAPABILITY_LIMITS } from '@/lib/agent/limits';
import type { CapabilityClientDto } from '@/lib/media/view-types';
import type { CapabilityId } from '@/lib/media/types';

/** Languages of the headings and human sentences; request shapes are protocol text either way. */
export type GuideLocale = 'en' | 'zh-CN';

export const GUIDE_LOCALES: readonly GuideLocale[] = ['en', 'zh-CN'];

const HEADINGS: Record<GuideLocale, Record<'status' | 'call' | 'result' | 'errors' | 'etiquette', string>> = {
  en: { status: 'Status', call: 'Call', result: 'Result', errors: 'Errors', etiquette: 'Etiquette' },
  'zh-CN': { status: '状态', call: '调用', result: '结果', errors: '错误处理', etiquette: '礼仪' },
};

export interface GuideInput {
  /** The capability as this caller sees it (`describeCapabilitiesFor`). */
  view: CapabilityClientDto;
  /** A validated origin, or `null` when none can be determined (then `<base>` is printed). */
  origin: string | null;
  locale: GuideLocale;
}

const LIMIT_VALUE_MAX = 300;

function statusLine(view: CapabilityClientDto): string {
  const state = view.available ? 'available' : `unavailable (${view.unavailableReason ?? 'unknown'})`;
  const { quota } = view;
  const left = quota.remaining === null ? 'unlimited' : `${quota.remaining} left`;
  return `${state}. Today: ${quota.used} used, ${left} (${quota.unit}).`;
}

function fieldLines(id: CapabilityId): string[] {
  return operationOf(CAPABILITY_HINTS[id]).fields.map((field) => {
    const kind = field.required ? 'required' : 'optional';
    const fallback = field.defaultValue === undefined ? '' : `, default ${field.defaultValue}`;
    return `- ${field.name} (${field.type}, ${kind}${fallback})`;
  });
}

/** Enumerations come from the caller's own limits, never from constants (spec CA 7.2). */
function limitLines(limits: Record<string, unknown>): string[] {
  return Object.entries(limits).map(([key, value]) => {
    const text = JSON.stringify(value) ?? 'null';
    const shown = text.length > LIMIT_VALUE_MAX ? `${text.slice(0, LIMIT_VALUE_MAX)}…` : text;
    return `- ${key}: ${shown}`;
  });
}

const ERROR_LINES: readonly string[] = [
  '- quota_exceeded: tell the user the daily quota is used up; do not retry.',
  '- upstream_rate_limited / upstream_timeout: retry once after the Retry-After header.',
  '- content_rejected: rewrite the prompt, or tell the user it was refused.',
  '- authentication_error: the pass expired; a later gateway reply carries a fresh one, or use ' +
    'the API key configured for this project.',
  '- capability_disabled: this pass does not include the capability; call GET /api/v1/capabilities.',
];

function etiquetteLines(id: CapabilityId): string[] {
  const spec = CAPABILITY_HINTS[id];
  const lines = ['- Do not generate in a loop; one result per request unless the user asks for more.'];
  if (spec.isCostly) lines.push('- Paid and slow: confirm with the user first unless they asked for it.');
  if (id.endsWith('_search')) lines.push('- Keep the required attribution (author and source) with the file.');
  return lines;
}

function exampleLine(id: CapabilityId, origin: string | null): string {
  const call = buildCallLine(CAPABILITY_HINTS[id]);
  const space = call.indexOf(' ');
  const rest = call.slice(space + 1);
  const pathEnd = rest.indexOf(' ');
  const path = rest.slice(0, pathEnd);
  const body = rest.slice(pathEnd + 1);
  const base = origin ?? '<base>';
  return `curl -X POST ${base}${path} -H "Authorization: Bearer <key-or-pass>" ` +
    `-H "Content-Type: application/json" -d '${body}'`;
}

function byteLength(text: string): number {
  return Buffer.byteLength(text, 'utf8');
}

/**
 * The L2 guide of one capability (spec CA 7.2): what is needed to use it well, in at most
 * `guideMaxBytes`. Everything comes from the documented operation, the caller's own limits and
 * quota, and fixed sentences. It never names an upstream, a credential or another account.
 */
export function renderGuide(input: GuideInput): string {
  const { view, origin, locale } = input;
  const heading = HEADINGS[locale];
  const spec = CAPABILITY_HINTS[view.id];
  const operation = operationOf(spec);
  const head = [
    `# ${view.id}: ${spec.summary}`,
    `## ${heading.status}`,
    statusLine(view),
    `## ${heading.call}`,
    `${operation.method} ${operation.path}  (Authorization: Bearer <key or pass>)`,
    ...fieldLines(view.id),
    exampleLine(view.id, origin),
    `## ${heading.result}`,
    spec.resultLine,
    `## ${heading.errors}`,
    ...ERROR_LINES,
    `## ${heading.etiquette}`,
    ...etiquetteLines(view.id),
  ];
  const limits = limitLines(view.limits);
  const fitting = [...limits];
  const compose = (): string => [...head, ...(fitting.length > 0 ? ['Limits:', ...fitting] : [])].join('\n');
  while (fitting.length > 0 && byteLength(compose()) > CAPABILITY_LIMITS.guideMaxBytes) fitting.pop();
  return compose();
}

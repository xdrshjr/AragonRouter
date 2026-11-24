import { CAPABILITY_HINTS, buildCallLine, operationOf } from '@/lib/agent/capability/catalog';
import type { ShellFlavor } from '@/lib/agent/capability/shell';
import { CAPABILITY_LIMITS } from '@/lib/agent/limits';
import type { CapabilityClientDto } from '@/lib/media/view-types';
import type { CapabilityId } from '@/lib/media/types';

/** Languages of the headings and human sentences; request shapes are protocol text either way. */
export type GuideLocale = 'en' | 'zh-CN';

export const GUIDE_LOCALES: readonly GuideLocale[] = ['en', 'zh-CN'];

/**
 * The shells a guide can teach (`?shell=`). The default is posix, which is what every client that
 * can run `curl` as-is gets; a bare PowerShell sends `curl` to `Invoke-WebRequest`, where the flags
 * of the example fail, and a GBK console mangles an inline non-ASCII body (spec CG 4.7).
 */
export const GUIDE_SHELLS: readonly ShellFlavor[] = ['posix', 'powershell'];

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
  /** The shell the Agent will type into: the example must be one command it can really run. */
  shell: ShellFlavor;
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

/**
 * The error table every capability shares. Each line says what to do next, because that is the one
 * thing a client cannot read off a code: four different situations arrive as
 * `upstream_unavailable`, so the `retryable` field is named here instead (spec CG 4.7).
 */
const ERROR_LINES: readonly string[] = [
  '- quota_exceeded: tell the user the daily quota is used up; do not retry.',
  '- upstream_rate_limited / upstream_timeout: retry once after the Retry-After header.',
  '- too_many_jobs / too_many_inflight: too many tasks are already running; wait the seconds in ' +
    'the Retry-After header, poll what is running, and do not submit again yet.',
  '- upstream_unavailable: read "retryable" in the error body. true means the request never left ' +
    'the gateway and nothing was billed, so retry once right away; false means the upstream ' +
    'already handled it, so stop and tell the user. It answers one question only: whether ' +
    'repeating this exact request is free right now.',
  '- content_rejected: rewrite the prompt, or tell the user it was refused.',
  '- authentication_error: the pass expired; a later gateway reply carries a fresh one, or use ' +
    'the API key configured for this project.',
  '- capability_disabled: this pass does not include the capability; call GET /api/v1/capabilities.',
];

/** The task-level codes: only an asynchronous capability has a job, so only it is told about them. */
const JOB_CODE_LINE =
  '- job.error.code (a failed job): submission_unknown means the submission may or may not have ' +
  'reached the upstream, so check GET /api/v1/media/jobs before submitting it again; ' +
  'upstream_generation_failed, upstream_task_expired and local_deadline_exceeded ended that job; ' +
  'asset_download_failed only needs the asset fetched again, never a new generation.';

/**
 * Why the example writes the body to a file. The first real client to use this API lost its prompt
 * to a console that re-encoded Chinese to GBK, and every media capability takes free text: the
 * inline form is the one thing that works on paper and fails in practice.
 */
const BODY_NOTE: Record<ShellFlavor, string> = {
  posix:
    'Non-ASCII bodies (Chinese, emoji): write the JSON to a UTF-8 file and send it with ' +
    "--data-binary @body.json instead of inlining it.",
  powershell:
    'Write the JSON to body.json as UTF-8 (not through the console encoding) and send it with ' +
    "--data-binary '@body.json'. Inlining Chinese in a GBK console corrupts the prompt silently.",
};

function etiquetteLines(id: CapabilityId): string[] {
  const spec = CAPABILITY_HINTS[id];
  const lines = ['- Do not generate in a loop; one result per request unless the user asks for more.'];
  if (spec.isCostly) lines.push('- Paid and slow: confirm with the user first unless they asked for it.');
  if (id.endsWith('_search')) lines.push('- Keep the required attribution (author and source) with the file.');
  return lines;
}

/**
 * The one example command. In a bare PowerShell `curl` is an alias of `Invoke-WebRequest` whose
 * `-d` means something else entirely, so the Windows form calls `curl.exe` and takes the body from
 * a file — the two differences that make the line copy-pasteable on both platforms (spec CG 4.7).
 */
function exampleLine(id: CapabilityId, origin: string | null, shell: ShellFlavor): string {
  const call = buildCallLine(CAPABILITY_HINTS[id]);
  const space = call.indexOf(' ');
  const rest = call.slice(space + 1);
  const pathEnd = rest.indexOf(' ');
  const path = rest.slice(0, pathEnd);
  const body = rest.slice(pathEnd + 1);
  const base = origin ?? '<base>';
  const headers = '-H "Authorization: Bearer <key-or-pass>" -H "Content-Type: application/json"';
  if (shell === 'powershell') {
    return `curl.exe -X POST ${base}${path} ${headers} --data-binary '@body.json'`;
  }
  return `curl -X POST ${base}${path} ${headers} -d '${body}'`;
}

function errorLines(id: CapabilityId): string[] {
  return CAPABILITY_HINTS[id].isAsync ? [...ERROR_LINES, JOB_CODE_LINE] : [...ERROR_LINES];
}

function byteLength(text: string): number {
  return Buffer.byteLength(text, 'utf8');
}

/**
 * The L2 guide of one capability (spec CA 7.2): what is needed to use it well, in at most
 * `guideMaxBytes`. Everything comes from the documented operation, the caller's own limits and
 * quota, and fixed sentences. It never names an upstream, a credential or another account.
 *
 * Over the budget the `Limits:` section is what goes (`fitting.pop()`), so anything added above must
 * keep every capability × locale × shell fit — the byte matrix is asserted, per capability.
 */
export function renderGuide(input: GuideInput): string {
  const { view, origin, locale, shell } = input;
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
    exampleLine(view.id, origin, shell),
    BODY_NOTE[shell],
    `## ${heading.result}`,
    spec.resultLine,
    `## ${heading.errors}`,
    ...errorLines(view.id),
    `## ${heading.etiquette}`,
    ...etiquetteLines(view.id),
  ];
  const limits = limitLines(view.limits);
  const fitting = [...limits];
  const compose = (): string => [...head, ...(fitting.length > 0 ? ['Limits:', ...fitting] : [])].join('\n');
  while (fitting.length > 0 && byteLength(compose()) > CAPABILITY_LIMITS.guideMaxBytes) fitting.pop();
  return compose();
}

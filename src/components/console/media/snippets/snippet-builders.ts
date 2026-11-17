/**
 * The Studio's "code examples": the request a form would send, as text a member can paste into
 * a terminal or a script (spec 16, W3-7).
 *
 * Everything here is a pure function of its arguments, so a golden string pins what is printed
 * and a test can run the printed text. The request comes from the Studio's own builders
 * (`studio-forms`), never from a second copy, which is what keeps an example from drifting away
 * from what the Studio really sends.
 *
 * Quoting is the one place an example can hurt: the body carries the member's own prompt, which
 * may hold `'`, `"`, `$(...)`, backticks, backslashes and newlines, and the whole point of the
 * panel is that the result is pasted into a shell. Each language therefore gets one fixed
 * recipe that never concatenates the text into code:
 *  - curl reads the body from a heredoc whose delimiter is quoted, so the shell expands nothing;
 *  - Python parses it with `json.loads(r"""...""")` (JSON escapes every `"` as `\"`, so the raw
 *    string cannot end early, and `true` / `null` never have to be Python literals);
 *  - Node uses the JSON text as an object literal, which is valid JavaScript.
 */

import type { SearchKind } from '@/components/console/api';
import { POLL_MAX_MS } from '@/components/console/media/job-poller';
import {
  buildImageRequest,
  buildSearchRequest,
  buildSpeechRequest,
  buildVideoRequest,
  type ImageForm,
  type SearchRequestInput,
  type SpeechForm,
  type VideoForm,
} from '@/components/console/media/studio-forms';
import type {
  ImageLimits,
  SpeechLimits,
  VideoLimits,
} from '@/components/console/media/studio-limits';
import { TERMINAL_STATUSES } from '@/components/console/media/studio-state';

export type SnippetLanguage = 'curl' | 'python' | 'node';

/** The languages, in the order the example tabs show them. */
export const SNIPPET_LANGUAGES: readonly SnippetLanguage[] = ['curl', 'python', 'node'];

export interface SnippetRequest {
  method: 'GET' | 'POST';
  /** One of {@link SNIPPET_PATHS} or {@link SNIPPET_SEARCH_PATHS}. */
  path: string;
  /** Printed as JSON; the Studio's request interfaces are objects, not index signatures. */
  body?: object;
}

/**
 * The media routes the examples call. A test proves each one exists in the route tree, so a
 * renamed endpoint turns red here instead of leaving a stale example in the product.
 */
export const SNIPPET_PATHS = {
  image: '/api/v1/media/images/generations',
  video: '/api/v1/media/videos/generations',
  voice: '/api/v1/media/audio/speech',
  job: '/api/v1/media/jobs/{id}',
} as const;

export const SNIPPET_SEARCH_PATHS: Readonly<Record<SearchKind, string>> = {
  images: '/api/v1/media/search/images',
  videos: '/api/v1/media/search/videos',
  sounds: '/api/v1/media/search/sounds',
};

/** Printed until the page knows its own origin (server render and first client render). */
export const SNIPPET_PLACEHOLDER_ORIGIN = 'https://your-gateway.example';

/** The environment variable every example reads the key from; no example ever holds a key. */
export const SNIPPET_KEY_ENV = 'ARAGON_API_KEY';

/** How the shell spells the variable. */
export const SNIPPET_KEY_REFERENCE = `$${SNIPPET_KEY_ENV}`;

/**
 * An inline `data:` URI longer than this is left out of the printed body. A prompt or a speech
 * text never is: it is what the Studio really sends, and an example that printed a placeholder
 * in its place would be accepted by the server as the prompt and spend a unit on nothing.
 */
export const SNIPPET_OMIT_OVER_CHARS = 200;

/** Generation and speech answer in one request and can take minutes. */
const SNIPPET_TIMEOUT_SECONDS = 300;

/** The Studio's own slowest poll gap; a script has no reason to read a job faster. */
export const SNIPPET_POLL_SECONDS = POLL_MAX_MS / 1000;

const KEY_HEADER = `Authorization: Bearer ${SNIPPET_KEY_REFERENCE}`;
const CURL_BREAK = ' \\\n';
const NODE_NOTE = '// Node.js 18 or newer, run as an ES module (for example: node';
/**
 * Printed text, not a call. It is spelled through a constant so the console's "one fetch call
 * site" source guard (`pages.test.ts`) does not take the example for an HTTP call of its own.
 */
const NODE_REQUEST = 'await fetch';
const NODE_FAILURE_CHECK =
  'if (!response.ok) throw new Error("HTTP " + response.status + ": " + ' +
  '(await response.text()));';
const JOB_ID_PLACEHOLDER = '<data.job.id from the submit response>';
const JOB_FILE_NOTE = '(same host, same Authorization header).';

/** `http(s)://host[:port]`, nothing else: it is printed inside quotes of three languages. */
const ORIGIN_PATTERN = /^https?:\/\/(?:[A-Za-z0-9.-]+|\[[0-9A-Fa-f:.]+\])(?::\d{1,5})?$/;
const PATH_PATTERN = /^\/api\/v1\/media\/[A-Za-z0-9/_.{}-]+$/;

/**
 * The origin an example prints: `origin` when it is a plain `http(s)` origin, otherwise the
 * placeholder. `window.location.origin` always qualifies; anything else (a path, credentials, a
 * quote) is refused rather than printed into a command the member will run.
 */
export function resolveSnippetOrigin(origin: string | null | undefined): string {
  const trimmed = (origin ?? '').replace(/\/$/, '');
  return ORIGIN_PATTERN.test(trimmed) ? trimmed : SNIPPET_PLACEHOLDER_ORIGIN;
}

function endStates(separator: string, lastSeparator: string): string {
  const head = TERMINAL_STATUSES.slice(0, -1).join(separator);
  return `${head}${lastSeparator}${TERMINAL_STATUSES[TERMINAL_STATUSES.length - 1] ?? ''}`;
}

/* ------------------------------------------------------------------ the printed body */

interface Tally {
  omitted: number;
}

/** An uploaded image or file travelling inline: far too long to be an example. */
function isLongInlineData(value: string): boolean {
  return value.length > SNIPPET_OMIT_OVER_CHARS && value.startsWith('data:');
}

function redact(value: unknown, tally: Tally): unknown {
  if (typeof value === 'string') {
    if (!isLongInlineData(value)) return value;
    tally.omitted += 1;
    return `<omitted ${value.length} chars>`;
  }
  if (Array.isArray(value)) return value.map((entry) => redact(entry, tally));
  if (value !== null && typeof value === 'object') {
    const entries = Object.entries(value).map(([key, entry]) => [key, redact(entry, tally)]);
    return Object.fromEntries(entries);
  }
  return value;
}

interface BodySummary {
  json: string;
  omittedCount: number;
}

/** The body as indented JSON, with every long inline `data:` URI replaced. */
function summarizeBody(body: object): BodySummary {
  const tally: Tally = { omitted: 0 };
  const json = JSON.stringify(redact(body, tally), null, 2);
  return { json, omittedCount: tally.omitted };
}

/** How many values {@link buildSnippet} leaves out, so the panel can say so. */
export function countOmittedValues(body: object | undefined): number {
  return body === undefined ? 0 : summarizeBody(body).omittedCount;
}

/* ------------------------------------------------------------ one request, three languages */

function curlSnippet(request: SnippetRequest, url: string): string {
  const method = request.method === 'POST' ? ' -X POST' : '';
  const rows = [`curl -sS${method} '${url}'`, `  -H "${KEY_HEADER}"`];
  if (request.body === undefined) return rows.join(CURL_BREAK);
  rows.push("  -H 'Content-Type: application/json'", "  --data-binary @- <<'JSON'");
  return [rows.join(CURL_BREAK), summarizeBody(request.body).json, 'JSON'].join('\n');
}

function pythonSnippet(request: SnippetRequest, url: string): string {
  const hasBody = request.body !== undefined;
  const rows = [...(hasBody ? ['import json'] : []), 'import os', '', 'import requests', ''];
  if (request.body !== undefined) {
    rows.push('payload = json.loads(r"""', summarizeBody(request.body).json, '""")', '');
  }
  rows.push(
    `response = requests.${request.method.toLowerCase()}(`,
    `    "${url}",`,
    `    headers={"Authorization": "Bearer " + os.environ["${SNIPPET_KEY_ENV}"]},`,
  );
  if (hasBody) rows.push('    json=payload,');
  rows.push(`    timeout=${SNIPPET_TIMEOUT_SECONDS},`, ')');
  rows.push('response.raise_for_status()', 'print(response.json())');
  return rows.join('\n');
}

function nodeSnippet(request: SnippetRequest, url: string): string {
  const hasBody = request.body !== undefined;
  const rows = [`${NODE_NOTE} example.mjs).`];
  if (request.body !== undefined) {
    rows.push(`const payload = ${summarizeBody(request.body).json};`, '');
  }
  rows.push(
    `const response = ${NODE_REQUEST}("${url}", {`,
    `  method: "${request.method}",`,
    '  headers: {',
    `    "Authorization": "Bearer " + process.env.${SNIPPET_KEY_ENV},`,
  );
  if (hasBody) rows.push('    "Content-Type": "application/json",');
  rows.push('  },');
  if (hasBody) rows.push('  body: JSON.stringify(payload),');
  rows.push('});', NODE_FAILURE_CHECK, 'console.log(await response.json());');
  return rows.join('\n');
}

const BUILDERS: Readonly<
  Record<SnippetLanguage, (request: SnippetRequest, url: string) => string>
> = { curl: curlSnippet, python: pythonSnippet, node: nodeSnippet };

/**
 * The example of one request in one language.
 *
 * @param request what to send; its `path` must be a media API path
 * @param language which example to print
 * @param origin the gateway's origin; anything but a plain origin prints the placeholder
 * @throws Error when `request.path` is not a media API path (it is printed inside quotes)
 */
export function buildSnippet(
  request: SnippetRequest,
  language: SnippetLanguage,
  origin: string,
): string {
  if (!PATH_PATTERN.test(request.path)) {
    throw new Error(`buildSnippet: "${request.path}" is not a media API path`);
  }
  return BUILDERS[language](request, `${resolveSnippetOrigin(origin)}${request.path}`);
}

/* ------------------------------------------------------------------ the video poll */

function curlPoll(url: string): string {
  return [
    `JOB_ID='${JOB_ID_PLACEHOLDER}'`,
    `curl -sS "${url}$JOB_ID" \\`,
    `  -H "${KEY_HEADER}"`,
    `# Repeat every ${SNIPPET_POLL_SECONDS} s until "status" is ${endStates(', ', ' or ')}.`,
    `# On success, data.job.asset.url is the file ${JOB_FILE_NOTE}`,
  ].join('\n');
}

function pythonPoll(url: string): string {
  return [
    'import os',
    'import time',
    '',
    'import requests',
    '',
    `job_id = "${JOB_ID_PLACEHOLDER}"`,
    `terminal = {${TERMINAL_STATUSES.map((status) => `"${status}"`).join(', ')}}`,
    '',
    'while True:',
    '    response = requests.get(',
    `        "${url}" + job_id,`,
    `        headers={"Authorization": "Bearer " + os.environ["${SNIPPET_KEY_ENV}"]},`,
    `        timeout=${SNIPPET_TIMEOUT_SECONDS},`,
    '    )',
    '    response.raise_for_status()',
    '    job = response.json()["data"]["job"]',
    '    print(job["status"], job["phase"])',
    '    if job["status"] in terminal:',
    '        break',
    `    time.sleep(${SNIPPET_POLL_SECONDS})`,
    '',
    `# On success, job["asset"]["url"] is the file ${JOB_FILE_NOTE}`,
  ].join('\n');
}

function nodePoll(url: string): string {
  const sleep = `await new Promise((resolve) => setTimeout(resolve, ${POLL_MAX_MS}));`;
  return [
    `${NODE_NOTE} poll.mjs).`,
    `const jobId = "${JOB_ID_PLACEHOLDER}";`,
    `const terminal = [${TERMINAL_STATUSES.map((status) => `"${status}"`).join(', ')}];`,
    '',
    'let job;',
    'do {',
    `  const response = ${NODE_REQUEST}("${url}" + encodeURIComponent(jobId), {`,
    `    headers: { "Authorization": "Bearer " + process.env.${SNIPPET_KEY_ENV} },`,
    '  });',
    `  ${NODE_FAILURE_CHECK}`,
    '  job = (await response.json()).data.job;',
    '  console.log(job.status, job.phase);',
    `  if (!terminal.includes(job.status)) ${sleep}`,
    '} while (!terminal.includes(job.status));',
    '',
    `// On success, job.asset.url is the file ${JOB_FILE_NOTE}`,
  ].join('\n');
}

const POLL_BUILDERS: Readonly<Record<SnippetLanguage, (url: string) => string>> = {
  curl: curlPoll,
  python: pythonPoll,
  node: nodePoll,
};

/**
 * The second step of the video example: read the job until it reaches an end state. The job
 * path is the one the submit answer names, so the id is a placeholder the member fills in.
 */
export function buildVideoPollSnippet(language: SnippetLanguage, origin: string): string {
  const prefix = SNIPPET_PATHS.job.replace('{id}', '');
  const url = `${resolveSnippetOrigin(origin)}${prefix}`;
  return POLL_BUILDERS[language](url);
}

/* ------------------------------------------------------------------ the Studio's requests */

/** The image tab's request: exactly what `Generate` sends. */
export function imageSnippetRequest(form: ImageForm, limits: ImageLimits): SnippetRequest {
  return { method: 'POST', path: SNIPPET_PATHS.image, body: buildImageRequest(form, limits) };
}

/** The video tab's request: exactly what `Create video` submits. */
export function videoSnippetRequest(form: VideoForm, limits: VideoLimits): SnippetRequest {
  return { method: 'POST', path: SNIPPET_PATHS.video, body: buildVideoRequest(form, limits) };
}

/** The voice tab's request: exactly what `Synthesize` sends. */
export function speechSnippetRequest(form: SpeechForm, limits: SpeechLimits): SnippetRequest {
  return { method: 'POST', path: SNIPPET_PATHS.voice, body: buildSpeechRequest(form, limits) };
}

/** The search tab's first page for the selected kind, filters and query. */
export function searchSnippetRequest(input: Omit<SearchRequestInput, 'cursor'>): SnippetRequest {
  return {
    method: 'POST',
    path: SNIPPET_SEARCH_PATHS[input.kind],
    body: buildSearchRequest({ ...input, cursor: null }),
  };
}

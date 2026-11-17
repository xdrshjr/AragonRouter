import { vi } from 'vitest';
import {
  startStubProxy,
  startStubUpstream,
  type StubProxy,
  type StubUpstream,
  type TunnelBehaviour,
  type UpstreamReply,
} from '../../../egress-stub';
import { pngOfLength } from '../../assets/fixtures';
import {
  networkError,
  speechAudio,
  ttsBody,
  ttsFrameLine,
} from '../gateway-fixtures';
import type { CapabilityKey } from './verdicts';

/**
 * The wire of the matrix: a scripted upstream world that is the same whether a call leaves
 * directly (a stubbed `fetch`) or through a node (real sockets: a `CONNECT` proxy in front of
 * real HTTP servers, `egress-stub.ts`).
 *
 * A failure point is a script: per ROLE (the primary upstream, the secondary one, the CDN) a
 * list of steps, one per attempt in arrival order; the last step repeats. The script is also
 * the matrix's ground truth about the wire: it counts what each role really received, which is
 * what I1 compares with the verdict table.
 */

export type Role = 'primary' | 'secondary' | 'cdn';
export const ROLES: readonly Role[] = ['primary', 'secondary', 'cdn'];

export type Step =
  | { kind: 'ok' }
  | { kind: 'status'; status: number; headers?: Record<string, string>; body?: string }
  /** The request never left: a refused connection, or a refused tunnel. */
  | { kind: 'dial-fail' }
  /** The request was received in full and the connection died before any answer. */
  | { kind: 'cut' }
  /** The request was received and nothing ever comes back. */
  | { kind: 'hang' }
  /** A 200 whose speech stream carries one audio frame and then a failure frame. */
  | { kind: 'stream-break' }
  /** A 200 whose speech stream carries one audio frame and is then still arriving. */
  | { kind: 'stream-stall' };

export const OK: Step = { kind: 'ok' };

export const MODERATION_BODY = JSON.stringify({
  error: { code: 'SensitiveContentDetected', message: 'sensitive content' },
});

/** What a failed upstream says: it echoes the keys and its own address, which must never leak. */
export function baitBody(secrets: readonly string[], origin: string): string {
  const [first = '', second = ''] = secrets;
  return JSON.stringify({
    error: {
      code: 'UpstreamFailure',
      message: `request to ${origin} refused for key ${first}; Authorization: Bearer ${second}`,
    },
  });
}

export type Steps = Partial<Record<Role, readonly Step[]>>;

export class Script {
  readonly delivered: Record<Role, number> = { primary: 0, secondary: 0, cdn: 0 };
  readonly attempts: Record<Role, number> = { primary: 0, secondary: 0, cdn: 0 };
  readonly consumed: Record<Role, Step[]> = { primary: [], secondary: [], cdn: [] };
  private readonly waiters: Array<{ role: Role; count: number; wake: () => void }> = [];

  constructor(private readonly steps: Steps) {}

  /** The step of the next attempt on `role`; the last step of its list repeats. */
  next(role: Role): Step {
    const step = this.peek(role);
    this.attempts[role] += 1;
    this.consumed[role].push(step);
    return step;
  }

  /** The step the next attempt will take, without taking it. */
  peek(role: Role): Step {
    const list = this.steps[role] ?? [OK];
    return list[Math.min(this.attempts[role], list.length - 1)] as Step;
  }

  deliver(role: Role): void {
    this.delivered[role] += 1;
    for (const waiter of this.waiters.filter((entry) => entry.role === role)) {
      if (this.delivered[role] >= waiter.count) waiter.wake();
    }
  }

  /** Resolves once `role` has received `count` requests. */
  whenDelivered(role: Role, count: number): Promise<void> {
    if (this.delivered[role] >= count) return Promise.resolve();
    return new Promise((wake) => this.waiters.push({ role, count, wake }));
  }
}

/* ------------------------------------------------------------------ answers */

export interface Answer {
  status: number;
  body: string | Uint8Array;
  headers: Record<string, string>;
  /** Send the body and keep the response open: the answer is still arriving. */
  stall?: boolean;
}

export interface AnswerContext {
  capability: CapabilityKey;
  /** Where the artifact of an answer lives, e.g. `http://cdn.stub` (with the port on nodes). */
  artifactBase: string;
  secrets: readonly string[];
  origin: (role: Role) => string;
  /** Makes every generated artifact unique, so two files never share a hash. */
  sequence: { value: number };
}

/** Big enough to overflow the 64 bytes a nearly full account has left. */
const ARTIFACT_BYTES = 256;
const JSON_HEADERS = { 'content-type': 'application/json' };

function json(payload: unknown): Answer {
  return { status: 200, body: JSON.stringify(payload), headers: JSON_HEADERS };
}

function photo(id: string): Record<string, unknown> {
  const url = `https://images.unsplash.com/${id}`;
  return {
    id,
    description: id,
    width: 640,
    height: 480,
    color: '#336699',
    urls: { small: `${url}?s`, regular: `${url}?r`, full: url },
    user: { name: 'Ann', username: 'ann' },
    links: { html: `https://unsplash.com/photos/${id}` },
  };
}

function searchPage(capability: CapabilityKey): Answer {
  if (capability === 'search_videos') {
    const file = { link: 'https://videos.pexels.com/v/1.mp4', width: 1280, height: 720 };
    const video = { id: 1, url: 'https://www.pexels.com/video/1/', image: 'https://i/p.jpg' };
    return json({ total_results: 1, videos: [{ ...video, duration: 8, video_files: [file] }] });
  }
  if (capability === 'search_sounds') {
    const sound = {
      id: 7,
      name: 'rain.wav',
      username: 'Cy',
      duration: 4.5,
      previews: { 'preview-hq-mp3': 'https://cdn.freesound.org/previews/7.mp3' },
    };
    return json({ count: 1, results: [sound] });
  }
  return json({ total: 1, total_pages: 1, results: [photo('p1')] });
}

type SpeechEnding = 'complete' | 'broken' | 'stalled';

function speechFrames(ending: SpeechEnding): Answer {
  const audio = ttsFrameLine(0, speechAudio());
  const failure = ttsFrameLine(55_000_001, undefined, 'internal failure');
  const headers = { 'content-type': 'application/x-ndjson' };
  if (ending === 'stalled') return { status: 200, body: ttsBody(audio), headers, stall: true };
  const last = ending === 'broken' ? failure : ttsFrameLine(20_000_000);
  return { status: 200, body: ttsBody(audio, last), headers };
}

/** The normal answer of an upstream instance to the call of this capability. */
function okAnswer(context: AnswerContext, ending: SpeechEnding): Answer {
  context.sequence.value += 1;
  const n = context.sequence.value;
  switch (context.capability) {
    case 'image':
    case 'batch':
      return json({ data: [{ url: `${context.artifactBase}/out/${n}.png` }] });
    case 'speech':
    case 'stream':
      return speechFrames(ending);
    case 'video':
      return json({ id: `cgt-${n}` });
    default:
      return searchPage(context.capability);
  }
}

/** The artifact a CDN serves; its bytes are unique per request. */
function artifactAnswer(context: AnswerContext): Answer {
  context.sequence.value += 1;
  const bytes = pngOfLength(ARTIFACT_BYTES, context.sequence.value);
  return { status: 200, body: bytes, headers: { 'content-type': 'image/png' } };
}

const ENDING_OF: Partial<Record<Step['kind'], SpeechEnding>> = {
  'stream-break': 'broken',
  'stream-stall': 'stalled',
};

/**
 * The answer a delivered request gets for its step; `null` means it is never answered.
 * (A `cut` is answered too: the connection dies, so nobody reads it.)
 */
export function answerFor(role: Role, step: Step, context: AnswerContext): Answer | null {
  if (step.kind === 'hang') return null;
  if (step.kind === 'status') {
    const body = step.body ?? baitBody(context.secrets, context.origin(role));
    return { status: step.status, body, headers: { ...JSON_HEADERS, ...step.headers } };
  }
  if (role === 'cdn') return artifactAnswer(context);
  return okAnswer(context, ENDING_OF[step.kind] ?? 'complete');
}

/* ------------------------------------------------------------------ direct */

const HOSTS: Readonly<Record<string, Role>> = { 'p0.stub': 'primary', 'p1.stub': 'secondary' };

export function roleOfHost(host: string): Role {
  return HOSTS[host] ?? 'cdn';
}

function abortReason(signal: AbortSignal): unknown {
  return signal.reason ?? new DOMException('This operation was aborted', 'AbortError');
}

/** A body that has sent what it had and ends with an error when the call is abandoned. */
function stalledBody(bytes: string | Uint8Array, signal: AbortSignal | undefined): ReadableStream {
  return new ReadableStream({
    start(controller) {
      controller.enqueue(typeof bytes === 'string' ? new TextEncoder().encode(bytes) : bytes);
      if (!signal) return;
      const fail = (): void => controller.error(abortReason(signal));
      signal.addEventListener('abort', fail, { once: true });
    },
  });
}

function toResponse(answer: Answer, signal: AbortSignal | undefined): Response {
  const body = answer.stall
    ? stalledBody(answer.body, signal)
    : typeof answer.body === 'string'
      ? answer.body
      : new Uint8Array(answer.body);
  return new Response(body, { status: answer.status, headers: answer.headers });
}

/** Stand in for the global `fetch`: every outbound call of a direct plan lands here. */
export function installDirectWire(script: Script, context: AnswerContext): void {
  const scripted = async (input: unknown, init: RequestInit = {}): Promise<Response> => {
    const role = roleOfHost(new URL(input instanceof URL ? input.href : String(input)).hostname);
    const signal = init.signal ?? undefined;
    if (signal?.aborted) throw abortReason(signal);
    const step = script.next(role);
    if (step.kind === 'dial-fail') throw networkError('ECONNREFUSED');
    script.deliver(role);
    if (step.kind === 'cut') throw networkError('ECONNRESET');
    const answer = answerFor(role, step, context);
    if (answer) return toResponse(answer, signal);
    return new Promise<Response>((_resolve, reject) => {
      signal?.addEventListener('abort', () => reject(abortReason(signal)), { once: true });
    });
  };
  vi.stubGlobal('fetch', scripted);
}

/* ------------------------------------------------------------------ nodes */

export interface NodeWire {
  ports: Readonly<Record<Role, number>>;
  proxies: readonly StubProxy[];
  /** Point the shared servers at this case's script. */
  arm(script: Script, context: AnswerContext): void;
  close(): Promise<void>;
}

/**
 * What a request that reached an upstream is answered with. A `cut` drops the connection; the
 * rest follow `answerFor`. Steps are taken when the request ARRIVES, not when the tunnel is
 * dialled: a node reuses an open tunnel, so one dial can carry several attempts.
 */
function toReply(role: Role, step: Step, context: AnswerContext): UpstreamReply {
  if (step.kind === 'cut') return 'cut';
  const answer = answerFor(role, step, context);
  return answer ?? 'hang';
}

/**
 * Three real HTTP servers (primary, secondary, CDN) behind two real `CONNECT` proxies. They
 * are started once per test file; a case only re-arms them with its own script, so the real
 * sockets cost nothing per case.
 */
export async function startNodeWire(): Promise<NodeWire> {
  const armed: { script: Script | null; context: AnswerContext | null } = {
    script: null,
    context: null,
  };
  const upstreams = {} as Record<Role, StubUpstream>;
  for (const role of ROLES) {
    upstreams[role] = await startStubUpstream(() => {
      const { script, context } = armed;
      if (!script || !context) return { status: 500, body: 'the wire is not armed' };
      const step = script.next(role);
      script.deliver(role);
      return toReply(role, step, context);
    });
  }
  const roleOfPort = (port: number): Role =>
    ROLES.find((role) => upstreams[role].port === port) ?? 'cdn';
  /** Only a refused tunnel is decided at dial time; it spends the attempt that was refused. */
  const behaviourFor = (port: number): TunnelBehaviour => {
    const { script } = armed;
    const role = roleOfPort(port);
    if (script?.peek(role).kind !== 'dial-fail') return 'tunnel';
    script.next(role);
    return 'refuse';
  };
  const proxies = [await startStubProxy(behaviourFor), await startStubProxy(behaviourFor)];
  return {
    ports: {
      primary: upstreams.primary.port,
      secondary: upstreams.secondary.port,
      cdn: upstreams.cdn.port,
    },
    proxies,
    arm: (script, context) => {
      armed.script = script;
      armed.context = context;
    },
    close: async () => {
      armed.script = null;
      await Promise.all(proxies.map((proxy) => proxy.close()));
      await Promise.all(ROLES.map((role) => upstreams[role].close()));
    },
  };
}

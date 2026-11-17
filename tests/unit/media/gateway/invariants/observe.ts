import { vi } from 'vitest';
import { queryAll } from '@/lib/db';
import type { CapabilityId, MediaCaller } from '@/lib/media/types';
import { quotaUsed } from '../../api/fixtures';
import { listFiles } from '../../assets/fixtures';
import type { Held, Scenario } from './scenario';
import type { CaseSpec } from './spec';
import type { FailurePoint } from './verdicts';
import type { Script } from './wire';

/**
 * Everything the six invariants look at, read back from the real database, the real disk and
 * the response the real route handler built.
 */

/** The design's total budget of one speech stream (W3-5 d): a number, not read from the code. */
const STREAM_BUDGET_MS = 300_000;
const DECODER = new TextDecoder('latin1');

export interface Counters {
  inflight: number;
  submitting: number;
}

type SlotMaps = { inflight: Map<string, number>; submitting: Map<string, number> };

/** The concurrency counters live on `globalThis` under a registered symbol (spec RX-10). */
export function slotMaps(): SlotMaps | undefined {
  const holder = globalThis as unknown as Record<symbol, SlotMaps | undefined>;
  return holder[Symbol.for('aragon-router.media.concurrency')];
}

export function countersNow(): Counters {
  const total = (map: Map<string, number> | undefined): number =>
    [...(map?.values() ?? [])].reduce((sum, value) => sum + value, 0);
  const maps = slotMaps();
  return { inflight: total(maps?.inflight), submitting: total(maps?.submitting) };
}

export type StreamOutcome = 'complete' | 'errors' | 'cancelled';

export interface Observation {
  spec: CaseSpec;
  status: number;
  headers: Headers;
  bodyText: string;
  json: Record<string, unknown> | null;
  /** A streamed answer: slots held while it was open, and how it ended. */
  stream: { slotsWhileOpen: number; outcome: StreamOutcome } | null;
  script: Script;
  usedBefore: number;
  usedAfter: number;
  /** An administrator's quota counter does not move. */
  isQuotaExempt: boolean;
  held: Held;
  counters: Counters;
  /** Fake timers still pending after a stream ended; `null` when the case runs real ones. */
  timersLeft: number | null;
  files: string[];
  filesBefore: string[];
  assetPaths: string[];
  assetPathsBefore: string[];
  jobsBefore: number;
  jobsAfter: number;
  logs: Array<Record<string, unknown>>;
  /** Everything a client must never see in a body or a header. */
  needles: string[];
}

export interface RowSnapshot {
  paths: string[];
  jobs: number;
}

export function snapshotRows(): RowSnapshot {
  const rows = queryAll<{ storage_path: string }>('SELECT storage_path FROM media_assets');
  const jobs = queryAll<{ total: number }>('SELECT COUNT(*) AS total FROM media_jobs')[0];
  return { paths: rows.map((row) => row.storage_path).sort(), jobs: Number(jobs?.total ?? 0) };
}

export interface StreamHooks {
  /** Hang up: the request's own signal aborts. */
  abort(): void;
}

/**
 * What the caller of a stream does once the first audio has arrived. The upstream is still
 * sending (`stream-stall`), so each of these ends the stream before the upstream does.
 */
async function actOnFirstChunk(
  failure: FailurePoint,
  reader: ReadableStreamDefaultReader<Uint8Array>,
  hooks: StreamHooks,
): Promise<boolean> {
  if (failure === 'stream_cancel') {
    await reader.cancel();
    return true;
  }
  if (failure === 'stream_abort') hooks.abort();
  if (failure === 'stream_budget') await vi.advanceTimersByTimeAsync(STREAM_BUDGET_MS);
  return false;
}

async function drainStream(
  response: Response,
  failure: FailurePoint,
  hooks: StreamHooks,
): Promise<{ text: string; outcome: StreamOutcome }> {
  const reader = (response.body as ReadableStream<Uint8Array>).getReader();
  const chunks: Uint8Array[] = [];
  const text = (): string => chunks.map((chunk) => DECODER.decode(chunk)).join('');
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) return { text: text(), outcome: 'complete' };
      chunks.push(value);
      const isFirst = chunks.length === 1;
      if (isFirst && (await actOnFirstChunk(failure, reader, hooks))) {
        return { text: text(), outcome: 'cancelled' };
      }
    }
  } catch {
    return { text: text(), outcome: 'errors' };
  }
}

function isAudioStream(response: Response): boolean {
  return response.status === 200 && response.headers.get('content-type') === 'audio/mpeg';
}

function parseJson(text: string): Record<string, unknown> | null {
  try {
    return JSON.parse(text) as Record<string, unknown>;
  } catch {
    return null;
  }
}

export interface Subject {
  spec: CaseSpec;
  scenario: Scenario;
  script: Script;
  caller: MediaCaller;
  capabilityId: CapabilityId;
  assetsRoot: string;
  needles: string[];
  hooks: StreamHooks;
  isTimed: boolean;
}

export interface Before {
  used: number;
  rows: RowSnapshot;
  files: string[];
}

export function takeBefore(
  subject: Pick<Subject, 'caller' | 'capabilityId' | 'assetsRoot'>,
): Before {
  return {
    used: quotaUsed(subject.caller, subject.capabilityId),
    rows: snapshotRows(),
    files: listFiles(subject.assetsRoot),
  };
}

async function readBody(subject: Subject, response: Response) {
  if (!isAudioStream(response)) {
    return { text: await response.text(), stream: null };
  }
  const slotsWhileOpen = countersNow().inflight;
  const drained = await drainStream(response, subject.spec.failure, subject.hooks);
  return { text: drained.text, stream: { slotsWhileOpen, outcome: drained.outcome } };
}

/** Read the response to its end, then everything the call left behind. */
export async function observe(
  subject: Subject,
  before: Before,
  response: Response,
): Promise<Observation> {
  const { text, stream } = await readBody(subject, response);
  const rows = snapshotRows();
  const columns = queryAll<{ name: string }>('PRAGMA table_info(request_logs)');
  return {
    spec: subject.spec,
    status: response.status,
    headers: response.headers,
    bodyText: text,
    json: stream ? null : parseJson(text),
    stream,
    script: subject.script,
    usedBefore: before.used,
    usedAfter: quotaUsed(subject.caller, subject.capabilityId),
    isQuotaExempt: subject.caller.isAdmin,
    held: subject.scenario.held ?? { inflight: 0, submitting: 0 },
    counters: countersNow(),
    timersLeft: subject.isTimed ? vi.getTimerCount() : null,
    files: listFiles(subject.assetsRoot),
    filesBefore: before.files,
    assetPaths: rows.paths,
    assetPathsBefore: before.rows.paths,
    jobsBefore: before.rows.jobs,
    jobsAfter: rows.jobs,
    logs: queryAll<Record<string, unknown>>(
      'SELECT * FROM request_logs ORDER BY created_at ASC, rowid ASC',
    ),
    needles: subject.needles,
  };
}

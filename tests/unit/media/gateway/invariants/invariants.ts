import { expect } from 'vitest';
import type { Observation } from './observe';
import { nameOf } from './spec';
import type { Role } from './wire';
import type { Route, Verdict } from './verdicts';

/**
 * The six invariants of W3-4, asserted for every case against the verdict table.
 *
 *  I1 paid POSTs received by the upstreams = the verdict (after-send failures never repeat)
 *  I2 quota counter gain = reserved - allowed refund
 *  I3 concurrency slots back to what they were, and held while a stream is open
 *  I4 disk and rows agree: no orphan file, no dangling row, no `.part`
 *  I5 one log row per call (or none where §5.4 says none), agreeing with the response
 *  I6 nothing an operator knows leaks into a body or a header
 */

const ITEMS_OF_A_BATCH = 3;

/** How the call moved on, read off what the wire saw (never off what the code reports). */
export function observedRoute(observation: Observation): Route {
  const { attempts, consumed } = observation.script;
  if (attempts.secondary > 0) return 'upstream';
  const lead: Role = observation.spec.capability === 'ingest' ? 'cdn' : 'primary';
  const items = observation.spec.capability === 'batch' ? ITEMS_OF_A_BATCH : 1;
  if (attempts[lead] - items <= 0) return 'none';
  const isUnsent = (kind: string): boolean => kind === 'dial-fail' || kind === 'cut';
  const wasReplayed = consumed[lead].some((step) => isUnsent(step.kind));
  return wasReplayed ? 'redial' : 'key';
}

function label(observation: Observation, rule: string): string {
  return `${nameOf(observation.spec)} :: ${rule}`;
}

function assertDeliveries(observation: Observation, verdict: Verdict): void {
  const { delivered } = observation.script;
  const seen = [delivered.primary, delivered.secondary] as const;
  const rule = label(observation, 'I1 upstream calls received');
  if (typeof verdict.delivered === 'number') {
    expect(seen[0] + seen[1], rule).toBe(verdict.delivered);
  } else {
    expect([...seen], rule).toEqual([...verdict.delivered]);
  }
  expect(delivered.cdn, label(observation, 'I1 artifact downloads received')).toBe(verdict.cdn);
  if (verdict.route !== 'any') {
    expect(observedRoute(observation), label(observation, 'I1 how the call moved on')).toBe(
      verdict.route,
    );
  }
}

function assertQuota(observation: Observation, verdict: Verdict): void {
  const gained = observation.usedAfter - observation.usedBefore;
  // An administrator is exempt: the counter never moves, whatever the call consumed.
  const expected = observation.isQuotaExempt ? 0 : verdict.reserved - verdict.refunded;
  expect(gained, label(observation, 'I2 quota units consumed')).toBe(expected);
}

function assertSlots(observation: Observation): void {
  const { held, counters, stream } = observation;
  expect(counters, label(observation, 'I3 slots after the call')).toEqual(held);
  if (stream) {
    expect(stream.slotsWhileOpen, label(observation, 'I3 slot held while the stream is open')).toBe(
      held.inflight + 1,
    );
  }
  if (stream && observation.timersLeft !== null) {
    expect(observation.timersLeft, label(observation, 'I3 no timer outlives the stream')).toBe(0);
  }
}

function assertDiskAndRows(observation: Observation, verdict: Verdict): void {
  const distinct = (paths: string[]): string[] => [...new Set(paths)].sort();
  const rule = label(observation, 'I4 disk and rows');
  expect(observation.files.filter((file) => file.endsWith('.part')), rule).toEqual([]);
  expect(observation.files, `${rule} (files vs rows)`).toEqual(distinct(observation.assetPaths));
  expect(observation.filesBefore, `${rule} (before the call)`).toEqual(
    distinct(observation.assetPathsBefore),
  );
  expect(
    observation.assetPaths.length - observation.assetPathsBefore.length,
    label(observation, 'I4 asset rows left behind'),
  ).toBe(verdict.assets);
  expect(
    observation.jobsAfter - observation.jobsBefore,
    label(observation, 'I4 job rows left behind'),
  ).toBe(verdict.jobs);
}

function assertLog(observation: Observation, verdict: Verdict): void {
  const { logs } = observation;
  expect(logs, label(observation, 'I5 log rows')).toHaveLength(verdict.logRows);
  const [row] = logs;
  if (!row) return;
  expect(row.protocol, label(observation, 'I5 protocol')).toBe('media');
  expect(row.status, label(observation, 'I5 log status = response status')).toBe(
    observation.status,
  );
  if (verdict.logError !== undefined) {
    expect(row.error, label(observation, 'I5 log error')).toBe(verdict.logError);
  }
  expect(row.capability_units, label(observation, 'I5 capability_units')).toBe(
    verdict.reserved - verdict.refunded,
  );
}

function assertNothingLeaks(observation: Observation): void {
  const headers = [...observation.headers].map(([name, value]) => `${name}: ${value}`);
  const haystack = [observation.bodyText, ...headers].join('\n').toLowerCase();
  for (const needle of observation.needles) {
    const leaks = haystack.includes(needle.toLowerCase());
    expect(leaks, label(observation, `I6 leaks "${needle}"`)).toBe(false);
  }
}

function assertResponse(observation: Observation, verdict: Verdict): void {
  if (verdict.status !== 'gone') {
    expect(observation.status, label(observation, 'response status')).toBe(verdict.status);
  }
  const error = (observation.json?.error ?? null) as { code?: string } | null;
  if (verdict.code === null) {
    expect(error, label(observation, 'a success carries no error')).toBeNull();
  } else if (verdict.code !== undefined) {
    expect(error?.code, label(observation, 'response error code')).toBe(verdict.code);
  }
  const retryAfter = observation.headers.get('retry-after');
  if (typeof verdict.retryAfter === 'number') {
    expect(retryAfter, label(observation, 'Retry-After')).toBe(String(verdict.retryAfter));
  } else if (verdict.retryAfter === 'positive') {
    expect(Number(retryAfter), label(observation, 'Retry-After')).toBeGreaterThan(0);
  }
  if (verdict.stream) {
    expect(observation.stream?.outcome, label(observation, 'how the stream ended')).toBe(
      verdict.stream,
    );
  }
  if (verdict.failedItems !== undefined) {
    const data = (observation.json?.data ?? {}) as {
      failed?: number;
      errors?: Array<{ code: string }>;
    };
    expect(data.failed, label(observation, 'failed items')).toBe(verdict.failedItems);
    expect(data.errors?.map((entry) => entry.code), label(observation, 'failed codes')).toEqual([
      ...(verdict.failedCodes ?? []),
    ]);
  }
}

/** Assert I1 ... I6 and the client-visible half of the verdict for one case. */
export function assertInvariants(observation: Observation, verdict: Verdict): void {
  assertResponse(observation, verdict);
  assertDeliveries(observation, verdict);
  assertQuota(observation, verdict);
  assertSlots(observation);
  assertDiskAndRows(observation, verdict);
  assertLog(observation, verdict);
  assertNothingLeaks(observation);
}

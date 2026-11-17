import { MODERATION_BODY, OK, type Role, type Step, type Steps } from './wire';
import type { CapabilityKey, FailurePoint } from './verdicts';

/**
 * How a failure point is staged: what the wire does on each attempt, and what the world looks
 * like before the call. This is failure INJECTION (the harness's business); what should result
 * from it is the verdict table's, which this file never reads.
 */

export interface Held {
  inflight: number;
  submitting: number;
}

export interface Scenario {
  steps: Steps;
  /** Media environment variables for this case. */
  env: Record<string, string>;
  /** Deny the caller's tier for the capability. */
  isTierDenied?: boolean;
  /** The day's quota is already used up. */
  isQuotaSpent?: boolean;
  /** Concurrency slots another call holds. */
  held?: Held;
  /** A live job of the caller exists (the video concurrency rule counts rows). */
  hasLiveJob?: boolean;
  /** The account's storage: `room` leaves 64 bytes, `full` leaves none. */
  storage?: 'room' | 'full';
  /** Make the request itself unplannable. */
  isUnplannable?: boolean;
  /** Hang up once `role` has received `count` requests. */
  abortAfter?: { role: Role; count: number };
}

const STATUS = (status: number, headers?: Record<string, string>): Step => ({
  kind: 'status',
  status,
  headers,
});
const DIAL: Step = { kind: 'dial-fail' };
const CUT: Step = { kind: 'cut' };
const HANG: Step = { kind: 'hang' };
const BREAK: Step = { kind: 'stream-break' };
const STALL: Step = { kind: 'stream-stall' };
const UNREADABLE: Step = { kind: 'status', status: 200, body: '<html>oops</html>' };
const THROTTLED = STATUS(429, { 'retry-after': '7' });
const MODERATED: Step = { kind: 'status', status: 400, body: MODERATION_BODY };

const STORAGE_ENV = { MEDIA_USER_STORAGE_MB: '1' };

function heldFor(capability: CapabilityKey): Held | undefined {
  if (capability === 'video') return { inflight: 0, submitting: 1 };
  if (capability.startsWith('search')) return undefined;
  return { inflight: 1, submitting: 0 };
}

/** The wire script of the failure point: the leading role is the one the call depends on. */
function wireSteps(capability: CapabilityKey, failure: FailurePoint): Steps {
  const lead: Role = capability === 'ingest' ? 'cdn' : 'primary';
  const both = (step: Step): Steps => ({ primary: [step], secondary: [step] });
  switch (failure) {
    case 'dial':
      return { [lead]: [DIAL, OK] };
    case 'dial_all':
      return capability === 'ingest' ? { cdn: [DIAL] } : both(DIAL);
    case 'cut':
      return { [lead]: [CUT, OK] };
    case 'auth401':
      return { primary: [STATUS(401), OK] };
    case 'auth403':
      return { primary: [STATUS(403), OK] };
    case 'auth_all':
      return both(STATUS(401));
    case 'rate429':
      return { primary: [THROTTLED, OK] };
    case 'rate_all':
      return both(THROTTLED);
    case 'server503':
      return { primary: [STATUS(503), OK] };
    case 'server_all':
      return both(STATUS(503));
    case 'gateway502':
      return { primary: [STATUS(502), OK] };
    case 'bad_answer':
      return { primary: [UNREADABLE, OK] };
    case 'rejected':
      return { primary: [MODERATED, OK] };
    case 'partial':
      return { primary: [OK, MODERATED, OK] };
    case 'artifact':
      return { cdn: [STATUS(500)] };
    case 'artifact_partial':
      return { cdn: [OK, STATUS(500), OK] };
    case 'abort':
      return { primary: [HANG] };
    case 'abort_download':
      return { cdn: [HANG] };
    case 'stream_break':
      return { primary: [BREAK] };
    case 'stream_cancel':
    case 'stream_abort':
    case 'stream_budget':
      return { primary: [STALL] };
    default:
      return {};
  }
}

function abortFor(capability: CapabilityKey, failure: FailurePoint): Scenario['abortAfter'] {
  const count = capability === 'batch' ? 2 : 1;
  if (failure === 'abort') return { role: 'primary', count };
  if (failure === 'abort_download') return { role: 'cdn', count };
  return undefined;
}

export function scenarioFor(capability: CapabilityKey, failure: FailurePoint): Scenario {
  const scenario: Scenario = { steps: wireSteps(capability, failure), env: {} };
  const abortAfter = abortFor(capability, failure);
  if (abortAfter) scenario.abortAfter = abortAfter;
  switch (failure) {
    case 'tier':
      scenario.isTierDenied = true;
      break;
    case 'quota':
      scenario.isQuotaSpent = true;
      scenario.held = heldFor(capability);
      break;
    case 'concurrency':
      if (capability === 'video') {
        scenario.env = { MEDIA_MAX_LIVE_JOBS_PER_CALLER: '1' };
        scenario.hasLiveJob = true;
      } else {
        scenario.env = { MEDIA_MAX_INFLIGHT_PER_CALLER: '1' };
        scenario.held = heldFor(capability);
      }
      break;
    case 'planning':
      scenario.isUnplannable = true;
      break;
    case 'full_account':
      scenario.env = STORAGE_ENV;
      scenario.storage = 'full';
      break;
    case 'storage':
      scenario.env = STORAGE_ENV;
      scenario.storage = 'room';
      break;
    default:
      break;
  }
  return scenario;
}

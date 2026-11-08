import { isCredentialFailure, type CredentialOutcomeKind, type CredentialVerdict } from './health';
import {
  PROBE_LEG_MESSAGE_MAX,
  type InferenceProbe,
  type InferenceSkipReason,
  type ProbeDecider,
  type ProbeLeg,
} from './probe-legs';

/**
 * One real call plus what it alone would book.
 *
 * The verdict is added here rather than in `probe-legs.ts` because that module may not
 * import `health.ts` (`types.ts` imports both, so the edge would close a cycle).
 */
export interface InferenceOutcome extends InferenceProbe {
  verdict: CredentialVerdict;
}

/** Room for the leg that decided, and for the one that is only context. */
const DECIDING_MAX = PROBE_LEG_MESSAGE_MAX;
const CONTEXT_MAX = 120;
/** Exactly `LAST_ERROR_MAX` in `health.ts`: the composed text is never clipped again. */
const COMBINED_MAX = 300;

/** The connectivity leg as the combination needs to see it. */
export interface ModelsLegView {
  leg: ProbeLeg;
  verdict: CredentialVerdict;
}

export interface CombinedProbe {
  /** The one verdict to book. Its `message` is the composed sentence below. */
  verdict: CredentialVerdict;
  ok: boolean;
  inconclusive: boolean;
  status: number | null;
  decidedBy: ProbeDecider;
  message: string;
  /** Always two entries, `models` first. */
  legs: [ProbeLeg, ProbeLeg];
}

/** What `describeInferenceMessage` needs; the I/O leg fills it in from the last answer. */
export interface InferenceMessageInput {
  attempted: boolean;
  answered: boolean;
  decisive: boolean;
  kind: CredentialOutcomeKind;
  status: number | null;
  statusText: string;
  /** Redacted preview of the upstream body; `''` when there is none. */
  detail: string;
  model: string | null;
  latencyMs: number | null;
  reason: InferenceSkipReason | null;
  parameterComplaint: boolean;
}

function skipMessage(reason: InferenceSkipReason | null): string {
  switch (reason) {
    case 'models_failed':
      return 'chat check skipped: the connectivity check already failed';
    case 'disabled':
      return 'chat check off: the key is disabled';
    case 'no_model':
      return 'chat check skipped: no chat-capable model was listed and no default is configured';
    case 'timeout':
      return 'chat check skipped: no time was left in the inference budget';
    default:
      return 'chat check off';
  }
}

/** The sentence the console shows and `last_error` keeps (`spec.md` §3.4 template table). */
export function describeInferenceMessage(input: InferenceMessageInput): string {
  if (!input.attempted) return skipMessage(input.reason);
  const called = input.model === null ? '' : ` via "${input.model}"`;
  if (input.answered) {
    return `chat check ok: 1-token reply${called} in ${input.latencyMs ?? 0} ms`;
  }
  const status = [input.status, input.statusText].filter((part) => part !== '').join(' ');
  const detail = input.detail.length > 0 ? `: ${input.detail}` : '';
  if (input.decisive) {
    const prefix =
      input.kind === 'exhausted' ? 'no credit left: chat check failed' : 'chat check failed';
    return `${prefix}: ${status}${detail}`;
  }
  if (input.kind === 'model_denied') {
    return `chat check skipped: the key may not use ${input.model ?? 'this model'}`;
  }
  if (input.parameterComplaint) {
    return `chat check skipped: the provider rejected the probe payload (${status})`;
  }
  return `chat check could not confirm the key (${status})${detail}`;
}

/** The leg that never ran. Its `verdict` is deliberately inert: it books nothing. */
export function skippedInference(
  reason: InferenceSkipReason,
  model: string | null = null,
): InferenceOutcome {
  return {
    name: 'inference',
    attempted: false,
    ok: false,
    inconclusive: true,
    status: null,
    latencyMs: null,
    model,
    message: describeInferenceMessage({
      attempted: false,
      answered: false,
      decisive: false,
      kind: 'request',
      status: null,
      statusText: '',
      detail: '',
      model,
      latencyMs: null,
      reason,
      parameterComplaint: false,
    }),
    truncated: false,
    reason,
    verdict: { kind: 'request', status: null, message: null },
  };
}

function clip(text: string, limit: number): string {
  return text.length > limit ? text.slice(0, limit) : text;
}

/**
 * `spec.md` §3.4, deciding leg first.
 *
 * Ordering is not cosmetic: `last_error` is clipped to 300 characters on its way into the
 * row, so a long connectivity preview in front of "no credit left" would push the reason
 * past the cut and the operator would read the wrong half (`spec.md` AC-19).
 */
function composeMessage(deciding: ProbeLeg, other: ProbeLeg | null): string {
  const parts = [clip(deciding.message, DECIDING_MAX)];
  if (other !== null && other.attempted && other.message.length > 0) {
    parts.push(clip(other.message, CONTEXT_MAX));
  }
  return clip(
    parts.filter((part) => part.length > 0).join('; '),
    COMBINED_MAX,
  );
}

interface Decision {
  kind: CredentialOutcomeKind;
  status: number | null;
  ok: boolean;
  inconclusive: boolean;
  decidedBy: ProbeDecider;
  message: string;
}

function fromModels(models: ModelsLegView, inference: InferenceOutcome): Decision {
  return {
    kind: models.verdict.kind,
    status: models.verdict.status,
    ok: models.leg.ok,
    inconclusive: models.leg.inconclusive,
    decidedBy: 'models',
    message: composeMessage(models.leg, inference),
  };
}

function fromInference(models: ModelsLegView, inference: InferenceOutcome): Decision {
  return {
    kind: inference.verdict.kind,
    status: inference.status,
    ok: inference.ok,
    inconclusive: inference.inconclusive,
    decidedBy: 'inference',
    message: composeMessage(inference, models.leg),
  };
}

/**
 * Rows 1-9 of the truth table.
 *
 * The three questions are asked in order: did the connectivity leg already condemn the
 * key (1)? did the real call decide anything (3, 4, 6, 7)? and otherwise the connectivity
 * leg stands (2, 5) or nothing was learned at all (8, 9).
 */
function decide(models: ModelsLegView, inference: InferenceOutcome): Decision {
  if (isCredentialFailure(models.verdict.kind)) return fromModels(models, inference);
  if (inference.attempted && !inference.inconclusive) return fromInference(models, inference);
  if (models.leg.ok) return fromModels(models, inference);
  return {
    kind: 'request',
    status: models.verdict.status,
    ok: false,
    inconclusive: true,
    decidedBy: 'none',
    message: composeMessage(models.leg, inference),
  };
}

/**
 * The single place where two probe answers become one booked verdict (`spec.md` §3.4).
 *
 * Pure on purpose: a probe must write exactly one row of books (`spec.md` INV-1), so the
 * decision has to be a function of the two answers alone, testable row by row against the
 * truth table, with no clock, no database and no fetch.
 */
export function combineProbeOutcome(
  models: ModelsLegView,
  inference: InferenceOutcome | null,
): CombinedProbe {
  const inferenceLeg = inference ?? skippedInference('switch_off');
  const decision = decide(models, inferenceLeg);
  const retryAfterMs =
    decision.decidedBy === 'inference'
      ? inferenceLeg.verdict.retryAfterMs
      : models.verdict.retryAfterMs;
  return {
    verdict: {
      kind: decision.kind,
      status: decision.status,
      message: decision.message,
      retryAfterMs,
    },
    ok: decision.ok,
    inconclusive: decision.inconclusive,
    status: decision.status,
    decidedBy: decision.decidedBy,
    message: decision.message,
    legs: [models.leg, toLeg(inferenceLeg)],
  };
}

/** The wire shape: the extra bookkeeping of `InferenceOutcome` never leaves the server. */
export function toLeg(leg: InferenceOutcome): ProbeLeg {
  return {
    name: leg.name,
    attempted: leg.attempted,
    ok: leg.ok,
    inconclusive: leg.inconclusive,
    status: leg.status,
    latencyMs: leg.latencyMs,
    model: leg.model,
    message: leg.message,
  };
}

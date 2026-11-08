/**
 * The shapes shared by the two legs of a probe.
 *
 * A probe answers two different questions - "does the upstream accept this key" (`GET
 * /v1/models`) and "can this key actually produce a token" (one real call) - and both
 * answers have to travel from the leg that produced them to the pure function that books
 * one verdict, then out to the console. The shapes therefore live here, in a module that
 * imports nothing executable at all: `probe.ts` needs them, `probe-combine.ts` needs them,
 * and if either owned them the two files would import each other and the barrel's
 * `export *` would drag that cycle into the bundle.
 *
 * This file therefore imports nothing at all - not even a type. `types.ts` imports it, and
 * `types.ts` is itself imported by `health.ts`, so a single type import from `health.ts`
 * would close the cycle `types -> probe-legs -> health -> types` in the source graph (the
 * repository keeps that graph acyclic by test, see `tests/ui/pages.test.ts`). The booked
 * verdict therefore lives one layer up, in `probe-combine.ts`.
 */

export type ProbeLegName = 'models' | 'inference';

/** Which leg decided the booked verdict; `none` when neither could decide. */
export type ProbeDecider = ProbeLegName | 'none';

/**
 * Why the inference leg produced no verdict. Never a statement about the key itself:
 * every one of these leaves `health` untouched.
 */
export type InferenceSkipReason =
  | 'models_failed'
  | 'switch_off'
  | 'disabled'
  | 'no_model'
  | 'timeout';

/** One leg of a two-leg probe; `attempted: false` means "not run", never "failed". */
export interface ProbeLeg {
  name: ProbeLegName;
  attempted: boolean;
  ok: boolean;
  inconclusive: boolean;
  status: number | null;
  latencyMs: number | null;
  /** The upstream model id the inference leg called; `null` for the models leg. */
  model: string | null;
  /** Already redacted (see `inference.ts`) and clipped to {@link PROBE_LEG_MESSAGE_MAX}. */
  message: string;
}

/** Raw result of one real call, before it is combined with the models leg. */
export interface InferenceProbe extends ProbeLeg {
  name: 'inference';
  /** The key-bearing request did not fit the body budget: the text says less than it seems. */
  truncated: boolean;
  /** Set only when no verdict could be produced; `null` once the leg really answered. */
  reason: InferenceSkipReason | null;
}

/** A real call is worth sending only while at least this much budget is left. */
export const MIN_CALL_BUDGET_MS = 3_000;

/** Hard cap on `POST` bodies one inference leg may send (2 candidates + 1 payload retry). */
export const PROBE_INFERENCE_CALLS_MAX = 3;

/** Every message of a leg is clipped here before it reaches a toast, a log or the books. */
export const PROBE_LEG_MESSAGE_MAX = 200;

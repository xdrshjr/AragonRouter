import { getMaxUpstreamAttempts } from '@/lib/env';
import {
  isTokenFieldError,
  learnTokenField,
  otherTokenField,
  tokenFieldFor,
  type TokenField,
} from '@/lib/agent/fast/payload';
import { sendCandidate, type RawSend, type SendContext } from '@/lib/agent/fast/send';
import { AgentError } from '@/lib/agent/errors';
import { AGENT_LIMITS } from '@/lib/agent/limits';
import { buildProbeBody, type ProbeRequest } from '@/lib/agent/probe/shapes';
import { probeTargetsFor, type ProbeTarget, type ProbeTargets } from '@/lib/agent/probe/target';
import {
  EXCERPT_MAX,
  classifyProbe,
  mergeRecommendations,
  recommendFor,
  type ShapeResult,
  type TargetRecommendation,
} from '@/lib/agent/probe/verdict';
import type { Protocol } from '@/lib/agent/types';

export interface ProbeTargetReport {
  label: string;
  protocol: Protocol;
  shapes: { tail_after_tool: ShapeResult; system: ShapeResult | null };
  /** Sent only when both shapes were rejected: the same history without any envelope. */
  control: ShapeResult | null;
  recommendation: TargetRecommendation;
}

export interface ProbeReport {
  modelId: string;
  at: number;
  targets: ProbeTargetReport[];
  /** Enabled providers over the cap that were not probed. */
  skipped: number;
  recommendation: TargetRecommendation;
}

export interface ProbeDeps {
  fetchImpl?: typeof fetch;
  now?: () => number;
  resolveTargets?: (modelId: string) => ProbeTargets;
  timeoutMs?: number;
}

let probeInFlight = false;

/** Probes are admin-only and cost real tokens, so a second one while one runs is refused. */
export function isProbeRunning(): boolean {
  return probeInFlight;
}

function excerptOf(raw: RawSend, verdict: ShapeResult['verdict']): string {
  if (verdict === 'accepted') return '';
  return (raw.text || raw.failure?.detail || '').replace(/\s+/g, ' ').slice(0, EXCERPT_MAX);
}

function sendShape(
  context: SendContext,
  target: ProbeTarget,
  shape: ProbeRequest,
  tokenField: TokenField,
): Promise<RawSend> {
  const { candidate, protocol } = target;
  const body = buildProbeBody(protocol, shape, candidate.upstreamModelId, tokenField);
  const budget = { remaining: getMaxUpstreamAttempts(), calls: 0 };
  return sendCandidate({ ...context, budget }, candidate, JSON.stringify(body), 0);
}

/** One send, plus the single "other token field" retry real fast calls also make. */
async function sendWithFieldRetry(
  context: SendContext,
  target: ProbeTarget,
  shape: ProbeRequest,
): Promise<RawSend> {
  const { candidate, protocol } = target;
  const field = tokenFieldFor(candidate.providerId, candidate.upstreamModelId);
  const first = await sendShape(context, target, shape, field);
  const wantsOtherField =
    protocol === 'openai' && first.status === 400 && isTokenFieldError(first.status, first.text);
  if (!wantsOtherField) return first;
  const flipped = otherTokenField(field);
  const retry = await sendShape(context, target, shape, flipped);
  if (retry.failure === null) {
    learnTokenField(candidate.providerId, candidate.upstreamModelId, flipped);
  }
  return retry;
}

async function probeShape(
  context: SendContext,
  target: ProbeTarget,
  shape: ProbeRequest,
  now: () => number,
): Promise<ShapeResult> {
  if (context.signal.aborted) {
    return { verdict: 'inconclusive', status: null, excerpt: 'time limit reached', latencyMs: 0 };
  }
  const startedAt = now();
  const raw = await sendWithFieldRetry(context, target, shape);
  const verdict = classifyProbe(raw.status, raw.text);
  const excerpt = excerptOf(raw, verdict);
  return { verdict, status: raw.status, excerpt, latencyMs: now() - startedAt };
}

async function probeTarget(
  context: SendContext,
  target: ProbeTarget,
  now: () => number,
): Promise<ProbeTargetReport> {
  const scoped = { ...context, protocol: target.protocol };
  const tail = await probeShape(scoped, target, 'tail_after_tool', now);
  const system =
    tail.verdict === 'rejected' ? await probeShape(scoped, target, 'system', now) : null;
  const shapes = { tail_after_tool: tail, system };
  const needsControl = recommendFor(shapes) === 'none';
  const control = needsControl ? await probeShape(scoped, target, 'control', now) : null;
  // An upstream that also rejects the envelope-free history objects to the tool history, not
  // to where the envelope sits, so blaming the augmentation would mislead the administrator.
  const blamesEnvelope = control?.verdict === 'accepted';
  const recommendation = needsControl ? (blamesEnvelope ? 'none' : null) : recommendFor(shapes);
  return { label: target.label, protocol: target.protocol, shapes, control, recommendation };
}

/**
 * Probe where a model's traffic really goes (see `probeTargetsFor`) with the two envelope
 * placements, through the credential pool and egress plan real traffic uses and never through
 * the fast-model breaker. One probe at a time; the whole report shares one deadline.
 */
export async function probeModel(modelId: string, deps: ProbeDeps = {}): Promise<ProbeReport> {
  if (probeInFlight) throw new AgentError('AGENT_BUSY', 'a compatibility probe is already running');
  const now = deps.now ?? Date.now;
  const resolved = (deps.resolveTargets ?? probeTargetsFor)(modelId);
  if (resolved.targets.length === 0) {
    throw new AgentError('AGENT_UNPROBEABLE', `no upstream could be resolved for ${modelId}`);
  }
  probeInFlight = true;
  try {
    const timeout = AbortSignal.timeout(deps.timeoutMs ?? AGENT_LIMITS.probeTimeoutMs);
    const context: SendContext = {
      protocol: 'anthropic',
      budget: { remaining: 0, calls: 0 },
      signal: timeout,
      timeout,
      external: undefined,
      fetchImpl: deps.fetchImpl,
    };
    const targets: ProbeTargetReport[] = [];
    for (const target of resolved.targets) targets.push(await probeTarget(context, target, now));
    const recommendation = mergeRecommendations(targets.map((item) => item.recommendation));
    return { modelId, at: now(), targets, skipped: resolved.skipped, recommendation };
  } finally {
    probeInFlight = false;
  }
}

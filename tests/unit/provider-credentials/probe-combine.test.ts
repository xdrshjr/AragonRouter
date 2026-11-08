import { describe, expect, it } from 'vitest';
import type { CredentialVerdict } from '@/lib/provider-credentials/health';
import {
  combineProbeOutcome,
  describeInferenceMessage,
  skippedInference,
  type InferenceOutcome,
  type ModelsLegView,
} from '@/lib/provider-credentials/probe-combine';

/**
 * `spec.md` §3.4: the truth table, row by row, plus the message ordering that keeps "no
 * credit left" out of the part `last_error` clips away.
 */

function modelsLeg(
  verdict: CredentialVerdict,
  overrides: Partial<ModelsLegView['leg']> = {},
): ModelsLegView {
  return {
    verdict,
    leg: {
      name: 'models',
      attempted: true,
      ok: verdict.kind === 'ok',
      inconclusive: verdict.kind === 'request' || verdict.kind === 'model_denied',
      status: verdict.status,
      latencyMs: 120,
      model: null,
      message: 'upstream reachable: GET /v1/models returned 12 models',
      ...overrides,
    },
  };
}

function inferenceLeg(
  verdict: CredentialVerdict,
  overrides: Partial<InferenceOutcome> = {},
): InferenceOutcome {
  const deciding = verdict.kind !== 'request' && verdict.kind !== 'model_denied';
  return {
    name: 'inference',
    attempted: true,
    ok: verdict.kind === 'ok',
    inconclusive: !deciding && verdict.kind !== 'ok',
    status: verdict.status,
    latencyMs: 900,
    model: 'claude-3-5-haiku-latest',
    message: 'chat check failed: 402 Payment Required',
    truncated: false,
    reason: null,
    verdict,
    ...overrides,
  };
}

const OK: CredentialVerdict = { kind: 'ok', status: 200, message: null };

describe('combineProbeOutcome', () => {
  it('row 1: a decisive connectivity failure stands, and the real call never happened', () => {
    const combined = combineProbeOutcome(
      modelsLeg({ kind: 'invalid', status: 401, message: null }, { ok: false, inconclusive: false }),
      skippedInference('models_failed'),
    );
    expect(combined).toMatchObject({ ok: false, inconclusive: false, decidedBy: 'models' });
    expect(combined.verdict.kind).toBe('invalid');
    expect(combined.legs[1]?.attempted).toBe(false);
  });

  it('row 2: a switched-off inference leg leaves the connectivity answer untouched', () => {
    const combined = combineProbeOutcome(modelsLeg(OK), skippedInference('switch_off'));
    expect(combined).toMatchObject({
      ok: true,
      inconclusive: false,
      decidedBy: 'models',
      status: 200,
    });
    expect(combined.verdict.kind).toBe('ok');
  });

  it('row 3: a decisive real-call failure is the verdict, and the books say so', () => {
    const combined = combineProbeOutcome(
      modelsLeg(OK),
      inferenceLeg({ kind: 'exhausted', status: 402, message: null }),
    );
    expect(combined).toMatchObject({ ok: false, inconclusive: false, decidedBy: 'inference' });
    expect(combined.verdict).toMatchObject({ kind: 'exhausted', status: 402 });
  });

  it('row 4: a real answer decides even though connectivity already passed', () => {
    const combined = combineProbeOutcome(modelsLeg(OK), inferenceLeg(OK));
    expect(combined).toMatchObject({ ok: true, decidedBy: 'inference', status: 200 });
    expect(combined.legs.every((leg) => leg.attempted)).toBe(true);
  });

  it('row 5: an undecided real call does not spoil a good connectivity answer', () => {
    const combined = combineProbeOutcome(
      modelsLeg(OK),
      inferenceLeg({ kind: 'request', status: 400, message: null }, { ok: false, inconclusive: true }),
    );
    expect(combined).toMatchObject({ ok: true, inconclusive: false, decidedBy: 'models' });
  });

  it('row 6: a provider without /v1/models is now condemned by the real call', () => {
    const combined = combineProbeOutcome(
      modelsLeg({ kind: 'request', status: 404, message: null }, { ok: false, inconclusive: true }),
      inferenceLeg({ kind: 'invalid', status: 401, message: null }),
    );
    expect(combined).toMatchObject({ ok: false, inconclusive: false, decidedBy: 'inference' });
    expect(combined.verdict.kind).toBe('invalid');
  });

  it('row 7: a provider without /v1/models is now verified by a real answer', () => {
    const combined = combineProbeOutcome(
      modelsLeg({ kind: 'request', status: 405, message: null }, { ok: false, inconclusive: true }),
      inferenceLeg(OK),
    );
    expect(combined).toMatchObject({ ok: true, inconclusive: false, decidedBy: 'inference' });
  });

  it('rows 8/9: two inconclusive legs decide nothing and say so', () => {
    for (const inference of [
      skippedInference('switch_off'),
      skippedInference('no_model'),
      inferenceLeg(
        { kind: 'request', status: 400, message: null },
        { ok: false, inconclusive: true },
      ),
    ]) {
      const combined = combineProbeOutcome(
        modelsLeg({ kind: 'request', status: 404, message: null }, { ok: false, inconclusive: true }),
        inference,
      );
      expect(combined).toMatchObject({ ok: false, inconclusive: true, decidedBy: 'none' });
      expect(combined.verdict.kind).toBe('request');
    }
  });

  it('keeps a Retry-After from the leg that decided', () => {
    const combined = combineProbeOutcome(
      modelsLeg(OK),
      inferenceLeg({ kind: 'rate_limited', status: 429, message: null, retryAfterMs: 9_000 }),
    );
    expect(combined.verdict.retryAfterMs).toBe(9_000);
  });
});

describe('combineProbeOutcome: message composition', () => {
  const longModelsMessage = `upstream reachable: GET /v1/models returned 3 models: ${'x'.repeat(300)}`;

  it('puts the deciding leg first, so the reason survives the 300-character clip', () => {
    const combined = combineProbeOutcome(
      modelsLeg(OK, { message: longModelsMessage }),
      inferenceLeg(
        { kind: 'exhausted', status: 402, message: null },
        { message: 'no credit left: chat check failed: 402 Payment Required: quota is gone' },
      ),
    );
    expect(combined.message.startsWith('no credit left')).toBe(true);
    expect(combined.message).toContain('no credit left');
    expect(combined.message.length).toBeLessThanOrEqual(300);
    // The connectivity preview is kept, as context, after the reason.
    expect(combined.message).toContain('upstream reachable');
  });

  it('keeps the connectivity message first when connectivity decided', () => {
    const combined = combineProbeOutcome(
      modelsLeg({ kind: 'invalid', status: 401, message: null }, {
        ok: false,
        inconclusive: false,
        message: 'upstream responded 401 Unauthorized',
      }),
      inferenceLeg({ kind: 'ok', status: 200, message: null }),
    );
    expect(combined.message.startsWith('upstream responded 401')).toBe(true);
  });

  it('a leg that never ran contributes no text at all', () => {
    const combined = combineProbeOutcome(modelsLeg(OK), skippedInference('switch_off'));
    expect(combined.message).toBe('upstream reachable: GET /v1/models returned 12 models');
  });
});

describe('describeInferenceMessage', () => {
  const base = {
    attempted: true,
    answered: false,
    decisive: false,
    kind: 'request',
    status: 400,
    statusText: 'Bad Request',
    detail: '',
    model: 'gpt-4o-mini',
    latencyMs: 210,
    reason: null,
    parameterComplaint: false,
  } as const;

  it('names the model and the latency of a successful call', () => {
    expect(describeInferenceMessage({ ...base, answered: true, status: 200 })).toBe(
      'chat check ok: 1-token reply via "gpt-4o-mini" in 210 ms',
    );
  });

  it('leads a quota failure with the words an operator searches for', () => {
    const message = describeInferenceMessage({
      ...base,
      kind: 'exhausted',
      decisive: true,
      status: 402,
      statusText: 'Payment Required',
      detail: '{"error":"insufficient_quota"}',
    });
    expect(message.startsWith('no credit left: ')).toBe(true);
    expect(message).toContain('402');
  });

  it('never claims a quota problem for a plain transport error', () => {
    const message = describeInferenceMessage({
      ...base,
      kind: 'error',
      decisive: true,
      status: null,
      statusText: '',
      detail: '',
    });
    expect(message.startsWith('chat check failed: ')).toBe(true);
    expect(message).not.toContain('credit');
  });

  it('explains a skip instead of inventing a verdict', () => {
    expect(describeInferenceMessage({ ...base, attempted: false, reason: 'no_model' })).toContain(
      'no chat-capable model',
    );
    expect(describeInferenceMessage({ ...base, attempted: false, reason: 'disabled' })).toContain(
      'disabled',
    );
    expect(describeInferenceMessage({ ...base, attempted: false, reason: 'timeout' })).toContain(
      'no time',
    );
  });
});

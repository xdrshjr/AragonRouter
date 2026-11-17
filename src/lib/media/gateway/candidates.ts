/**
 * Choosing which upstreams may serve a request (spec §5.5 "多上游并存时的语义").
 *
 * The request is normalised once per enabled upstream (each has its own default model and
 * preset parameters) and kept only where the adapter says it `supports` the combination -
 * "this voice belongs to the other upstream's resource id". The result is the failover list
 * the orchestrator walks, plus the matching adapter calls.
 *
 * Nothing supports the request -> `400 invalid_request` (the caller asked for something no
 * configured upstream can do), deliberately not a 503 (which means "not set up").
 */

import type { AdapterContext, CapabilityAdapter } from '../adapters/types';
import { MediaError, MediaValidationError } from '../errors';
import { listEnabledProviders } from '../providers/repository';
import { parseProviderParams } from '../providers/repository';
import type { CapabilityId, CapabilityProviderRow } from '../types';
import type { AttemptCall } from './attempt';

export interface CandidatePlan<Input, Output> {
  /** Upstreams that can serve the request, in failover order. */
  providers: CapabilityProviderRow[];
  /** The normalised request as each upstream will receive it. */
  inputFor(provider: CapabilityProviderRow): Input;
  /** Binds an upstream to its adapter, for `runAttempts`. */
  call(provider: CapabilityProviderRow): AttemptCall<Output>;
}

export interface PlanOptions<Input, Output> {
  capabilityId: CapabilityId;
  /** The raw request fields the adapter's `normalize` reads. */
  raw: unknown;
  now: number;
  adapterFor: (presetId: string) => CapabilityAdapter<Input, Output>;
  /** Restrict to one upstream (live test pins it, even a disabled one). */
  onlyProvider?: CapabilityProviderRow;
}

/** The context an adapter gets before any credential is chosen: it never sees a secret. */
function planningContext(provider: CapabilityProviderRow, now: number): AdapterContext {
  return { now, secret: '', params: parseProviderParams(provider) };
}

/**
 * Normalise the request against every enabled upstream and keep those that support it.
 *
 * @throws AdapterContractError (`invalid_request`) from `normalize` when a field is wrong.
 * @throws MediaError `capability_not_configured` when no upstream is enabled.
 * @throws MediaValidationError when upstreams exist but none supports the request.
 */
export function planCandidates<Input, Output>(
  options: PlanOptions<Input, Output>,
): CandidatePlan<Input, Output> {
  const { capabilityId, raw, now, adapterFor } = options;
  const pool = options.onlyProvider ? [options.onlyProvider] : listEnabledProviders(capabilityId);
  if (pool.length === 0) {
    throw new MediaError('capability_not_configured', 'this capability is not configured yet');
  }
  const inputs = new Map<string, Input>();
  const providers: CapabilityProviderRow[] = [];
  for (const provider of pool) {
    const adapter = adapterFor(provider.preset);
    const ctx = planningContext(provider, now);
    const input = adapter.normalize(raw, ctx);
    if (!adapter.supports(input, ctx)) continue;
    inputs.set(provider.id, input);
    providers.push(provider);
  }
  if (providers.length === 0) {
    throw new MediaValidationError('no configured upstream supports this request');
  }
  const inputFor = (provider: CapabilityProviderRow): Input => {
    const input = inputs.get(provider.id);
    if (input === undefined) throw new Error(`no planned input for upstream ${provider.id}`);
    return input;
  };
  return {
    providers,
    inputFor,
    call: (provider) => {
      const adapter = adapterFor(provider.preset);
      const input = inputFor(provider);
      return {
        build: (ctx) => adapter.buildRequest(input, ctx),
        interpret: (res, ctx) => adapter.interpretResponse(res, input, ctx),
      };
    },
  };
}

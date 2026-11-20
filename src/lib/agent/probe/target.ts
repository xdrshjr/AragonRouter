import { findRouteByPublicModelId, selectRouteTargets } from '@/lib/model-routes';
import { listEnabledProviders } from '@/lib/providers';
import type { FastCandidate } from '@/lib/agent/fast/target';
import { AGENT_LIMITS } from '@/lib/agent/limits';
import type { Protocol } from '@/lib/agent/types';

const PROTOCOLS: readonly Protocol[] = ['anthropic', 'openai'] as const;

/** One real upstream a probe is sent to. */
export interface ProbeTarget {
  /** Display label; never carries a URL or a credential. */
  label: string;
  protocol: Protocol;
  candidate: FastCandidate;
}

export interface ProbeTargets {
  targets: ProbeTarget[];
  /** Enabled providers beyond `probeMaxProviders` that were left out. */
  skipped: number;
}

function routeTarget(modelId: string): ProbeTarget[] | null {
  const route = findRouteByPublicModelId(modelId);
  if (!route) return null;
  for (const protocol of PROTOCOLS) {
    const selection = selectRouteTargets(route, protocol, { advanceCursor: false });
    const first = selection.candidates[0];
    if (!first) continue;
    return [
      {
        label: `${route.publicModelId} / ${first.providerName}`,
        protocol,
        candidate: {
          providerId: first.providerId,
          providerName: first.providerName,
          upstreamModelId: first.upstreamModelId,
          route: { routeId: selection.routeId, targetId: first.id },
        },
      },
    ];
  }
  return [];
}

/**
 * The providers real traffic reaches: `pickPoolProvider` always takes the oldest enabled
 * provider with a usable credential per protocol, so those are the only ones worth probing.
 */
function onTrafficPath<T extends { protocol: Protocol }>(providers: readonly T[]): T[] {
  return PROTOCOLS.flatMap((protocol) => {
    const first = providers.find((provider) => provider.protocol === protocol);
    return first ? [first] : [];
  });
}

/**
 * Where a request for `modelId` really goes. A route answers with its first usable target; a
 * plain model has no provider of its own: the relay picks the oldest usable provider of the
 * request's protocol, so that provider (per protocol) is the target and the catalog provider
 * name is deliberately ignored. Other enabled providers receive no plain traffic; they are
 * counted in `skipped` instead of being allowed to colour the verdict.
 */
export function probeTargetsFor(modelId: string): ProbeTargets {
  const viaRoute = routeTarget(modelId);
  if (viaRoute) return { targets: viaRoute, skipped: 0 };
  const providers = listEnabledProviders();
  const kept = onTrafficPath(providers).slice(0, AGENT_LIMITS.probeMaxProviders);
  return {
    targets: kept.map((provider) => ({
      label: provider.name,
      protocol: provider.protocol,
      candidate: {
        providerId: provider.id,
        providerName: provider.name,
        upstreamModelId: modelId,
      },
    })),
    skipped: providers.length - kept.length,
  };
}

import { queryOne } from '@/lib/db';
import { findRouteByPublicModelId, selectRouteTargets } from '@/lib/model-routes';
import type { FastTarget, Protocol, ResolvedFastTarget } from '@/lib/agent/types';

const PROTOCOLS: readonly Protocol[] = ['anthropic', 'openai'] as const;

/** One concrete (provider, upstream model) the fast call may be sent to. */
export interface FastCandidate {
  providerId: string;
  providerName: string;
  upstreamModelId: string;
  /** Set for route candidates so the outcome feeds the route's cooldown state. */
  route?: { routeId: string; targetId: string };
}

interface ProviderRow {
  id: string;
  name: string;
  protocol: Protocol;
  enabled: number;
}

function loadProvider(providerId: string): ProviderRow | undefined {
  return queryOne<ProviderRow>(
    'SELECT id, name, protocol, enabled FROM providers WHERE id = ?',
    [providerId],
  );
}

/**
 * Turn a configured target into something callable, or `null` when it cannot be used now
 * (provider gone or disabled, route gone/disabled/without a usable target). The label never
 * carries credential or URL information.
 */
export function resolveFastTarget(target: FastTarget | null): ResolvedFastTarget | null {
  if (!target) return null;
  if (target.kind === 'provider') {
    const provider = loadProvider(target.providerId);
    if (!provider || Number(provider.enabled) !== 1) return null;
    return {
      target,
      label: `${provider.name} / ${target.modelId}`,
      protocol: provider.protocol,
    };
  }
  const route = findRouteByPublicModelId(target.publicModelId);
  if (!route) return null;
  for (const protocol of PROTOCOLS) {
    const selection = selectRouteTargets(route, protocol, { advanceCursor: false });
    if (selection.candidates.length > 0) {
      return { target, label: route.publicModelId, protocol };
    }
  }
  return null;
}

/**
 * The ordered attempts of one fast call. A provider target has exactly one; a route target
 * uses the route's own selection (cooldown order, rotation, `maxAttempts`), exactly as a
 * client request to that route would, but addressed to each target's real upstream model.
 */
export function listFastCandidates(resolved: ResolvedFastTarget): FastCandidate[] {
  const { target } = resolved;
  if (target.kind === 'provider') {
    const provider = loadProvider(target.providerId);
    if (!provider || Number(provider.enabled) !== 1) return [];
    return [{ providerId: provider.id, providerName: provider.name, upstreamModelId: target.modelId }];
  }
  const route = findRouteByPublicModelId(target.publicModelId);
  if (!route) return [];
  const selection = selectRouteTargets(route, resolved.protocol);
  return selection.candidates.slice(0, Math.max(1, selection.maxAttempts)).map((candidate) => ({
    providerId: candidate.providerId,
    providerName: candidate.providerName,
    upstreamModelId: candidate.upstreamModelId,
    route: { routeId: selection.routeId, targetId: candidate.id },
  }));
}

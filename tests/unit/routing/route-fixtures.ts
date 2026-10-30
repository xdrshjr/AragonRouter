import { createRoute } from '@/lib/model-routes';
import { createProvider } from '@/lib/providers';
import type {
  ModelRouteInput,
  ModelRoutePublic,
  ProviderPublic,
  RouteTargetInput,
} from '@/lib/types';
import { UPSTREAM_ANTHROPIC_KEY, UPSTREAM_OPENAI_KEY } from '../test-helpers';

/**
 * Fixtures for the route suite.
 *
 * Everything goes through the production entry points (`createProvider`,
 * `createRoute`), never through hand-written INSERTs, so the tests exercise the same
 * validation and catalog hand-off the console triggers. Database time is always injected
 * (`ROUTE_NOW`), so no test has to sleep through a cooldown.
 */

/** A fixed clock: 2023-11-14T22:13:20Z, far from any real "now" the suite could hit. */
export const ROUTE_NOW = 1_700_000_000_000;

/** One minute, used to step a route past (or into) a cooldown window. */
export const MINUTE = 60_000;

export function makeAnthropicProvider(name = 'anthropic-main'): ProviderPublic {
  return createProvider({
    name,
    protocol: 'anthropic',
    baseUrl: 'https://api.anthropic.com',
    apiKey: UPSTREAM_ANTHROPIC_KEY,
  });
}

export function makeOpenaiProvider(name = 'openai-main'): ProviderPublic {
  return createProvider({
    name,
    protocol: 'openai',
    baseUrl: 'https://api.openai.com',
    apiKey: UPSTREAM_OPENAI_KEY,
  });
}

/** One target pointing at `provider` and an upstream model id. */
export function target(
  provider: ProviderPublic,
  upstreamModelId: string,
  overrides: Partial<RouteTargetInput> = {},
): RouteTargetInput {
  return { providerId: provider.id, upstreamModelId, ...overrides };
}

/** Create a route through the public API, with `publicModelId` and `targets` required. */
export function makeRoute(input: ModelRouteInput, now: number = ROUTE_NOW): ModelRoutePublic {
  return createRoute(input, now);
}

/** The upstream model ids of an ordered candidate list, for compact assertions. */
export function upstreamOrder(route: ModelRoutePublic): string[] {
  return route.targets.map((entry) => entry.upstreamModelId);
}

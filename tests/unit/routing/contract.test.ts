import { describe, expect, it } from 'vitest';
import * as routeCore from '@/lib/model-routes';
import {
  ROUTING_STRATEGIES,
  isRoutingStrategy,
  type ModelRouteInput,
  type ModelRoutePublic,
  type RouteTargetInput,
  type RouteTargetPublic,
  type RoutingStrategy,
} from '@/lib/types';
import type {
  ListRoutesOptions,
  RouteExclusionReason,
  RouteOutcomeInput,
  RoutePreview,
  RouteSelection,
  RouteSelectionOptions,
  RouteTargetExclusion,
  RouteTargetState,
} from '@/lib/model-routes';

/**
 * C-ROUTE-CORE: the exported surface three other work packages compile against.
 *
 * The contract was handed over as a list of names and shapes, so this suite is the
 * guard rail: a rename or a dropped export fails here instead of in the relay, the admin
 * API or the console.
 */

describe('model-routes: contract surface (C-ROUTE-CORE)', () => {
  it('exports every documented function', () => {
    const functions = [
      'listRoutes',
      'listEnabledRoutes',
      'getRoute',
      'findRouteByPublicModelId',
      'createRoute',
      'updateRoute',
      'deleteRoute',
      'selectRouteTargets',
      'previewRoute',
      'previewRoutePools',
      'recordRouteOutcome',
      'recordRouteSuccess',
      'recordRouteFailure',
      'listRouteTargetStates',
      'resetRouteState',
      'routeCooldownForFailures',
      'normalizePublicModelId',
      'normalizeSystemPrompt',
      'requireRouteProtocol',
    ] as const;
    for (const name of functions) {
      expect(typeof routeCore[name], `expected ${name} to be exported`).toBe('function');
    }
  });

  it('re-exports the DTO types and the strategy vocabulary from types.ts', () => {
    expect(routeCore.ROUTING_STRATEGIES).toBe(ROUTING_STRATEGIES);
    expect(routeCore.isRoutingStrategy).toBe(isRoutingStrategy);
    expect(ROUTING_STRATEGIES).toEqual(['failover', 'round-robin', 'weighted']);
    expect(isRoutingStrategy('round-robin')).toBe(true);
    expect(isRoutingStrategy('RoundRobin')).toBe(false);
    expect(isRoutingStrategy(undefined)).toBe(false);
  });

  it('exposes the documented limits and cooldown ladder', () => {
    expect(routeCore.ROUTE_TARGETS_MIN).toBe(1);
    expect(routeCore.ROUTE_TARGETS_MAX).toBe(16);
    expect(routeCore.ROUTE_TARGET_WEIGHT_MIN).toBe(1);
    expect(routeCore.ROUTE_TARGET_WEIGHT_MAX).toBe(100);
    expect(routeCore.ROUTE_MAX_ATTEMPTS_MIN).toBe(1);
    expect(routeCore.ROUTE_MAX_ATTEMPTS_MAX).toBe(5);
    expect(routeCore.DEFAULT_ROUTE_MAX_ATTEMPTS).toBe(2);
    expect(routeCore.ROUTE_SYSTEM_PROMPT_MAX_LENGTH).toBe(8000);
    expect(routeCore.ROUTE_COOLDOWN_STEPS_MS).toEqual([30_000, 120_000, 300_000]);
    expect(routeCore.routeCooldownForFailures(1)).toBe(30_000);
    expect(routeCore.routeCooldownForFailures(2)).toBe(120_000);
    expect(routeCore.routeCooldownForFailures(3)).toBe(300_000);
    expect(routeCore.routeCooldownForFailures(99)).toBe(300_000);
    expect(routeCore.routeCooldownForFailures(0)).toBe(0);
  });

  it('carries the documented field names on every DTO (compile-time proof)', () => {
    const strategy: RoutingStrategy = 'weighted';
    const targetInput: RouteTargetInput = { providerId: 'p', upstreamModelId: 'm' };
    const routeInput: ModelRouteInput = {
      publicModelId: 'public',
      displayName: 'Public',
      description: null,
      systemPrompt: null,
      strategy,
      enabled: true,
      maxAttempts: 2,
      targets: [targetInput],
    };
    const target: RouteTargetPublic = {
      id: 't',
      providerId: 'p',
      providerName: 'Provider',
      protocol: 'anthropic',
      upstreamModelId: 'm',
      weight: 1,
      enabled: true,
      position: 0,
    };
    const route: ModelRoutePublic = {
      id: 'r',
      publicModelId: routeInput.publicModelId ?? '',
      displayName: 'Public',
      description: null,
      systemPrompt: null,
      strategy,
      enabled: true,
      maxAttempts: 2,
      targets: [target],
      createdAt: 0,
      updatedAt: 0,
    };
    const state: RouteTargetState = {
      targetId: 't',
      consecutiveFailures: 0,
      cooldownUntil: null,
      coolingDown: false,
      lastFailureAt: null,
      lastSuccessAt: null,
    };
    const exclusion: RouteTargetExclusion = {
      targetId: 't',
      providerId: 'p',
      providerName: 'Provider',
      upstreamModelId: 'm',
      protocol: 'openai',
      reason: 'protocol_mismatch' satisfies RouteExclusionReason,
      message: 'mismatch',
    };
    const selection: RouteSelection = {
      routeId: 'r',
      publicModelId: 'public',
      protocol: 'anthropic',
      strategy,
      maxAttempts: 2,
      candidates: [target],
      states: [state],
      excluded: [exclusion],
    };
    const options: RouteSelectionOptions = { now: 0, advanceCursor: false };
    const preview: RoutePreview = {
      route,
      anthropic: selection,
      openai: { ...selection, protocol: 'openai' },
    };
    const outcome: RouteOutcomeInput = { routeId: 'r', targetId: 't', outcome: 'success' };
    const listOptions: ListRoutesOptions = { enabledOnly: true };

    expect(preview.anthropic.candidates[0]?.id).toBe('t');
    expect(preview.openai.protocol).toBe('openai');
    expect(options.advanceCursor).toBe(false);
    expect(outcome.outcome).toBe('success');
    expect(listOptions.enabledOnly).toBe(true);
    expect(route.targets).toHaveLength(1);
  });
});

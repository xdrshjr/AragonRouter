/**
 * The action tables the matrix and the upstream list are given: each entry turns a click into
 * a write or into an overlay of the page. They live outside the components so the panel only
 * composes, and so a click's meaning is read in one place.
 */

import type { CapabilityAdminDto } from '@/components/console/capability-types';
import {
  targetForAction,
  targetForStep,
  type FlowTarget,
} from '@/components/console/capabilities/capability-flow';
import type { MatrixActions } from '@/components/console/capabilities/CapabilityMatrix';
import type { ProviderListActions } from '@/components/console/capabilities/ProviderList';
import type { CapabilitiesPage } from '@/components/console/capabilities/use-capabilities-page';

/** Carry out a jump: switch the capability on, or open the overlay it names. */
function follow(page: CapabilitiesPage, target: FlowTarget, capability: CapabilityAdminDto): void {
  if (target?.kind === 'enable') void page.capabilityWrites.toggle(capability, true);
  if (target?.kind === 'open') page.setOverlay(target.overlay);
}

/** What the matrix rows do: switch, limit, checklist steps, next-step buttons, tiers. */
export function matrixActionsFor(page: CapabilitiesPage): MatrixActions {
  return {
    onToggle: (capability, isEnabled) => {
      void page.capabilityWrites.toggle(capability, isEnabled);
    },
    onSaveLimit: page.capabilityWrites.saveLimit,
    onStep: (capability, step) => {
      follow(page, targetForStep(step, capability, page.upstreams), capability);
    },
    onNextAction: (capability, action) => {
      follow(page, targetForAction(action, capability, page.upstreams), capability);
    },
    onOpenGrants: (capability) => {
      page.setOverlay({ kind: 'grants', capabilityId: capability.id });
    },
  };
}

/** What the upstream cards do: create, open, switch, reorder, test, bind egress, delete. */
export function providerActionsFor(page: CapabilitiesPage): ProviderListActions {
  return {
    onCreate: (capabilityId) => {
      page.setOverlay({ kind: 'createProvider', capabilityId });
    },
    onOpen: (provider) => {
      page.setOverlay({
        kind: 'drawer',
        providerId: provider.id,
        section: 'credentials',
        autoAddCredential: false,
      });
    },
    onToggle: (provider, isEnabled) => {
      void page.providerWrites.toggle(provider, isEnabled);
    },
    onMove: (provider, direction) => {
      void page.providerWrites.move(provider, direction);
    },
    onProbe: (provider) => {
      page.setOverlay({ kind: 'probe', providerId: provider.id });
    },
    onLiveTest: (provider) => {
      page.setOverlay({ kind: 'live', providerId: provider.id, returnTo: null });
    },
    onEgress: (provider) => {
      page.setOverlay({ kind: 'egress', providerId: provider.id, returnTo: null });
    },
    onDelete: (provider) => {
      page.setOverlay({ kind: 'deleteProvider', providerId: provider.id });
    },
  };
}

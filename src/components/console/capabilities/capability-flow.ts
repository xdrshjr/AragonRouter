/**
 * Where a click on the setup checklist or a readiness "next step" button leads (spec 3.3).
 *
 * The page keeps one overlay open at a time (a drawer, a dialog), so every jump is a value of
 * `Overlay`, and the decision of which one is pure: given a capability and its upstreams, say
 * what to open. The matrix does not need to know what a drawer is.
 */

import type {
  CapabilityAdminDto,
  CapabilityId,
  ProviderDto,
} from '@/components/console/capability-types';
import {
  sortProviders,
  type ChecklistStepId,
  type DrawerSection,
  type NextActionKind,
} from '@/components/console/capabilities/capability-state';

/** The single overlay of the page; `null` means none. */
export type Overlay =
  | { kind: 'grants'; capabilityId: CapabilityId }
  | { kind: 'createProvider'; capabilityId: CapabilityId | null }
  | { kind: 'drawer'; providerId: string; section: DrawerSection; autoAddCredential: boolean }
  | { kind: 'egress'; providerId: string; returnTo: DrawerSection | null }
  | { kind: 'probe'; providerId: string }
  | { kind: 'live'; providerId: string; returnTo: DrawerSection | null }
  | { kind: 'deleteProvider'; providerId: string };

/** What a jump does: switch the capability on, open an overlay, or nothing. */
export type FlowTarget = { kind: 'enable' } | { kind: 'open'; overlay: Overlay } | null;

function upstreamsOf(
  capability: Pick<CapabilityAdminDto, 'id'>,
  providers: readonly ProviderDto[],
): ProviderDto[] {
  return sortProviders(providers).filter((provider) => provider.capabilityId === capability.id);
}

function toDrawer(provider: ProviderDto, section: DrawerSection, autoAdd: boolean): FlowTarget {
  return {
    kind: 'open',
    overlay: { kind: 'drawer', providerId: provider.id, section, autoAddCredential: autoAdd },
  };
}

/** Open the form for a first upstream of this capability. */
function toCreate(capability: Pick<CapabilityAdminDto, 'id'>): FlowTarget {
  return { kind: 'open', overlay: { kind: 'createProvider', capabilityId: capability.id } };
}

/** The credential step: add a key where the pool is empty, else look at the pool. */
function toCredentials(
  capability: Pick<CapabilityAdminDto, 'id'>,
  providers: readonly ProviderDto[],
): FlowTarget {
  const upstreams = upstreamsOf(capability, providers);
  const empty = upstreams.find((provider) => provider.pool.total === 0);
  if (empty) return toDrawer(empty, 'credentials', true);
  const first = upstreams[0];
  return first ? toDrawer(first, 'credentials', false) : toCreate(capability);
}

/** The target of a checklist step: switch, upstream or key tested. */
export function targetForStep(
  step: ChecklistStepId,
  capability: CapabilityAdminDto,
  providers: readonly ProviderDto[],
): FlowTarget {
  if (step === 'switch') return capability.enabled ? null : { kind: 'enable' };
  if (step === 'credential') return toCredentials(capability, providers);
  const first = upstreamsOf(capability, providers)[0];
  return first ? toDrawer(first, 'settings', false) : toCreate(capability);
}

/** The target of the "next step" button of a readiness explanation. */
export function targetForAction(
  action: NextActionKind,
  capability: CapabilityAdminDto,
  providers: readonly ProviderDto[],
): FlowTarget {
  if (action === 'enable') return { kind: 'enable' };
  if (action === 'addProvider') return toCreate(capability);
  if (action === 'addCredential') return toCredentials(capability, providers);
  // Testing starts where the keys are: the pool lists them and runs the tests.
  const first = upstreamsOf(capability, providers)[0];
  return first ? toDrawer(first, 'credentials', false) : toCreate(capability);
}

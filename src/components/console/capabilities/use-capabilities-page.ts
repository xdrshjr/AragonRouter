'use client';

import { useCallback, useState } from 'react';
import {
  listCapabilities,
  listCapabilityPresets,
  listCapabilityProviders,
} from '@/components/console/api';
import { useSessionExpiryRedirect } from '@/components/console/AuthGuard';
import type { Overlay } from '@/components/console/capabilities/capability-flow';
import { useCapabilityWrites } from '@/components/console/capabilities/use-capability-writes';
import { useProviderWrites } from '@/components/console/capabilities/use-provider-writes';
import { useAdminQuery } from '@/components/console/use-admin-query';

/**
 * Everything the administrator page holds above its tabs: the three queries (the matrix, the
 * upstreams, the presets), the refetch that follows any write, the two sets of writes and the
 * single overlay. A 401 from any of them hands the page back to the sign-in dialog.
 */
export function useCapabilitiesPage() {
  const capabilities = useAdminQuery(listCapabilities, []);
  const providers = useAdminQuery(
    useCallback((signal: AbortSignal) => listCapabilityProviders(undefined, signal), []),
    [],
  );
  const presets = useAdminQuery(listCapabilityPresets, []);
  const [overlay, setOverlay] = useState<Overlay | null>(null);

  useSessionExpiryRedirect(capabilities.error);
  useSessionExpiryRedirect(providers.error);
  useSessionExpiryRedirect(presets.error);

  const { refresh: refreshCapabilities } = capabilities;
  const { refresh: refreshProviders } = providers;
  const refreshAll = useCallback(() => {
    refreshCapabilities();
    refreshProviders();
  }, [refreshCapabilities, refreshProviders]);

  const upstreams = providers.data ?? [];
  const capabilityWrites = useCapabilityWrites(capabilities.data, refreshCapabilities);
  const providerWrites = useProviderWrites(upstreams, refreshAll);

  return {
    capabilities,
    providers,
    presets,
    rows: capabilities.data ?? [],
    upstreams,
    overlay,
    setOverlay,
    refreshAll,
    capabilityWrites,
    providerWrites,
  };
}

export type CapabilitiesPage = ReturnType<typeof useCapabilitiesPage>;

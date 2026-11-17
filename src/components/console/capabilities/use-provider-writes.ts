'use client';

import { useCallback } from 'react';
import { deleteCapabilityProvider, updateCapabilityProvider } from '@/components/console/api';
import type { ProviderDto } from '@/components/console/capability-types';
import { describeFailure } from '@/components/console/capabilities/capability-copy';
import { reorderTarget } from '@/components/console/capabilities/capability-state';
import { useFailureToast } from '@/components/console/capabilities/use-failure-toast';
import { usePendingIds } from '@/components/console/capabilities/use-pending-ids';
import { useToast } from '@/components/ui/Toast';
import { useI18n } from '@/i18n/LocaleProvider';

/**
 * The writes an upstream card makes: its switch, its place in the failover order and its
 * deletion. Each one runs with the upstream marked busy, answers with a toast and refetches
 * on success; a failure reports the cause and changes nothing (a delete returns its message
 * for the confirmation dialog to show).
 */
export function useProviderWrites(providers: readonly ProviderDto[], refresh: () => void) {
  const { t } = useI18n();
  const toast = useToast();
  const reportFailure = useFailureToast();
  const pending = usePendingIds();
  const { track } = pending;

  const toggle = useCallback(
    (provider: ProviderDto, isEnabled: boolean) =>
      track(provider.id, async () => {
        try {
          await updateCapabilityProvider(provider.id, { enabled: isEnabled });
          const key = isEnabled
            ? 'capability.provider.switchedOn'
            : 'capability.provider.switchedOff';
          toast.push({ title: t(key, { name: provider.name }), tone: 'success' });
          refresh();
        } catch (cause) {
          reportFailure(cause, 'capability.provider.updateFailed');
        }
      }),
    [refresh, reportFailure, t, toast, track],
  );

  const move = useCallback(
    (provider: ProviderDto, direction: -1 | 1) =>
      track(provider.id, async () => {
        const siblings = providers.filter((other) => other.capabilityId === provider.capabilityId);
        const position = reorderTarget(siblings, provider.id, direction);
        if (position === null) return;
        try {
          await updateCapabilityProvider(provider.id, { position });
          refresh();
        } catch (cause) {
          reportFailure(cause, 'capability.provider.moveFailed');
        }
      }),
    [providers, refresh, reportFailure, track],
  );

  const remove = useCallback(
    async (provider: ProviderDto): Promise<string | null> => {
      try {
        await deleteCapabilityProvider(provider.id);
        const title = t('capability.provider.deleted', { name: provider.name });
        toast.push({ title, tone: 'success' });
        refresh();
        return null;
      } catch (cause) {
        // Reported inside the confirmation dialog, which would hide a toast behind its overlay.
        return describeFailure(t, cause, 'capability.provider.deleteFailed');
      }
    },
    [refresh, t, toast],
  );

  return { pendingIds: pending.ids, toggle, move, remove };
}

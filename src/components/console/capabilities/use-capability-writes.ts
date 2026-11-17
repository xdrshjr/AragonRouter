'use client';

import { useCallback, useEffect, useState } from 'react';
import { updateCapability } from '@/components/console/api';
import type { CapabilityAdminDto } from '@/components/console/capability-types';
import { pickLabel } from '@/components/console/capabilities/capability-copy';
import { useFailureToast } from '@/components/console/capabilities/use-failure-toast';
import { usePendingIds } from '@/components/console/capabilities/use-pending-ids';
import { useToast } from '@/components/ui/Toast';
import { useI18n } from '@/i18n/LocaleProvider';

/**
 * The two writes of the capability matrix: the switch and the default daily limit.
 *
 * The switch is optimistic: it shows the new position at once, keeps it once the server has
 * accepted it until the refetched matrix replaces it (so it never snaps back for a moment),
 * and is rolled back with a toast when the write fails. `data` is whatever the matrix
 * was last fetched as; a new value of it retires the overlay.
 */
export function useCapabilityWrites(data: unknown, refresh: () => void) {
  const { t, locale } = useI18n();
  const toast = useToast();
  const reportFailure = useFailureToast();
  const pending = usePendingIds();
  const [overrides, setOverrides] = useState<Readonly<Record<string, boolean>>>({});

  useEffect(() => {
    setOverrides({});
  }, [data]);

  const { track } = pending;
  const toggle = useCallback(
    (capability: CapabilityAdminDto, isEnabled: boolean) =>
      track(capability.id, async () => {
        setOverrides((current) => ({ ...current, [capability.id]: isEnabled }));
        try {
          await updateCapability(capability.id, { enabled: isEnabled });
          const name = pickLabel(capability.label, locale);
          toast.push({
            title: t(isEnabled ? 'capability.matrix.switchedOn' : 'capability.matrix.switchedOff', {
              name,
            }),
            tone: 'success',
          });
          refresh();
        } catch (cause) {
          setOverrides((current) => {
            const { [capability.id]: _discarded, ...rest } = current;
            return rest;
          });
          reportFailure(cause, 'capability.matrix.toggleFailed');
        }
      }),
    [locale, refresh, reportFailure, t, toast, track],
  );

  const saveLimit = useCallback(
    async (capability: CapabilityAdminDto, value: number): Promise<boolean> => {
      try {
        await updateCapability(capability.id, { defaultDailyLimit: value });
        toast.push({ title: t('capability.matrix.limitSaved'), tone: 'success' });
        refresh();
        return true;
      } catch (cause) {
        reportFailure(cause, 'capability.matrix.limitFailed');
        return false;
      }
    },
    [refresh, reportFailure, t, toast],
  );

  const isEnabled = useCallback(
    (capability: CapabilityAdminDto): boolean => overrides[capability.id] ?? capability.enabled,
    [overrides],
  );

  return { pendingIds: pending.ids, isEnabled, toggle, saveLimit };
}

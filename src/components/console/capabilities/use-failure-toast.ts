'use client';

import { useCallback } from 'react';
import { isAbortError } from '@/components/console/api';
import { describeFailure } from '@/components/console/capabilities/capability-copy';
import { useToast } from '@/components/ui/Toast';
import { useI18n } from '@/i18n/LocaleProvider';
import type { MessageKey } from '@/i18n/types';

/**
 * A reporter for a failed write: a danger toast whose title names the action and whose body
 * says why and what to do next (`describeFailure`). An aborted request is not a failure.
 */
export function useFailureToast(): (cause: unknown, titleKey: MessageKey) => void {
  const toast = useToast();
  const { t } = useI18n();
  return useCallback(
    (cause, titleKey) => {
      if (isAbortError(cause)) return;
      toast.push({
        title: t(titleKey),
        description: describeFailure(t, cause, 'capability.error.generic'),
        tone: 'danger',
      });
    },
    [t, toast],
  );
}

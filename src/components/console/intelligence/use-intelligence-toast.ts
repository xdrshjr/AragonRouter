'use client';

import { useCallback, useMemo } from 'react';
import { ApiError, describeApiFailure, isAbortError } from '@/components/console/api';
import { localizeApiError } from '@/components/console/api-error-copy';
import { useToast } from '@/components/ui/Toast';
import { useI18n } from '@/i18n/LocaleProvider';
import type { MessageKey, Translate } from '@/i18n/types';

/** Operator-facing line for a failed request: the server's wording, localized when known. */
export function describeFailure(t: Translate, cause: unknown): string {
  if (cause instanceof ApiError) return localizeApiError(t, describeApiFailure(cause));
  return cause instanceof Error && cause.message.trim().length > 0 ? cause.message : '';
}

export interface IntelligenceToasts {
  /** A danger toast: `titleKey` names the action, the body says why. Aborts are ignored. */
  failure: (cause: unknown, titleKey: MessageKey, params?: Record<string, string | number>) => void;
  /** A success toast. */
  success: (titleKey: MessageKey, params?: Record<string, string | number>) => void;
}

/** The two toasts every write of the panel uses. */
export function useIntelligenceToasts(): IntelligenceToasts {
  const toast = useToast();
  const { t } = useI18n();
  const failure = useCallback<IntelligenceToasts['failure']>(
    (cause, titleKey, params) => {
      if (isAbortError(cause)) return;
      const description = describeFailure(t, cause);
      toast.push({
        title: t(titleKey, params),
        description: description.length > 0 ? description : undefined,
        tone: 'danger',
      });
    },
    [t, toast],
  );
  const success = useCallback<IntelligenceToasts['success']>(
    (titleKey, params) => {
      toast.push({ title: t(titleKey, params), tone: 'success' });
    },
    [t, toast],
  );
  return useMemo(() => ({ failure, success }), [failure, success]);
}

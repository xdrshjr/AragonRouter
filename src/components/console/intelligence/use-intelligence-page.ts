'use client';

import { useCallback, useState } from 'react';
import {
  getAgentConfig,
  patchAgentConfig,
  resetBreaker,
} from '@/components/console/api';
import { useSessionExpiryRedirect } from '@/components/console/AuthGuard';
import type {
  AgentConfigView,
  SaveConfig,
} from '@/components/console/intelligence/intelligence-types';
import { useIntelligenceToasts } from '@/components/console/intelligence/use-intelligence-toast';
import { useAdminQuery, type AdminQueryState } from '@/components/console/use-admin-query';

export interface IntelligencePage {
  config: AdminQueryState<AgentConfigView>;
  /** Persist a partial configuration; resolves to the stored one, or `null` when it failed. */
  save: SaveConfig;
  /** The configuration a PATCH is currently in flight for (master switch pending state). */
  isSaving: boolean;
  reset: () => Promise<void>;
  isResetting: boolean;
  /** The configuration being shown: the last stored answer, newer than the first query. */
  current: AgentConfigView | null;
}

/**
 * What the Intelligence page holds above its tabs: the configuration (the one document every
 * tab reads and edits), the PATCH that follows any edit, and the breaker reset. A write replaces
 * the shown configuration with the server's clamped answer, so the screen never shows a value
 * the server would not keep.
 */
export function useIntelligencePage(): IntelligencePage {
  const config = useAdminQuery(getAgentConfig, []);
  const [stored, setStored] = useState<AgentConfigView | null>(null);
  const [isSaving, setIsSaving] = useState(false);
  const [isResetting, setIsResetting] = useState(false);
  const toasts = useIntelligenceToasts();
  useSessionExpiryRedirect(config.error);

  const { refresh } = config;
  const save = useCallback<SaveConfig>(
    async (patch, failureKey = 'intelligence.advanced.saveFailed') => {
      setIsSaving(true);
      try {
        const next = await patchAgentConfig(patch);
        setStored(next);
        return next;
      } catch (cause) {
        toasts.failure(cause, failureKey);
        return null;
      } finally {
        setIsSaving(false);
      }
    },
    [toasts],
  );

  const reset = useCallback(async () => {
    setIsResetting(true);
    try {
      await resetBreaker();
      toasts.success('intelligence.breaker.resetDone');
      setStored(null);
      refresh();
    } catch (cause) {
      toasts.failure(cause, 'intelligence.breaker.resetFailed');
    } finally {
      setIsResetting(false);
    }
  }, [refresh, toasts]);

  // A save is newer than the first query; a refetch is newer than the save.
  const current = stored ?? config.data;
  return { config, save, isSaving, reset, isResetting, current };
}

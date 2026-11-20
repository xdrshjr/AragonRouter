'use client';

import { useCallback, useMemo, useState } from 'react';
import { listAgentProbes, putAgentModel } from '@/components/console/api';
import type { Placement, ProbeReport } from '@/components/console/intelligence/intelligence-types';
import { reportsByModel } from '@/components/console/intelligence/probe-view';
import {
  useBatchProbe,
  type BatchProbe,
} from '@/components/console/intelligence/use-batch-probe';
import { useIntelligenceToasts } from '@/components/console/intelligence/use-intelligence-toast';
import { useAdminQuery } from '@/components/console/use-admin-query';

export interface ProbeReports {
  /** Lower-cased model id -> the latest report (stored ones plus those run in this view). */
  reports: ReadonlyMap<string, ProbeReport>;
  record: (report: ProbeReport) => void;
  /** Store a placement at once; resolves to whether it was saved. */
  applyPlacement: (modelId: string, placement: Placement) => Promise<boolean>;
  batch: BatchProbe;
}

/** The stored compatibility reports, the reports run since, and the actions that use them. */
export function useProbeReports(refreshModels: () => void): ProbeReports {
  const toasts = useIntelligenceToasts();
  const stored = useAdminQuery(listAgentProbes, []);
  const [fresh, setFresh] = useState<readonly ProbeReport[]>([]);
  const reports = useMemo(
    () => reportsByModel([...(stored.data?.results ?? []), ...fresh]),
    [stored.data, fresh],
  );

  const record = useCallback((report: ProbeReport) => {
    setFresh((current) => [report, ...current]);
  }, []);

  const applyPlacement = useCallback(
    async (modelId: string, placement: Placement): Promise<boolean> => {
      try {
        await putAgentModel({ modelId, placement });
        toasts.success('intelligence.drawer.saved');
        refreshModels();
        return true;
      } catch (cause) {
        toasts.failure(cause, 'intelligence.drawer.saveFailed');
        return false;
      }
    },
    [refreshModels, toasts],
  );

  const batch = useBatchProbe({
    onReport: record,
    onFinish: ({ done, failed, cancelled }) => {
      if (cancelled) toasts.success('intelligence.probe.batchStopped', { done });
      else toasts.success('intelligence.probe.batchDone', { done, failed });
    },
  });

  return { reports, record, applyPlacement, batch };
}

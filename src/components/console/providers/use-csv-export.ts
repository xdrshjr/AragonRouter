'use client';

import { useCallback, useState } from 'react';
import { useToast } from '@/components/ui/Toast';
import {
  describeApiFailure,
  exportCredentialEventsCsv,
  exportCredentialsCsv,
} from '@/components/console/api';
import type { CredentialFilter } from '@/components/console/types';

/** Fallback when the gateway did not suggest a name (it always does). */
const FALLBACK_NAME = 'credentials.csv';

/**
 * Hand a downloaded file to the browser through a temporary `<a download>`.
 * The object URL is revoked on the next tick, after the click has been dispatched.
 */
export function saveBlob(blob: Blob, filename: string): void {
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = filename;
  link.rel = 'noopener';
  document.body.appendChild(link);
  link.click();
  link.remove();
  setTimeout(() => {
    URL.revokeObjectURL(url);
  }, 0);
}

export interface CsvExport {
  exporting: boolean;
  exportCsv: () => Promise<void>;
}

/** "Export metadata": the filtered keys as CSV (masked keys only), saved as a file. */
export function useCsvExport(providerId: string, filter: CredentialFilter): CsvExport {
  const toast = useToast();
  const [exporting, setExporting] = useState(false);
  const { search, status } = filter;
  const exportCsv = useCallback(async () => {
    setExporting(true);
    try {
      const { blob, filename } = await exportCredentialsCsv(providerId, { search, status });
      saveBlob(blob, filename ?? FALLBACK_NAME);
      const name = filename ?? FALLBACK_NAME;
      toast.push({ title: 'Metadata exported', description: name, tone: 'success' });
    } catch (error) {
      const description = describeApiFailure(error);
      toast.push({ title: 'Export failed', description, tone: 'danger' });
    } finally {
      setExporting(false);
    }
  }, [providerId, search, status, toast]);
  return { exporting, exportCsv };
}

const EVENTS_FALLBACK_NAME = 'aragon-credential-events.csv';

/** "Export activity": the pool's (or one key's) timeline as CSV, newest first. */
export function useEventsExport(providerId: string, credentialId?: string): CsvExport {
  const toast = useToast();
  const [exporting, setExporting] = useState(false);
  const exportCsv = useCallback(async () => {
    setExporting(true);
    try {
      const { blob, filename } = await exportCredentialEventsCsv(providerId, { credentialId });
      const name = filename ?? EVENTS_FALLBACK_NAME;
      saveBlob(blob, name);
      toast.push({ title: 'Activity exported', description: name, tone: 'success' });
    } catch (error) {
      const description = describeApiFailure(error);
      toast.push({ title: 'Export failed', description, tone: 'danger' });
    } finally {
      setExporting(false);
    }
  }, [providerId, credentialId, toast]);
  return { exporting, exportCsv };
}

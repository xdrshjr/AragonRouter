'use client';

import type { ReactNode } from 'react';
import { Badge } from '@/components/ui/Badge';
import { Button } from '@/components/ui/Button';
import { Modal } from '@/components/ui/Modal';
import { LoadingBlock } from '@/components/ui/Spinner';
import {
  Table, TableBody, TableCell, TableHead, TableHeader, TableMessage, TableRow,
} from '@/components/ui/Table';
import type { AirportSyncReport } from '@/components/console/types';
import {
  SYNC_APPLY_NOTE, SYNC_REPORT_TRUNCATED_NOTE, describeSyncCounts, describeSyncReport,
  describeSyncReportRow, describeSyncSnapshot, visibleSyncRows,
} from '@/components/console/airports/airport-copy';

export interface SyncReportDialogProps {
  open: boolean;
  /** The airport the report belongs to, for the description line. */
  airportName: string | null;
  /** `null` while the report is still being computed. */
  report: AirportSyncReport | null;
  pending: boolean;
  error: string | null;
  /**
   * Present only for a dry run: the explicit second click that writes. Absent on a report
   * that was already applied, which is why the footer can be empty.
   */
  onApply?: () => void;
  onClose: () => void;
}

/** The counters and the traffic/expiry snapshot of one report. */
function SyncReportSummary({ report }: { report: AirportSyncReport }): ReactNode {
  const snapshot = describeSyncSnapshot(report);
  return (
    <div className="space-y-2">
      <p className="text-sm leading-6 text-text">{describeSyncCounts(report)}</p>
      {snapshot.length > 0 ? (
        <dl className="flex flex-wrap gap-x-4 gap-y-1 text-[11px] leading-4 text-muted">
          {snapshot.map((row) => (
            <div key={row.label} className="flex items-center gap-1">
              <dt className="label-caps">{row.label}</dt>
              <dd className="mono text-text">{row.value}</dd>
            </div>
          ))}
        </dl>
      ) : null}
      {report.error !== null ? (
        <p role="alert" className="text-xs leading-5 text-danger">
          {report.error}
        </p>
      ) : null}
      {report.dryRun ? (
        <p className="text-[11px] leading-4 text-muted">{SYNC_APPLY_NOTE}</p>
      ) : null}
    </div>
  );
}

/** The detail table of one report, capped and announced when capped. */
function SyncRowsTable({ report }: { report: AirportSyncReport }): ReactNode {
  const { rows, truncated } = visibleSyncRows(report);
  return (
    <div className="space-y-1">
      <Table minWidth={520} caption="Sync report detail">
        <TableHeader>
          <TableRow>
            <TableHead>Change</TableHead>
            <TableHead>Node</TableHead>
            <TableHead>Reason</TableHead>
          </TableRow>
        </TableHeader>
        <TableBody>
          {rows.length === 0 ? (
            <TableMessage colSpan={3}>Nothing to change: the subscription matches.</TableMessage>
          ) : (
            rows.map((node, index) => {
              const row = describeSyncReportRow(node);
              return (
                <TableRow key={`${node.fingerprint}-${index}`}>
                  <TableCell>
                    <Badge tone={node.action === 'remove' ? 'warning' : 'neutral'}>
                      {row.action}
                    </Badge>
                  </TableCell>
                  <TableCell className="max-w-[18rem]">
                    <span className="block truncate text-xs text-text" title={row.name}>
                      {row.name}
                    </span>
                  </TableCell>
                  <TableCell className="max-w-[16rem]">
                    <span className="block truncate text-[11px] text-muted" title={row.detail}>
                      {row.detail.length > 0 ? row.detail : '—'}
                    </span>
                  </TableCell>
                </TableRow>
              );
            })
          )}
        </TableBody>
      </Table>
      {truncated ? (
        <p className="text-[11px] leading-4 text-muted">{SYNC_REPORT_TRUNCATED_NOTE}</p>
      ) : null}
    </div>
  );
}

/**
 * The report of one subscription sync.
 *
 * The title is the whole point of the dialog: a dry run is labelled `Preview only - nothing
 * was saved` and carries the only Apply button in this console's import flow, so the
 * irreversible step is never one click away from the sync icon.
 */
export function SyncReportDialog({
  open,
  airportName,
  report,
  pending,
  error,
  onApply,
  onClose,
}: SyncReportDialogProps): ReactNode {
  const described = report === null ? null : describeSyncReport(report);
  const title = described?.title ?? 'Reading the subscription';
  const footer = (
    <>
      <Button variant="secondary" size="sm" onClick={onClose} disabled={pending}>
        Close
      </Button>
      {onApply !== undefined && report?.dryRun === true ? (
        <Button
          variant="primary"
          size="sm"
          loading={pending}
          loadingLabel="Applying"
          onClick={onApply}
        >
          Apply
        </Button>
      ) : null}
    </>
  );
  return (
    <Modal
      open={open}
      onClose={onClose}
      title={title}
      description={
        airportName === null
          ? 'What the import would change.'
          : `Subscription of ${airportName}.`
      }
      size="lg"
      busy={pending}
      error={error}
      footer={footer}
    >
      {report === null || described === null ? (
        <LoadingBlock label="Comparing the subscription with the stored nodes" />
      ) : (
        <div className="space-y-3">
          <Badge tone={described.tone}>{described.description}</Badge>
          <SyncReportSummary report={report} />
          <SyncRowsTable report={report} />
        </div>
      )}
    </Modal>
  );
}

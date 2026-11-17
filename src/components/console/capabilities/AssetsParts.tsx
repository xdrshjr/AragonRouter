'use client';

import { useEffect, useState, type ReactNode } from 'react';
import { AudioLines, Film, Trash2 } from 'lucide-react';
import { Badge } from '@/components/ui/Badge';
import { Button } from '@/components/ui/Button';
import { Card } from '@/components/ui/Card';
import { cn } from '@/components/ui/cn';
import { ConfirmDialog } from '@/components/ui/Modal';
import { Spinner } from '@/components/ui/Spinner';
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@/components/ui/Table';
import { purgeAdminMediaAssets } from '@/components/console/api';
import type {
  AssetAdminDto,
  AssetUsageDto,
  PurgeReportDto,
} from '@/components/console/capability-types';
import {
  assetDisplayName,
  canConfirmPurge,
  describeTimeUntil,
  formatBytes,
} from '@/components/console/capabilities/capability-state';
import {
  ASSET_KIND_KEYS,
  ASSET_ORIGIN_KEYS,
  describeFailure,
  describeSpan,
  formatRelativeEpoch,
} from '@/components/console/capabilities/capability-copy';
import { formatNumber } from '@/components/console/format';
import { useI18n } from '@/i18n/LocaleProvider';

export interface UsagePanelProps {
  usage: AssetUsageDto | null;
  /** The owner the table is filtered to, if any. */
  activeUserId: string;
  onPickUser: (userId: string) => void;
}

/**
 * Total storage and the ten largest owners. Each owner is a button that filters the table
 * below to their assets, which is how an administrator finds what to clean up.
 */
export function UsagePanel({ usage, activeUserId, onPickUser }: UsagePanelProps): ReactNode {
  const { t } = useI18n();
  if (usage === null) return null;
  return (
    <Card className="space-y-3">
      <div>
        <p className="label-caps">{t('capability.assets.totalUsage')}</p>
        <p className="tabular mt-1 text-2xl font-semibold text-text">
          {formatBytes(usage.totalBytes)}
        </p>
      </div>
      {usage.topUsers.length > 0 ? (
        <div className="space-y-1.5">
          <p className="label-caps">{t('capability.assets.topUsers')}</p>
          <ul className="flex flex-wrap gap-1.5">
            {usage.topUsers.map((entry) => {
              const isActive = entry.userId === activeUserId;
              return (
                <li key={entry.userId}>
                  <button
                    type="button"
                    aria-pressed={isActive}
                    onClick={() => {
                      onPickUser(isActive ? '' : entry.userId);
                    }}
                    className={cn(
                      'inline-flex items-center gap-1.5 rounded-md border px-2 py-1 text-xs',
                      'transition-colors duration-150 ease-console',
                      'focus-visible:outline focus-visible:outline-2',
                      'focus-visible:outline-offset-2 focus-visible:outline-brand',
                      isActive
                        ? 'border-brand/50 bg-[color:var(--brand-soft)] text-text'
                        : 'border-border-strong bg-surface-2 text-muted hover:text-text',
                    )}
                  >
                    <span className="mono">{entry.label}</span>
                    <span className="tabular">{formatBytes(entry.bytes)}</span>
                  </button>
                </li>
              );
            })}
          </ul>
        </div>
      ) : null}
    </Card>
  );
}

function AssetThumb({ asset }: { asset: AssetAdminDto }): ReactNode {
  const { t } = useI18n();
  if (asset.kind === 'image' && !asset.deleted) {
    return (
      // eslint-disable-next-line @next/next/no-img-element -- same-origin, cookie-authorised
      <img
        src={asset.url}
        alt={asset.title ?? t(ASSET_KIND_KEYS.image)}
        loading="lazy"
        className="h-10 w-10 rounded border border-border object-cover"
      />
    );
  }
  const Icon = asset.kind === 'video' ? Film : AudioLines;
  return (
    <span
      aria-hidden="true"
      className={
        'flex h-10 w-10 items-center justify-center rounded border border-border ' +
        'bg-surface-2 text-muted'
      }
    >
      <Icon size={16} />
    </span>
  );
}

function OwnerText({ asset }: { asset: AssetAdminDto }): ReactNode {
  const owner = asset.userId ?? asset.ownerApiKeyId;
  if (owner === null) return <span className="text-muted">{'—'}</span>;
  return (
    <span className="mono text-xs" title={owner}>
      {owner.slice(0, 8)}
    </span>
  );
}

function ExpiryText({ asset, now }: { asset: AssetAdminDto; now: number }): ReactNode {
  const { t } = useI18n();
  if (asset.expiresAt === null) {
    return <span className="text-muted">{t('capability.assets.noExpiry')}</span>;
  }
  if (asset.expiresAt <= now) {
    return <span className="text-danger">{t('capability.assets.expired')}</span>;
  }
  return <span>{describeSpan(t, describeTimeUntil(asset.expiresAt, now))}</span>;
}

function AssetTitle({ asset }: { asset: AssetAdminDto }): ReactNode {
  const { t } = useI18n();
  return (
    <div className="min-w-0">
      <p className="truncate text-sm text-text" title={asset.title ?? asset.id}>
        {assetDisplayName(asset)}
      </p>
      <p className="tabular text-[11px] leading-4 text-muted">
        {t(ASSET_KIND_KEYS[asset.kind])} {'·'} {formatBytes(asset.bytes)}
      </p>
    </div>
  );
}

interface RowProps {
  asset: AssetAdminDto;
  now: number;
  onDelete: (asset: AssetAdminDto) => void;
}

function DeleteAssetButton({ asset, onDelete, showsLabel }: {
  asset: AssetAdminDto;
  onDelete: RowProps['onDelete'];
  showsLabel: boolean;
}): ReactNode {
  const { t } = useI18n();
  return (
    <Button
      size="sm"
      variant="ghost"
      leftIcon={<Trash2 size={12} aria-hidden="true" />}
      aria-label={t('capability.assets.deleteNamed', { name: assetDisplayName(asset) })}
      onClick={() => {
        onDelete(asset);
      }}
    >
      {showsLabel ? t('capability.assets.delete') : null}
    </Button>
  );
}

function AssetCard({ asset, now, onDelete }: RowProps): ReactNode {
  const { t } = useI18n();
  return (
    <Card className="space-y-2">
      <div className="flex items-center gap-2.5">
        <AssetThumb asset={asset} />
        <AssetTitle asset={asset} />
      </div>
      <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-muted">
        <Badge tone="neutral">{t(ASSET_ORIGIN_KEYS[asset.origin])}</Badge>
        <ExpiryText asset={asset} now={now} />
        <DeleteAssetButton asset={asset} onDelete={onDelete} showsLabel={false} />
      </div>
    </Card>
  );
}

function AssetTableRow({ asset, now, onDelete }: RowProps): ReactNode {
  const { t } = useI18n();
  return (
    <TableRow hover>
      <TableCell>
        <div className="flex items-center gap-2.5">
          <AssetThumb asset={asset} />
          <AssetTitle asset={asset} />
        </div>
      </TableCell>
      <TableCell>
        <OwnerText asset={asset} />
      </TableCell>
      <TableCell>
        <Badge tone="neutral">{t(ASSET_ORIGIN_KEYS[asset.origin])}</Badge>
      </TableCell>
      <TableCell className="whitespace-nowrap text-xs text-muted">
        {formatRelativeEpoch(t, asset.createdAt, now)}
      </TableCell>
      <TableCell className="whitespace-nowrap text-xs">
        <ExpiryText asset={asset} now={now} />
      </TableCell>
      <TableCell>
        <div className="flex justify-end">
          <DeleteAssetButton asset={asset} onDelete={onDelete} showsLabel />
        </div>
      </TableCell>
    </TableRow>
  );
}

export interface AssetsTableProps {
  assets: readonly AssetAdminDto[];
  now: number;
  narrow: boolean;
  onDelete: (asset: AssetAdminDto) => void;
}

/** The asset table; below 640 px it is a list of cards. */
export function AssetsTable({ assets, now, narrow, onDelete }: AssetsTableProps): ReactNode {
  const { t } = useI18n();
  if (narrow) {
    return (
      <ul className="space-y-2.5 p-3" aria-label={t('capability.assets.caption')}>
        {assets.map((asset) => (
          <li key={asset.id}>
            <AssetCard asset={asset} now={now} onDelete={onDelete} />
          </li>
        ))}
      </ul>
    );
  }
  return (
    <Table minWidth={760} caption={t('capability.assets.caption')}>
      <TableHeader>
        <TableRow>
          <TableHead>{t('capability.assets.colAsset')}</TableHead>
          <TableHead>{t('capability.assets.colOwner')}</TableHead>
          <TableHead>{t('capability.assets.colOrigin')}</TableHead>
          <TableHead>{t('capability.assets.colCreated')}</TableHead>
          <TableHead>{t('capability.assets.colExpires')}</TableHead>
          <TableHead align="right">{t('capability.assets.colActions')}</TableHead>
        </TableRow>
      </TableHeader>
      <TableBody>
        {assets.map((asset) => (
          <AssetTableRow key={asset.id} asset={asset} now={now} onDelete={onDelete} />
        ))}
      </TableBody>
    </Table>
  );
}

/** What a purge removed (or, for a dry run, would remove): rows, files and bytes, apart. */
export function PurgeReportView({ report }: { report: PurgeReportDto }): ReactNode {
  const { t } = useI18n();
  return (
    <dl className="grid grid-cols-2 gap-x-4 gap-y-2 text-sm">
      <dt className="text-muted">{t('capability.assets.purgeSoftDeleted')}</dt>
      <dd className="tabular text-right text-text">{formatNumber(report.softDeleted)}</dd>
      <dt className="text-muted">{t('capability.assets.purgeRows')}</dt>
      <dd className="tabular text-right text-text">{formatNumber(report.rowsRemoved)}</dd>
      <dt className="text-muted">{t('capability.assets.purgeFiles')}</dt>
      <dd className="tabular text-right text-text">{formatNumber(report.filesRemoved)}</dd>
      <dt className="text-muted">{t('capability.assets.purgeBytes')}</dt>
      <dd className="tabular text-right text-text">{formatBytes(report.bytesFreed)}</dd>
    </dl>
  );
}

/** The dry run of a purge, requested each time the dialog opens; its failure is the dialog's. */
function usePurgePreview(open: boolean) {
  const { t } = useI18n();
  const [preview, setPreview] = useState<PurgeReportDto | null>(null);
  const [failure, setFailure] = useState<string | null>(null);

  useEffect(() => {
    if (!open) return;
    setPreview(null);
    setFailure(null);
    const controller = new AbortController();
    purgeAdminMediaAssets({ dryRun: true }, controller.signal)
      .then(setPreview)
      .catch((cause: unknown) => {
        if (controller.signal.aborted) return;
        setFailure(describeFailure(t, cause, 'capability.assets.purgeFailed'));
      });
    return () => {
      controller.abort();
    };
    // The dry run belongs to one opening; a language switch mid-dialog must not re-run it.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open]);

  return { preview, failure, setFailure };
}

export interface PurgeDialogProps {
  open: boolean;
  onClose: () => void;
  /** Called with the real run's report so the table and the usage refetch. */
  onPurged: (report: PurgeReportDto) => void;
}

/**
 * "Clear expired assets" in two steps: a dry run first, whose numbers fill the dialog, then
 * the real run on confirmation. Nothing is deleted until the administrator has seen how many
 * rows and bytes it concerns.
 */
export function PurgeDialog({ open, onClose, onPurged }: PurgeDialogProps): ReactNode {
  const { t } = useI18n();
  const { preview, failure, setFailure } = usePurgePreview(open);
  const [isRunning, setIsRunning] = useState(false);
  const isEmpty = preview !== null && preview.rowsRemoved === 0 && preview.softDeleted === 0;

  async function confirm(): Promise<void> {
    setIsRunning(true);
    setFailure(null);
    try {
      onPurged(await purgeAdminMediaAssets({ dryRun: false }));
      onClose();
    } catch (cause) {
      setFailure(describeFailure(t, cause, 'capability.assets.purgeFailed'));
    } finally {
      setIsRunning(false);
    }
  }

  return (
    <ConfirmDialog
      open={open}
      title={t('capability.assets.purgeTitle')}
      description={
        preview === null ? (
          <span className="flex items-center gap-2">
            <Spinner size={14} label={null} />
            {t('capability.assets.purgeChecking')}
          </span>
        ) : (
          <div className="space-y-3">
            <p>{t(isEmpty ? 'capability.assets.purgeNothing' : 'capability.assets.purgeBody')}</p>
            <PurgeReportView report={preview} />
          </div>
        )
      }
      confirmLabel={t('capability.assets.purgeConfirm')}
      destructive
      busy={isRunning}
      error={failure}
      isConfirmDisabled={!canConfirmPurge(preview)}
      onConfirm={() => {
        if (isEmpty) onClose();
        else void confirm();
      }}
      onCancel={onClose}
    />
  );
}

export interface DeleteAssetDialogProps {
  asset: AssetAdminDto | null;
  isBusy: boolean;
  error: string | null;
  onConfirm: () => void;
  onCancel: () => void;
}

/** The confirmation before one asset is soft-deleted. */
export function DeleteAssetDialog({
  asset,
  isBusy,
  error,
  onConfirm,
  onCancel,
}: DeleteAssetDialogProps): ReactNode {
  const { t } = useI18n();
  return (
    <ConfirmDialog
      open={asset !== null}
      title={t('capability.assets.deleteTitle', { name: asset ? assetDisplayName(asset) : '' })}
      description={t('capability.assets.deleteBody')}
      confirmLabel={t('capability.assets.delete')}
      destructive
      busy={isBusy}
      error={error}
      onConfirm={onConfirm}
      onCancel={onCancel}
    />
  );
}

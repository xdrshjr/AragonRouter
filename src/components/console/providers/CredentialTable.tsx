'use client';

import { memo, type ReactNode } from 'react';
import { ArrowUpToLine, Pencil, Plug, Trash2 } from 'lucide-react';
import { Button } from '@/components/ui/Button';
import { Checkbox } from '@/components/ui/Checkbox';
import { Switch } from '@/components/ui/Switch';
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@/components/ui/Table';
import { formatDateTimeShort } from '@/components/console/format';
import { describeLastCheck, describeTraffic } from '@/components/console/credential-view';
import { MAKE_PRIMARY_HINT } from '@/components/console/credential-copy';
import { CredentialStatus } from '@/components/console/providers/CredentialStatus';
import type { ActiveRowStates } from '@/components/console/providers/use-credential-test-queue';
import type { HeaderCheckboxState } from '@/components/console/providers/pool-selection';
import type { CredentialProbeResult, CredentialPublic } from '@/components/console/types';

/** Callbacks the table forwards to its rows. They must be stable so row memoisation holds. */
export interface CredentialRowActions {
  onToggleSelected: (id: string, selected: boolean) => void;
  onToggleEnabled: (credential: CredentialPublic, enabled: boolean) => void;
  onTest: (credential: CredentialPublic) => void;
  onEdit: (credential: CredentialPublic) => void;
  onMakePrimary: (credential: CredentialPublic) => void;
  onDelete: (credential: CredentialPublic) => void;
}

export interface CredentialTableProps extends CredentialRowActions {
  items: readonly CredentialPublic[];
  selected: ReadonlySet<string>;
  activeStates: ActiveRowStates;
  latestResults: ReadonlyMap<string, CredentialProbeResult>;
  /** Keys whose enable switch is mid-request. */
  pendingIds: ReadonlySet<string>;
  now: number;
  /** "Make primary" only means something under the failover strategy. */
  showMakePrimary: boolean;
  /** True while the list is being refetched; the rows stay but fade. */
  refreshing: boolean;
  header: HeaderCheckboxState;
  onToggleAll: (selected: boolean) => void;
}

interface CredentialRowProps extends CredentialRowActions {
  credential: CredentialPublic;
  selected: boolean;
  queueState: 'queued' | 'testing' | undefined;
  latest: CredentialProbeResult | null;
  pending: boolean;
  now: number;
  showMakePrimary: boolean;
}

function KeyCell({ credential }: { credential: CredentialPublic }): ReactNode {
  return (
    <TableCell className="max-w-[16rem]">
      <span className="block truncate font-medium text-text" title={credential.label}>
        {credential.label}
      </span>
      <span className="mono block truncate text-xs text-muted">
        {credential.maskedKey || '••••'}
      </span>
      <span className="block text-[11px] leading-4 text-muted" title={credential.createdAt ?? ''}>
        added {formatDateTimeShort(credential.createdAt)}
      </span>
    </TableCell>
  );
}

interface RowActionProps {
  label: string;
  name: string;
  icon: ReactNode;
  variant: 'secondary' | 'ghost' | 'danger';
  onClick: () => void;
  loading?: boolean;
  title?: string;
}

/** One small row button; the accessible name carries the key's label (`Delete Team key`). */
function RowAction(props: RowActionProps): ReactNode {
  const { label, name, icon, variant, onClick, loading, title } = props;
  return (
    <Button
      variant={variant}
      size="sm"
      loading={loading}
      loadingLabel="Testing"
      title={title}
      aria-label={`${label} ${name}`}
      onClick={onClick}
      leftIcon={icon}
    >
      {label}
    </Button>
  );
}

function ActionsCell({
  credential,
  testing,
  showMakePrimary,
  onTest,
  onEdit,
  onMakePrimary,
  onDelete,
}: Pick<CredentialRowProps, 'credential' | 'showMakePrimary'> &
  Omit<CredentialRowActions, 'onToggleSelected' | 'onToggleEnabled'> & {
    testing: boolean;
  }): ReactNode {
  const name = credential.label;
  return (
    <TableCell align="right">
      <div className="flex flex-wrap items-center justify-end gap-1.5">
        <RowAction
          label="Test"
          name={name}
          variant="secondary"
          loading={testing}
          icon={<Plug size={13} aria-hidden="true" />}
          onClick={() => {
            onTest(credential);
          }}
        />
        <RowAction
          label="Edit"
          name={name}
          variant="ghost"
          icon={<Pencil size={13} aria-hidden="true" />}
          onClick={() => {
            onEdit(credential);
          }}
        />
        {showMakePrimary ? (
          <RowAction
            label="Make primary"
            name={name}
            variant="ghost"
            title={MAKE_PRIMARY_HINT}
            icon={<ArrowUpToLine size={13} aria-hidden="true" />}
            onClick={() => {
              onMakePrimary(credential);
            }}
          />
        ) : null}
        <RowAction
          label="Delete"
          name={name}
          variant="danger"
          icon={<Trash2 size={13} aria-hidden="true" />}
          onClick={() => {
            onDelete(credential);
          }}
        />
      </div>
    </TableCell>
  );
}

/**
 * One key. Memoised: a pool page is up to hundreds of rows and a running test queue
 * updates a few of them every 100 ms, so a row re-renders only when its own props change.
 */
export const CredentialRow = memo(function CredentialRow(props: CredentialRowProps): ReactNode {
  const { credential, selected, queueState, latest, pending, now, showMakePrimary } = props;
  const traffic = describeTraffic(credential, now);
  return (
    <TableRow hover className={selected ? 'bg-[color:var(--brand-soft)]' : undefined}>
      <TableCell className="w-10">
        <Checkbox
          checked={selected}
          label={`Select ${credential.label}`}
          onCheckedChange={(next) => {
            props.onToggleSelected(credential.id, next);
          }}
        />
      </TableCell>
      <KeyCell credential={credential} />
      <TableCell>
        <CredentialStatus
          credential={credential}
          now={now}
          queueState={queueState}
          latest={latest}
        />
      </TableCell>
      <TableCell>
        <Switch
          checked={credential.enabled}
          onCheckedChange={(next) => {
            props.onToggleEnabled(credential, next);
          }}
          label={`${credential.enabled ? 'Disable' : 'Enable'} ${credential.label}`}
          pending={pending}
          size="sm"
        />
      </TableCell>
      <TableCell className="whitespace-nowrap text-xs text-muted">
        {describeLastCheck(credential, now)}
      </TableCell>
      <TableCell className="whitespace-nowrap">
        <span className="tabular block text-xs text-text">{traffic.counts}</span>
        <span className="block text-[11px] leading-4 text-muted">{traffic.lastUsed}</span>
      </TableCell>
      <ActionsCell
        credential={credential}
        testing={queueState === 'testing'}
        showMakePrimary={showMakePrimary}
        onTest={props.onTest}
        onEdit={props.onEdit}
        onMakePrimary={props.onMakePrimary}
        onDelete={props.onDelete}
      />
    </TableRow>
  );
});

/** The key table. Rows are keyed by id and fed only primitives and stable callbacks. */
export function CredentialTable(props: CredentialTableProps): ReactNode {
  const { items, selected, activeStates, latestResults, pendingIds, header } = props;
  return (
    <div className={props.refreshing ? 'opacity-60 transition-opacity' : 'transition-opacity'}>
      <Table minWidth={960} caption="Provider API keys" aria-busy={props.refreshing || undefined}>
        <TableHeader>
          <TableRow>
            <TableHead className="w-10">
              <Checkbox
                checked={header.checked}
                indeterminate={header.indeterminate}
                label="Select all loaded keys"
                onCheckedChange={props.onToggleAll}
              />
            </TableHead>
            <TableHead>Key</TableHead>
            <TableHead>Status</TableHead>
            <TableHead>Enabled</TableHead>
            <TableHead>Last check</TableHead>
            <TableHead>Traffic</TableHead>
            <TableHead align="right">Actions</TableHead>
          </TableRow>
        </TableHeader>
        <TableBody>
          {items.map((credential) => (
            <CredentialRow
              key={credential.id}
              credential={credential}
              selected={selected.has(credential.id)}
              queueState={activeStates.get(credential.id)}
              latest={latestResults.get(credential.id) ?? null}
              pending={pendingIds.has(credential.id)}
              now={props.now}
              showMakePrimary={props.showMakePrimary}
              onToggleSelected={props.onToggleSelected}
              onToggleEnabled={props.onToggleEnabled}
              onTest={props.onTest}
              onEdit={props.onEdit}
              onMakePrimary={props.onMakePrimary}
              onDelete={props.onDelete}
            />
          ))}
        </TableBody>
      </Table>
    </div>
  );
}

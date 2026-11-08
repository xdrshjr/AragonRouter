'use client';

import { memo, useRef, type MouseEvent, type ReactNode } from 'react';
import { ArrowDown, ArrowUp, ArrowUpDown, ArrowUpToLine, Pencil, Plug, Trash2 } from 'lucide-react';
import { Badge } from '@/components/ui/Badge';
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
import {
  describeExpiry,
  describeLastCheck,
  describeTraffic,
} from '@/components/console/credential-view';
import {
  MAKE_PRIMARY_HINT,
  NOT_SAVED_BADGE,
  NOT_SAVED_HINT,
  SORT_LABELS,
} from '@/components/console/credential-copy';
import { CredentialStatus } from '@/components/console/providers/CredentialStatus';
import {
  ariaSortOf,
  INITIAL_SORT,
  type PoolSort,
} from '@/components/console/providers/credential-pool-state';
import type { ActiveRowStates } from '@/components/console/providers/use-credential-test-queue';
import type { HeaderCheckboxState } from '@/components/console/providers/pool-selection';
import type {
  CredentialProbeResult,
  CredentialPublic,
  CredentialSortKey,
} from '@/components/console/types';

/** Callbacks the table forwards to its rows. They must be stable so row memoisation holds. */
export interface CredentialRowActions {
  /** `shiftKey` is true when the box was clicked with Shift held (range selection). */
  onToggleSelected: (id: string, selected: boolean, shiftKey?: boolean) => void;
  onToggleEnabled: (credential: CredentialPublic, enabled: boolean) => void;
  onTest: (credential: CredentialPublic) => void;
  onEdit: (credential: CredentialPublic) => void;
  onMakePrimary: (credential: CredentialPublic) => void;
  onDelete: (credential: CredentialPublic) => void;
  /** Open the details drawer. */
  onOpen?: (credential: CredentialPublic) => void;
}

export interface CredentialTableProps extends CredentialRowActions {
  items: readonly CredentialPublic[];
  selected: ReadonlySet<string>;
  activeStates: ActiveRowStates;
  latestResults: ReadonlyMap<string, CredentialProbeResult>;
  /** Keys whose enable switch is mid-request. */
  pendingIds: ReadonlySet<string>;
  /** Writes the gateway refused, by key id: the row then says `Not saved`. */
  writeErrors: ReadonlyMap<string, string>;
  now: number;
  /** "Make primary" only means something under the failover strategy. */
  showMakePrimary: boolean;
  /** True while the list is being refetched; the rows stay but fade. */
  refreshing: boolean;
  header: HeaderCheckboxState;
  onToggleAll: (selected: boolean) => void;
  /** Current sort; headers become buttons when `onSort` is given. */
  sort?: PoolSort;
  onSort?: (key: CredentialSortKey) => void;
  /** Render cards instead of a table (narrow screens). */
  narrow?: boolean;
}

interface CredentialRowProps extends CredentialRowActions {
  credential: CredentialPublic;
  selected: boolean;
  queueState: 'queued' | 'testing' | undefined;
  latest: CredentialProbeResult | null;
  pending: boolean;
  /** Why the last write to this key failed; `null` once it went through. */
  writeError: string | null;
  now: number;
  showMakePrimary: boolean;
}

/** Id of the `Not saved` badge, so the switch can point at it with `aria-describedby`. */
function notSavedId(credentialId: string): string {
  return `not-saved-${credentialId}`;
}

/**
 * The trace a refused write leaves on its row.
 *
 * A toast is gone in four seconds; this stays until the write succeeds, and it is read by
 * screen readers (title + `aria-describedby` on the switch), not only seen.
 */
function NotSaved({
  credentialId,
  writeError,
}: {
  credentialId: string;
  writeError: string | null;
}): ReactNode {
  if (writeError === null) return null;
  return (
    <Badge
      tone="danger"
      id={notSavedId(credentialId)}
      title={`${NOT_SAVED_HINT} ${writeError}`}
      className="ml-1.5"
    >
      {NOT_SAVED_BADGE}
    </Badge>
  );
}

/** A click inside a control must not also open the drawer behind it. */
function stop(event: MouseEvent): void {
  event.stopPropagation();
}

/** The label is a real button: the keyboard route into the drawer (a row click is for the mouse). */
function OpenLabel({
  credential,
  onOpen,
}: Pick<CredentialRowProps, 'credential' | 'onOpen'>): ReactNode {
  if (!onOpen) {
    return (
      <span className="block truncate font-medium text-text" title={credential.label}>
        {credential.label}
      </span>
    );
  }
  return (
    <button
      type="button"
      aria-haspopup="dialog"
      aria-label={`Open details of ${credential.label}`}
      title={credential.label}
      onClick={(event) => {
        event.stopPropagation();
        onOpen(credential);
      }}
      className={
        'block max-w-full truncate rounded text-left font-medium text-text ' +
        'hover:underline focus-visible:outline focus-visible:outline-2 ' +
        'focus-visible:outline-offset-2 focus-visible:outline-brand'
      }
    >
      {credential.label}
    </button>
  );
}

function KeyCell({
  credential,
  onOpen,
}: Pick<CredentialRowProps, 'credential' | 'onOpen'>): ReactNode {
  return (
    <TableCell className="max-w-[16rem]">
      <OpenLabel credential={credential} onOpen={onOpen} />
      <span className="mono block truncate text-xs text-muted">
        {credential.maskedKey || '••••'}
      </span>
      {credential.note ? (
        <span className="block truncate text-[11px] leading-4 text-muted" title={credential.note}>
          {credential.note}
        </span>
      ) : (
        <span className="block text-[11px] leading-4 text-muted" title={credential.createdAt ?? ''}>
          added {formatDateTimeShort(credential.createdAt)}
        </span>
      )}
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

type ActionButtonsProps = Pick<CredentialRowProps, 'credential' | 'showMakePrimary'> &
  Omit<CredentialRowActions, 'onToggleSelected' | 'onToggleEnabled' | 'onOpen'> & {
    testing: boolean;
  };

function ActionButtons({
  credential,
  testing,
  showMakePrimary,
  onTest,
  onEdit,
  onMakePrimary,
  onDelete,
}: ActionButtonsProps): ReactNode {
  const name = credential.label;
  return (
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
  );
}

/** The selection box; remembers whether Shift was held for the click that toggles it. */
function RowCheckbox({
  credential,
  selected,
  onToggleSelected,
}: Pick<CredentialRowProps, 'credential' | 'selected' | 'onToggleSelected'>): ReactNode {
  const shift = useRef(false);
  return (
    <span
      onClickCapture={(event) => {
        shift.current = event.shiftKey;
      }}
    >
      <Checkbox
        checked={selected}
        label={`Select ${credential.label}`}
        onCheckedChange={(next) => {
          onToggleSelected(credential.id, next, shift.current);
          shift.current = false;
        }}
      />
    </span>
  );
}

function ExpiryCell({ credential, now }: { credential: CredentialPublic; now: number }): ReactNode {
  const expiry = describeExpiry(credential, now);
  if (credential.expiry === 'none') return <span className="text-xs text-muted">—</span>;
  return (
    <Badge tone={expiry.tone} title={expiry.title ?? undefined}>
      {expiry.label}
    </Badge>
  );
}

/**
 * One key. Memoised: a pool page is up to hundreds of rows and a running test queue
 * updates a few of them every 100 ms, so a row re-renders only when its own props change.
 * Clicking the empty part of the row opens the drawer; every control inside stops that.
 */
export const CredentialRow = memo(function CredentialRow(props: CredentialRowProps): ReactNode {
  const { credential, selected, queueState, latest, pending, writeError, now, showMakePrimary } =
    props;
  const traffic = describeTraffic(credential, now);
  const describedBy = writeError === null ? undefined : notSavedId(credential.id);
  return (
    <TableRow
      hover
      className={
        (selected ? 'bg-[color:var(--select-tint)] ' : '') + (props.onOpen ? 'cursor-pointer' : '')
      }
      onClick={props.onOpen ? () => props.onOpen?.(credential) : undefined}
    >
      <TableCell className="w-10" onClick={stop}>
        <RowCheckbox
          credential={credential}
          selected={selected}
          onToggleSelected={props.onToggleSelected}
        />
      </TableCell>
      <KeyCell credential={credential} onOpen={props.onOpen} />
      <TableCell>
        <CredentialStatus
          credential={credential}
          now={now}
          queueState={queueState}
          latest={latest}
        />
        <NotSaved credentialId={credential.id} writeError={writeError} />
      </TableCell>
      <TableCell onClick={stop}>
        <Switch
          checked={credential.enabled}
          onCheckedChange={(next) => {
            props.onToggleEnabled(credential, next);
          }}
          label={`${credential.enabled ? 'Disable' : 'Enable'} ${credential.label}`}
          describedBy={describedBy}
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
      <TableCell className="whitespace-nowrap">
        <ExpiryCell credential={credential} now={now} />
      </TableCell>
      <TableCell align="right" onClick={stop}>
        <ActionButtons
          credential={credential}
          testing={queueState === 'testing'}
          showMakePrimary={showMakePrimary}
          onTest={props.onTest}
          onEdit={props.onEdit}
          onMakePrimary={props.onMakePrimary}
          onDelete={props.onDelete}
        />
      </TableCell>
    </TableRow>
  );
});

/**
 * The narrow-screen form of a row: the same facts as a card, keeping the selection box,
 * the status badge, the switch and the action buttons.
 */
export const CredentialCard = memo(function CredentialCard(props: CredentialRowProps): ReactNode {
  const { credential, selected, queueState, latest, pending, writeError, now, showMakePrimary } =
    props;
  const describedBy = writeError === null ? undefined : notSavedId(credential.id);
  return (
    <li
      className={
        'space-y-2 px-3 py-3 ' + (selected ? 'bg-[color:var(--select-tint)]' : 'bg-surface')
      }
    >
      <div className="flex items-start gap-3">
        <RowCheckbox
          credential={credential}
          selected={selected}
          onToggleSelected={props.onToggleSelected}
        />
        <div className="min-w-0 flex-1">
          <OpenLabel credential={credential} onOpen={props.onOpen} />
          <span className="mono block truncate text-xs text-muted">
            {credential.maskedKey || '••••'}
          </span>
        </div>
        <Switch
          checked={credential.enabled}
          onCheckedChange={(next) => {
            props.onToggleEnabled(credential, next);
          }}
          label={`${credential.enabled ? 'Disable' : 'Enable'} ${credential.label}`}
          describedBy={describedBy}
          pending={pending}
          size="sm"
        />
      </div>
      <CredentialStatus credential={credential} now={now} queueState={queueState} latest={latest} />
      <NotSaved credentialId={credential.id} writeError={writeError} />
      <p className="text-[11px] leading-4 text-muted">
        {describeLastCheck(credential, now)} · {describeTraffic(credential, now).counts}
      </p>
      <ActionButtons
        credential={credential}
        testing={queueState === 'testing'}
        showMakePrimary={showMakePrimary}
        onTest={props.onTest}
        onEdit={props.onEdit}
        onMakePrimary={props.onMakePrimary}
        onDelete={props.onDelete}
      />
    </li>
  );
});

interface SortableHeadProps {
  sortKey: CredentialSortKey;
  sort: PoolSort;
  onSort: (key: CredentialSortKey) => void;
  children: ReactNode;
}

/** A column header that sorts: a button inside the `th`, `aria-sort` on the cell. */
function SortableHead({ sortKey, sort, onSort, children }: SortableHeadProps): ReactNode {
  const state = ariaSortOf(sort, sortKey);
  const Icon = state === 'ascending' ? ArrowUp : state === 'descending' ? ArrowDown : ArrowUpDown;
  return (
    <TableHead aria-sort={state}>
      <button
        type="button"
        onClick={() => {
          onSort(sortKey);
        }}
        title={`Sort by ${SORT_LABELS[sortKey].toLowerCase()}`}
        className={
          'inline-flex items-center gap-1 rounded uppercase tracking-[inherit] ' +
          'hover:text-text focus-visible:outline focus-visible:outline-2 ' +
          'focus-visible:outline-offset-2 focus-visible:outline-brand'
        }
      >
        {children}
        <Icon size={11} aria-hidden="true" className={state === 'none' ? 'opacity-50' : ''} />
      </button>
    </TableHead>
  );
}

function HeaderCell({
  sortKey,
  props,
  children,
}: {
  sortKey: CredentialSortKey;
  props: CredentialTableProps;
  children: ReactNode;
}): ReactNode {
  if (!props.onSort) return <TableHead>{children}</TableHead>;
  return (
    <SortableHead sortKey={sortKey} sort={props.sort ?? INITIAL_SORT} onSort={props.onSort}>
      {children}
    </SortableHead>
  );
}

function rowProps(props: CredentialTableProps, credential: CredentialPublic) {
  return {
    credential,
    selected: props.selected.has(credential.id),
    queueState: props.activeStates.get(credential.id),
    latest: props.latestResults.get(credential.id) ?? null,
    pending: props.pendingIds.has(credential.id),
    writeError: props.writeErrors.get(credential.id) ?? null,
    now: props.now,
    showMakePrimary: props.showMakePrimary,
    onToggleSelected: props.onToggleSelected,
    onToggleEnabled: props.onToggleEnabled,
    onTest: props.onTest,
    onEdit: props.onEdit,
    onMakePrimary: props.onMakePrimary,
    onDelete: props.onDelete,
    onOpen: props.onOpen,
  };
}

/** From this many loaded rows on, off-screen rows are skipped by the browser (CSS only). */
export const LARGE_LIST_ROWS = 500;

/** The key table (or, on a narrow screen, cards). Rows are keyed by id. */
export function CredentialTable(props: CredentialTableProps): ReactNode {
  const { items, header } = props;
  const fade = props.refreshing ? 'opacity-60 transition-opacity' : 'transition-opacity';
  const large = items.length >= LARGE_LIST_ROWS ? 'true' : undefined;
  if (props.narrow) {
    return (
      <div className={fade}>
        <div className="flex items-center gap-2 border-b border-border px-3 py-2">
          <Checkbox
            checked={header.checked}
            indeterminate={header.indeterminate}
            label="Select all loaded keys"
            onCheckedChange={props.onToggleAll}
          />
          <span className="text-xs text-muted">Select all loaded keys</span>
        </div>
        <ul
          aria-label="Provider API keys"
          data-large-list={large}
          className="divide-y divide-border"
        >
          {items.map((credential) => (
            <CredentialCard key={credential.id} {...rowProps(props, credential)} />
          ))}
        </ul>
      </div>
    );
  }
  return (
    <div className={fade} data-large-list={large}>
      <Table minWidth={1040} caption="Provider API keys" aria-busy={props.refreshing || undefined}>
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
            <HeaderCell sortKey="label" props={props}>
              Key
            </HeaderCell>
            <HeaderCell sortKey="health" props={props}>
              Status
            </HeaderCell>
            <TableHead>Enabled</TableHead>
            <HeaderCell sortKey="lastChecked" props={props}>
              Last check
            </HeaderCell>
            <HeaderCell sortKey="lastUsed" props={props}>
              Traffic
            </HeaderCell>
            <HeaderCell sortKey="expires" props={props}>
              Expires
            </HeaderCell>
            <TableHead align="right">Actions</TableHead>
          </TableRow>
        </TableHeader>
        <TableBody>
          {items.map((credential) => (
            <CredentialRow key={credential.id} {...rowProps(props, credential)} />
          ))}
        </TableBody>
      </Table>
    </div>
  );
}

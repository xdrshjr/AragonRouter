'use client';

import { useMemo, useState, type ReactNode, type Ref } from 'react';
import {
  ArrowDown,
  ArrowUp,
  Download,
  Keyboard,
  ListFilter,
  Plus,
  Search,
  Trash2,
  Upload,
} from 'lucide-react';
import { Button } from '@/components/ui/Button';
import { Input } from '@/components/ui/Input';
import { Select } from '@/components/ui/Select';
import { Tabs, type TabItem } from '@/components/ui/Tabs';
import {
  DELETE_FAILED_HINT,
  DELETE_FAILED_LABEL,
  FILTER_LABELS,
  SORT_LABELS,
} from '@/components/console/credential-copy';
import { NARROW_QUERY, useMediaQuery } from '@/components/console/use-media-query';
import type { PoolSort } from '@/components/console/providers/credential-pool-state';
import { TestModeMenu } from '@/components/console/providers/TestModeMenu';
import type { QueueMode } from '@/components/console/credential-test-queue';
import {
  CREDENTIAL_SORT_KEYS,
  CREDENTIAL_STATUS_FILTERS,
  type CredentialSortKey,
  type CredentialStatusFilter,
  type CredentialSummary,
} from '@/components/console/types';

export interface CredentialToolbarProps {
  searchInput: string;
  onSearchChange: (value: string) => void;
  status: CredentialStatusFilter;
  onStatusChange: (status: CredentialStatusFilter) => void;
  summary: CredentialSummary;
  onAdd: () => void;
  onImport: () => void;
  onTestAll: (mode: QueueMode) => void;
  concurrency: number;
  onConcurrencyChange: (value: number) => void;
  /** A test run (or the id walk that precedes it) is in progress. */
  testBusy: boolean;
  /** Add / import are refused while the pool is full or a write is running. */
  writesDisabled?: boolean;
  /** Focus target of the `/` shortcut. */
  searchRef?: Ref<HTMLInputElement>;
  sort?: PoolSort;
  /** Pick a column directly (the narrow-screen replacement for the table headers). */
  onSortChange?: (key: CredentialSortKey, order: PoolSort['order']) => void;
  onExport?: () => void;
  exporting?: boolean;
  /** Download the pool's activity timeline as CSV. */
  onExportEvents?: () => void;
  exportingEvents?: boolean;
  onShowShortcuts?: () => void;
  /** One-click cleanup of the keys matching the current filters (only offered on `failed`). */
  onDeleteFailed?: () => void;
  /** N of that button: the list's own `total`, which counts the rows that are not loaded. */
  deleteFailedCount?: number | null;
}

/** Counts shown on the tabs the pool counters can answer for. */
function filterBadge(
  filter: CredentialStatusFilter,
  summary: CredentialSummary,
): number | undefined {
  if (filter === 'all') return summary.total;
  if (filter === 'enabled') return summary.enabled;
  if (filter === 'disabled') return summary.disabled;
  if (filter === 'healthy') return summary.available;
  if (filter === 'cooling') return summary.cooling;
  if (filter === 'attention') return summary.attention;
  return undefined;
}

type FilterProps = Pick<
  CredentialToolbarProps,
  'searchInput' | 'onSearchChange' | 'status' | 'onStatusChange' | 'summary' | 'searchRef'
>;

const SORT_OPTIONS = CREDENTIAL_SORT_KEYS.map((key) => ({ value: key, label: SORT_LABELS[key] }));

/** Sort picker for screens without column headers: a field and a direction toggle. */
function SortPicker({
  sort,
  onChange,
}: {
  sort: PoolSort;
  onChange: (key: CredentialSortKey, order: PoolSort['order']) => void;
}): ReactNode {
  const Icon = sort.order === 'asc' ? ArrowUp : ArrowDown;
  return (
    <div className="flex items-center gap-1.5">
      <div className="w-36">
        <Select
          aria-label="Sort keys by"
          options={SORT_OPTIONS}
          value={sort.sort}
          onChange={(event) => {
            onChange(event.target.value as CredentialSortKey, sort.order);
          }}
        />
      </div>
      <Button
        size="icon"
        variant="secondary"
        aria-label={
          sort.order === 'asc'
            ? 'Ascending, press for descending'
            : 'Descending, press for ascending'
        }
        onClick={() => {
          onChange(sort.sort, sort.order === 'asc' ? 'desc' : 'asc');
        }}
      >
        <Icon size={14} aria-hidden="true" />
      </Button>
    </div>
  );
}

/** Search box and the status segment. */
function ToolbarFilters(props: FilterProps): ReactNode {
  const { status, summary } = props;
  const items = useMemo<TabItem<CredentialStatusFilter>[]>(() => {
    // Available, Cooling and Needs attention are reached from the summary tiles only, so
    // each gets a tab while it is the active filter.
    const filters: CredentialStatusFilter[] = [...CREDENTIAL_STATUS_FILTERS];
    if (!filters.includes(status)) filters.push(status);
    return filters.map((filter) => ({
      value: filter,
      label: FILTER_LABELS[filter],
      badge: filterBadge(filter, summary),
    }));
  }, [status, summary]);

  const narrow = useMediaQuery(NARROW_QUERY);
  const [filtersOpen, setFiltersOpen] = useState(false);
  const showTabs = !narrow || filtersOpen;
  return (
    <div className="flex min-w-0 flex-1 flex-wrap items-center gap-3">
      <div className="w-full sm:w-64">
        <Input
          ref={props.searchRef}
          type="search"
          value={props.searchInput}
          onChange={(event) => {
            props.onSearchChange(event.target.value);
          }}
          leading={<Search size={14} aria-hidden="true" />}
          placeholder="Search label or mask"
          aria-label="Search keys by label or mask"
          autoComplete="off"
          spellCheck={false}
        />
      </div>
      {narrow ? (
        <Button
          size="sm"
          variant="secondary"
          aria-expanded={filtersOpen}
          leftIcon={<ListFilter size={13} aria-hidden="true" />}
          onClick={() => {
            setFiltersOpen((open) => !open);
          }}
        >
          Filters{status !== 'all' ? ` · ${FILTER_LABELS[status]}` : ''}
        </Button>
      ) : null}
      {showTabs ? (
        <Tabs
          items={items}
          value={status}
          onChange={props.onStatusChange}
          label="Filter keys by status"
        />
      ) : null}
    </div>
  );
}

type ActionProps = Pick<
  CredentialToolbarProps,
  | 'summary'
  | 'onAdd'
  | 'onImport'
  | 'onTestAll'
  | 'concurrency'
  | 'onConcurrencyChange'
  | 'testBusy'
  | 'writesDisabled'
  | 'sort'
  | 'onSortChange'
  | 'onExport'
  | 'exporting'
  | 'onExportEvents'
  | 'exportingEvents'
  | 'onShowShortcuts'
  | 'onDeleteFailed'
  | 'deleteFailedCount'
  | 'status'
>;

/** The failed-key cleanup: only while the list is filtered to the failed keys. */
function DeleteFailedButton(props: ActionProps): ReactNode {
  const count = props.deleteFailedCount ?? 0;
  if (props.status !== 'failed' || !props.onDeleteFailed || count <= 0) return null;
  return (
    <Button
      variant="danger"
      size="sm"
      title={DELETE_FAILED_HINT}
      disabled={props.testBusy}
      onClick={props.onDeleteFailed}
      leftIcon={<Trash2 size={13} aria-hidden="true" />}
    >
      {DELETE_FAILED_LABEL} ({count})
    </Button>
  );
}

/** Test all, Import and Add. */
function ToolbarActions(props: ActionProps): ReactNode {
  const { writesDisabled = false } = props;
  const narrow = useMediaQuery(NARROW_QUERY);
  return (
    <div className="flex flex-wrap items-center gap-2">
      {narrow && props.sort && props.onSortChange ? (
        <SortPicker sort={props.sort} onChange={props.onSortChange} />
      ) : null}
      <DeleteFailedButton {...props} />
      <TestModeMenu
        label="Test all"
        align="right"
        onRun={props.onTestAll}
        concurrency={props.concurrency}
        onConcurrencyChange={props.onConcurrencyChange}
        disabled={props.testBusy || props.summary.enabled === 0}
      />
      {props.onExport ? (
        <Button
          variant="secondary"
          size="sm"
          onClick={props.onExport}
          loading={props.exporting}
          loadingLabel="Exporting"
          title="Download a CSV of labels, masked keys, status and notes (never the keys)"
          leftIcon={<Download size={13} aria-hidden="true" />}
        >
          Export metadata
        </Button>
      ) : null}
      {props.onExportEvents ? (
        <Button
          variant="ghost"
          size="sm"
          onClick={props.onExportEvents}
          loading={props.exportingEvents}
          loadingLabel="Exporting"
          title="Download the pool's activity (status changes, edits, alerts) as CSV"
          leftIcon={<Download size={13} aria-hidden="true" />}
        >
          Export activity
        </Button>
      ) : null}
      <Button
        variant="secondary"
        size="sm"
        onClick={props.onImport}
        disabled={writesDisabled}
        leftIcon={<Upload size={13} aria-hidden="true" />}
      >
        Import .txt
      </Button>
      <Button
        variant="primary"
        size="sm"
        onClick={props.onAdd}
        disabled={writesDisabled}
        leftIcon={<Plus size={14} aria-hidden="true" />}
      >
        Add key
      </Button>
      {props.onShowShortcuts ? (
        <Button
          variant="ghost"
          size="icon"
          aria-label="Keyboard shortcuts"
          title="Keyboard shortcuts (?)"
          onClick={props.onShowShortcuts}
        >
          <Keyboard size={15} aria-hidden="true" />
        </Button>
      ) : null}
    </div>
  );
}

/** Search, status segment and the three primary actions. */
export function CredentialToolbar(props: CredentialToolbarProps): ReactNode {
  return (
    <div className="flex flex-wrap items-center justify-between gap-3">
      <ToolbarFilters {...props} />
      <ToolbarActions {...props} />
    </div>
  );
}

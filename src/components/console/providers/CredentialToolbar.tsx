'use client';

import { useMemo, type ReactNode } from 'react';
import { Plus, Search, Upload } from 'lucide-react';
import { Button } from '@/components/ui/Button';
import { Input } from '@/components/ui/Input';
import { Tabs, type TabItem } from '@/components/ui/Tabs';
import { FILTER_LABELS } from '@/components/console/credential-copy';
import { TestModeMenu } from '@/components/console/providers/TestModeMenu';
import type { QueueMode } from '@/components/console/credential-test-queue';
import {
  CREDENTIAL_STATUS_FILTERS,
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
  'searchInput' | 'onSearchChange' | 'status' | 'onStatusChange' | 'summary'
>;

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

  return (
    <div className="flex min-w-0 flex-1 flex-wrap items-center gap-3">
      <div className="w-full sm:w-64">
        <Input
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
      <Tabs
        items={items}
        value={status}
        onChange={props.onStatusChange}
        label="Filter keys by status"
      />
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
>;

/** Test all, Import and Add. */
function ToolbarActions(props: ActionProps): ReactNode {
  const { writesDisabled = false } = props;
  return (
    <div className="flex flex-wrap items-center gap-2">
      <TestModeMenu
        label="Test all"
        align="right"
        onRun={props.onTestAll}
        concurrency={props.concurrency}
        onConcurrencyChange={props.onConcurrencyChange}
        disabled={props.testBusy || props.summary.enabled === 0}
      />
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

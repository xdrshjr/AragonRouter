'use client';

import type { ReactNode } from 'react';
import { TIER_KEYS } from '@/components/console/intelligence/intelligence-copy';
import type { GuidanceItem } from '@/components/console/intelligence/guidance-types';
import {
  neverDelivered,
  scopeChips,
} from '@/components/console/intelligence/guidance-view';
import { Badge } from '@/components/ui/Badge';
import { cn } from '@/components/ui/cn';
import { Switch } from '@/components/ui/Switch';
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@/components/ui/Table';
import { useI18n } from '@/i18n/LocaleProvider';

export interface GuidanceTableProps {
  items: readonly GuidanceItem[];
  /** The current guidance sub-budget, against which "never delivered" is judged. */
  budgetUnits: number;
  pending: ReadonlySet<string>;
  onOpen: (item: GuidanceItem) => void;
  onToggle: (item: GuidanceItem, enabled: boolean) => void;
}

function ScopeChips({ values, allKey, label }: {
  values: readonly string[] | null;
  allKey: 'intelligence.guidance.allModels' | 'intelligence.guidance.allTiers';
  label: (value: string) => string;
}): ReactNode {
  const { t } = useI18n();
  const chips = scopeChips(values);
  if (!chips) return <Badge>{t(allKey)}</Badge>;
  return (
    <>
      {chips.shown.map((value) => (
        <Badge key={value} mono>
          {label(value)}
        </Badge>
      ))}
      {chips.more > 0 ? <Badge>{t('intelligence.guidance.moreChips', { count: chips.more })}</Badge> : null}
    </>
  );
}

function ScopeCell({ item }: { item: GuidanceItem }): ReactNode {
  const { t } = useI18n();
  return (
    <div className="flex max-w-[18rem] flex-wrap gap-1">
      <ScopeChips values={item.models} allKey="intelligence.guidance.allModels" label={(value) => value} />
      <ScopeChips
        values={item.tiers}
        allKey="intelligence.guidance.allTiers"
        label={(value) => t(TIER_KEYS[value as keyof typeof TIER_KEYS])}
      />
    </div>
  );
}

function GuidanceRow({ item, budgetUnits, busy, onOpen, onToggle }: {
  item: GuidanceItem;
  budgetUnits: number;
  busy: boolean;
  onOpen: GuidanceTableProps['onOpen'];
  onToggle: GuidanceTableProps['onToggle'];
}): ReactNode {
  const { t } = useI18n();
  const never = neverDelivered(item.units, budgetUnits);
  return (
    <TableRow data-guidance-id={item.id} data-never-delivered={never ? 'true' : undefined}>
      <TableCell>
        <button
          type="button"
          aria-label={t('intelligence.guidance.rowAria', { title: item.title })}
          onClick={() => {
            onOpen(item);
          }}
          className="block max-w-[20rem] truncate text-left text-sm font-medium text-text hover:underline focus-visible:outline focus-visible:outline-2 focus-visible:outline-brand"
        >
          {item.title}
        </button>
        <span className="mt-1 flex flex-wrap gap-1">
          {item.always ? <Badge tone="brand">{t('intelligence.guidance.always')}</Badge> : null}
          {item.enabled ? null : <Badge tone="warning">{t('intelligence.guidance.draft')}</Badge>}
        </span>
      </TableCell>
      <TableCell>
        <ScopeCell item={item} />
      </TableCell>
      <TableCell align="right" numeric className={cn('text-xs', never ? 'text-danger' : 'text-muted')}>
        <span data-units={item.units}>
          {t('intelligence.guidance.unitsOf', { units: item.units, budget: budgetUnits })}
        </span>
        {never ? (
          <span role="status" className="block text-[11px] text-danger">
            {t('intelligence.guidance.neverDelivered')}
          </span>
        ) : null}
      </TableCell>
      <TableCell align="right" numeric className="text-xs text-muted">
        {item.servedCount}
      </TableCell>
      <TableCell align="right">
        <Switch
          size="sm"
          label={t('intelligence.guidance.enableAria', { title: item.title })}
          checked={item.enabled}
          pending={busy}
          onCheckedChange={(next) => {
            onToggle(item, next);
          }}
        />
      </TableCell>
    </TableRow>
  );
}

/** The entries of organization guidance; a row opens its drawer from the title. */
export function GuidanceTable(props: GuidanceTableProps): ReactNode {
  const { items, budgetUnits, pending, onOpen, onToggle } = props;
  const { t } = useI18n();
  return (
    <div className="overflow-hidden rounded-lg border border-border">
      <Table minWidth={640} caption={t('intelligence.guidance.caption')}>
        <TableHeader>
          <TableRow>
            <TableHead>{t('intelligence.guidance.colTitle')}</TableHead>
            <TableHead>{t('intelligence.guidance.colScope')}</TableHead>
            <TableHead align="right">{t('intelligence.guidance.colUnits')}</TableHead>
            <TableHead align="right">{t('intelligence.guidance.colServed')}</TableHead>
            <TableHead align="right">{t('intelligence.guidance.colEnabled')}</TableHead>
          </TableRow>
        </TableHeader>
        <TableBody>
          {items.map((item) => (
            <GuidanceRow
              key={item.id}
              item={item}
              budgetUnits={budgetUnits}
              busy={pending.has(item.id)}
              onOpen={onOpen}
              onToggle={onToggle}
            />
          ))}
        </TableBody>
      </Table>
    </div>
  );
}

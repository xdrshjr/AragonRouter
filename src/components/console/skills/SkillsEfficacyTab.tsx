'use client';

import { useMemo, useState, type ReactNode } from 'react';
import { AlertTriangle, Flag } from 'lucide-react';
import { Badge } from '@/components/ui/Badge';
import { Button } from '@/components/ui/Button';
import { Card, CardHeader, CardTitle } from '@/components/ui/Card';
import { EmptyState, ErrorState } from '@/components/ui/EmptyState';
import { LoadingBlock } from '@/components/ui/Spinner';
import { Tabs } from '@/components/ui/Tabs';
import { getSkillStats, type SkillStatsDays, type SkillSignalView } from '@/components/console/api';
import { useSkillQuery } from '@/components/console/skills/use-skill-query';
import { describeSkillFailure, SKILL_STATUS_KEYS } from '@/components/console/skills/skills-copy';
import {
  MIN_SAMPLE,
  emptyStateOf,
  needsAttention,
  nextSort,
  selfSufficiencyOf,
  sortRows,
  summarizeSignals,
  type SignalSort,
  type SignalSortKey,
} from '@/components/console/skills/skills-efficacy';
import type { SkillStatusValue } from '@/components/console/skills/skills-view';
import { useI18n } from '@/i18n/LocaleProvider';

const RANGES: readonly SkillStatsDays[] = [7, 30, 90];

/** One headline number: label, value, and the sentence that says what it counts. */
function Signal({
  label,
  value,
  hint,
}: {
  label: string;
  value: string;
  hint: string;
}): ReactNode {
  return (
    <Card className="space-y-1 p-3">
      <p className="label-caps">{label}</p>
      <p className="mono text-lg leading-6 text-text tabular-nums">{value}</p>
      {/* The sentence is also the tooltip: hovering a number must explain it, not decorate it. */}
      <p className="text-[11px] leading-4 text-muted" title={hint}>
        {hint}
      </p>
    </Card>
  );
}

function skillNameOf(row: SkillSignalView, fallback: string): string {
  if (row.name !== null && row.name.length > 0) return row.name;
  if (row.slug !== null && row.slug.length > 0) return row.slug;
  return fallback;
}

/** A sortable header cell: the label is a button, and the cell carries `aria-sort` (§8.2). */
function SortHeader({
  sortKey,
  label,
  sort,
  title,
  align = 'right',
  onSort,
}: {
  sortKey: SignalSortKey;
  label: string;
  sort: SignalSort;
  title?: string;
  align?: 'left' | 'right';
  onSort: (key: SignalSortKey) => void;
}): ReactNode {
  const active = sort.key === sortKey;
  return (
    <th
      scope="col"
      aria-sort={active ? (sort.direction === 'asc' ? 'ascending' : 'descending') : 'none'}
      className={
        'py-1.5 font-medium ' +
        (align === 'right' ? 'px-2 text-right' : 'pr-2 text-left ')
      }
    >
      <button
        type="button"
        title={title}
        onClick={() => {
          onSort(sortKey);
        }}
        className={
          'inline-flex items-center gap-1 rounded-sm px-0.5 transition-colors duration-150 ' +
          'hover:text-text focus:outline-none focus:ring-2 focus:ring-brand/25 ' +
          (active ? 'text-text' : '')
        }
      >
        {label}
        <span aria-hidden="true" className="text-[9px] leading-none">
          {active ? (sort.direction === 'asc' ? '▲' : '▼') : '·'}
        </span>
      </button>
    </th>
  );
}

/**
 * The administrator's efficacy tab (spec E §8.2).
 *
 * Three questions, in this order: how many cards went out, how many were pulled apart anyway,
 * and how often a card was enough. The last one is labelled an upper bound wherever it appears,
 * because it is one - any successful call of the same key counts, whether or not the card helped.
 *
 * A window with fewer than {@link MIN_SAMPLE} hints prints a dash instead of a percentage: a
 * fabricated `0%` is a verdict the data cannot support (AC-E-21).
 */
export function SkillsEfficacyTab({
  onOpenSkill,
}: {
  /** Opens one skill's drawer on its efficacy tab; absent means the table is read-only. */
  onOpenSkill?: (skillId: string) => void;
} = {}): ReactNode {
  const { t } = useI18n();
  const [days, setDays] = useState<SkillStatsDays>(30);
  const [attentionOnly, setAttentionOnly] = useState(false);
  const [sort, setSort] = useState<SignalSort>({ key: 'hints', direction: 'desc' });
  const stats = useSkillQuery((signal) => getSkillStats(days, signal), [days]);
  const view = stats.data;

  /** One click on a header: sort by it, or flip the direction it already has. */
  const setSortByKey = (key: SignalSortKey): void => {
    setSort((current) => nextSort(current, key));
  };

  const rows = useMemo(() => sortRows(view?.bySkill ?? [], sort), [view, sort]);
  const shown = attentionOnly ? rows.filter(needsAttention) : rows;
  const summary = useMemo(() => summarizeSignals(view?.bySkill ?? []), [view]);

  if (stats.loading) return <LoadingBlock />;
  if (stats.error !== null) {
    return (
      <ErrorState
        message={describeSkillFailure(t, stats.error)}
        action={
          <Button size="sm" variant="secondary" onClick={stats.refresh}>
            {t('skill.page.retry')}
          </Button>
        }
      />
    );
  }
  if (view === null) return null;

  const percent = (value: number | null): string =>
    value === null ? '—' : `${value}%`;
  const small = view.totals.hints < MIN_SAMPLE;
  const empty = emptyStateOf({
    rows: view.bySkill.length,
    hints: view.totals.hints,
    escalated: view.totals.escalated,
    continued: view.totals.continued,
  });

  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <Tabs
          size="sm"
          label={t('skill.efficacy.rangeAria')}
          value={String(days)}
          onChange={(value) => {
            setDays(Number(value) as SkillStatsDays);
          }}
          items={RANGES.map((value) => ({ value: String(value), label: t('skill.stats.days', { count: value }) }))}
        />
        {small ? (
          <Badge tone="warning">{t('skill.stats.sampleTooSmall', { count: MIN_SAMPLE })}</Badge>
        ) : null}
      </div>

      {/* Three different zeroes, said three different ways (§8.5): no delivery at all, no card in
          a request, or deliveries whose 30-minute window has not been rolled up yet. */}
      {empty === 'noDeliveries' ? (
        <EmptyState
          title={t('skill.efficacy.emptyAllZeroTitle')}
          description={t('skill.efficacy.emptyAllZero')}
        />
      ) : empty === 'awaitingOutcomes' ? (
        <EmptyState
          title={t('skill.efficacy.emptyPendingTitle')}
          description={t('skill.efficacy.emptyPending')}
        />
      ) : (
        <>
          <div className="grid gap-2 sm:grid-cols-2 xl:grid-cols-4">
            <Signal
              label={t('skill.efficacy.hints')}
              value={String(summary.hints)}
              hint={t('skill.efficacy.hintsHint')}
            />
            <Signal
              label={t('skill.efficacy.escalated')}
              value={String(summary.escalated)}
              hint={t('skill.efficacy.escalatedHint')}
            />
            <Signal
              label={t('skill.efficacy.continued')}
              value={String(summary.continued)}
              hint={t('skill.efficacy.continuedHint')}
            />
            <Signal
              label={t('skill.efficacy.selfSufficiency')}
              value={percent(summary.selfSufficiency)}
              hint={t('skill.efficacy.selfSufficiencyHint')}
            />
          </div>

          <Card className="space-y-2">
            <CardHeader>
              <CardTitle description={t('skill.efficacy.tableHint')}>
                {t('skill.efficacy.tableTitle')}
              </CardTitle>
              <div className="flex flex-wrap items-center gap-2">
                {view.truncated ? (
                  <span
                    className="text-[11px] leading-4 text-muted"
                    title={t('skill.efficacy.truncatedHint')}
                  >
                    <AlertTriangle size={11} aria-hidden="true" className="mr-1 inline-block" />
                    {t('skill.efficacy.truncated')}
                  </span>
                ) : null}
                <Button
                  size="sm"
                  variant={attentionOnly ? 'primary' : 'secondary'}
                  aria-pressed={attentionOnly}
                  onClick={() => {
                    setAttentionOnly((value) => !value);
                  }}
                >
                  <Flag size={12} aria-hidden="true" />
                  {t('skill.efficacy.attentionOnly', { count: summary.attention })}
                </Button>
              </div>
            </CardHeader>

            {shown.length === 0 ? (
              <p className="text-xs text-muted">{t('skill.efficacy.noneAttention')}</p>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full min-w-[640px] border-collapse text-xs">
                  <thead>
                    <tr className="border-b border-border text-left text-[11px] text-muted">
                      <th scope="col" className="py-1.5 pr-2 font-medium">
                        {t('skill.efficacy.colSkill')}
                      </th>
                      <SortHeader
                        sortKey="hints"
                        label={t('skill.efficacy.colHints')}
                        title={t('skill.efficacy.hintsHint')}
                        sort={sort}
                        onSort={setSortByKey}
                      />
                      <SortHeader
                        sortKey="escalated"
                        label={t('skill.efficacy.colEscalated')}
                        title={t('skill.efficacy.escalatedHint')}
                        sort={sort}
                        onSort={setSortByKey}
                      />
                      <SortHeader
                        sortKey="continued"
                        label={t('skill.efficacy.colContinued')}
                        title={t('skill.efficacy.continuedHint')}
                        sort={sort}
                        onSort={setSortByKey}
                      />
                      <SortHeader
                        sortKey="selfSufficiency"
                        label={t('skill.efficacy.colSelf')}
                        title={t('skill.efficacy.selfSufficiencyHint')}
                        sort={sort}
                        onSort={setSortByKey}
                      />
                      <SortHeader
                        sortKey="helped"
                        label={t('skill.efficacy.colHelped')}
                        sort={sort}
                        onSort={setSortByKey}
                      />
                      <SortHeader
                        sortKey="misleading"
                        label={t('skill.efficacy.colMisleading')}
                        sort={sort}
                        onSort={setSortByKey}
                      />
                      <th scope="col" className="py-1.5 pl-2 font-medium">
                        {t('skill.efficacy.colStatus')}
                      </th>
                    </tr>
                  </thead>
                  <tbody>
                    {shown.map((row) => {
                      const name = skillNameOf(row, t('skill.stats.deleted'));
                      const open = (): void => onOpenSkill?.(row.skillId);
                      return (
                        <tr
                          key={row.skillId}
                          onClick={onOpenSkill === undefined ? undefined : open}
                          className={
                            'border-b border-border/60 last:border-0 ' +
                            (onOpenSkill === undefined ? '' : 'cursor-pointer hover:bg-surface-2')
                          }
                        >
                          <td className="max-w-[16rem] truncate py-1.5 pr-2 text-text">
                            {onOpenSkill === undefined ? (
                              name
                            ) : (
                              // The accessible path: the row is clickable, the name is focusable.
                              <button
                                type="button"
                                aria-label={t('skill.efficacy.openSkill', { name })}
                                onClick={(event) => {
                                  event.stopPropagation();
                                  open();
                                }}
                                className="max-w-full truncate rounded-sm text-left hover:text-brand focus:outline-none focus:ring-2 focus:ring-brand/25"
                              >
                                {name}
                              </button>
                            )}
                          </td>
                          <td className="mono px-2 py-1.5 text-right text-muted tabular-nums">{row.hints}</td>
                          <td className="mono px-2 py-1.5 text-right text-muted tabular-nums">{row.escalated}</td>
                          <td className="mono px-2 py-1.5 text-right text-muted tabular-nums">{row.continued}</td>
                          <td className="mono px-2 py-1.5 text-right text-text tabular-nums">
                            {percent(selfSufficiencyOf(row))}
                          </td>
                          <td className="mono px-2 py-1.5 text-right text-muted tabular-nums">{row.helped}</td>
                          <td className="mono px-2 py-1.5 text-right text-muted tabular-nums">{row.misleading}</td>
                          <td className="py-1.5 pl-2">
                            <div className="flex flex-wrap items-center gap-1">
                              {row.status === null ? null : (
                                <Badge tone={row.status === 'published' ? 'success' : 'neutral'} dot>
                                  {t(SKILL_STATUS_KEYS[row.status as SkillStatusValue])}
                                </Badge>
                              )}
                              {needsAttention(row) ? (
                                <Badge tone="warning">
                                  <Flag size={10} aria-hidden="true" />
                                  {t('skill.efficacy.attentionChip')}
                                </Badge>
                              ) : null}
                            </div>
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            )}
            <p className="text-[11px] leading-4 text-muted">{t('skill.efficacy.windowNote')}</p>
          </Card>
        </>
      )}
    </div>
  );
}

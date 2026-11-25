'use client';

import { useMemo, useState, type ReactNode } from 'react';
import { Badge } from '@/components/ui/Badge';
import { Button } from '@/components/ui/Button';
import { Card, CardHeader, CardTitle } from '@/components/ui/Card';
import { ErrorState } from '@/components/ui/EmptyState';
import { LoadingBlock } from '@/components/ui/Spinner';
import { Tabs } from '@/components/ui/Tabs';
import { getSkillStats, type SkillStatsDays, type SkillStatsView } from '@/components/console/api';
import { useSkillQuery } from '@/components/console/skills/use-skill-query';
import { describeSkillFailure, skipReasonLabel } from '@/components/console/skills/skills-copy';
import { useI18n } from '@/i18n/LocaleProvider';

const RANGES: readonly SkillStatsDays[] = [7, 30, 90];

/** Below this many hints a window is a sample, not a trend; the card says so. */
const MIN_SAMPLE = 30;

const BAR_HEIGHT = 64;

interface DayPoint {
  day: string;
  hints: number;
  fetched: number;
  /** Picked by the selector but dropped by the budget (`unmet` on the wire). */
  dropped: number;
}

/** Sum the per-skill rows into one point per day, oldest first. */
function byDay(view: SkillStatsView): DayPoint[] {
  const days = new Map<string, DayPoint>();
  for (const row of view.days) {
    const entry = days.get(row.day) ?? { day: row.day, hints: 0, fetched: 0, dropped: 0 };
    entry.hints += row.hints;
    entry.fetched += row.fetched;
    entry.dropped += row.dropped;
    days.set(row.day, entry);
  }
  return [...days.values()].sort((a, b) => a.day.localeCompare(b.day));
}

/** Inline SVG bars: one `<rect>` per day, no chart library, no hex colour. */
function Bars({ points }: { points: readonly DayPoint[] }): ReactNode {
  const { t } = useI18n();
  if (points.length === 0) {
    return <p className="text-xs text-muted">{t('skill.stats.empty')}</p>;
  }
  // Two series, one scale: a delivered card and a card the budget dropped are the same kind
  // of event ("the selector wanted this skill"), so they must share the axis.
  const max = Math.max(...points.map((point) => Math.max(point.hints, point.dropped)), 1);
  const width = Math.max(points.length * 10, 120);
  const barWidth = width / points.length;
  return (
    <svg
      role="img"
      aria-label={t('skill.stats.chartAria')}
      viewBox={`0 0 ${width} ${BAR_HEIGHT}`}
      className="h-16 w-full"
      preserveAspectRatio="none"
    >
      {points.map((point, index) => {
        const delivered = Math.max((point.hints / max) * BAR_HEIGHT, point.hints > 0 ? 2 : 0);
        const dropped = Math.max((point.dropped / max) * BAR_HEIGHT, point.dropped > 0 ? 2 : 0);
        return (
          <g key={point.day}>
            <rect
              x={index * barWidth + barWidth * 0.15}
              y={BAR_HEIGHT - delivered}
              width={barWidth * 0.7}
              height={delivered}
              className="fill-brand"
              rx="1"
            >
              <title>{`${point.day}: ${point.hints}`}</title>
            </rect>
            <rect
              x={index * barWidth + barWidth * 0.15}
              y={BAR_HEIGHT - delivered - dropped}
              width={barWidth * 0.7}
              height={dropped}
              className="fill-muted"
              rx="1"
            >
              <title>{`${point.day}: ${point.dropped}`}</title>
            </rect>
          </g>
        );
      })}
    </svg>
  );
}

/**
 * 7 / 30 / 90 days of skill usage: how often a hint rode along, how often a client fetched a
 * card, and how often nothing matched. A window with fewer than {@link MIN_SAMPLE} hints is
 * labelled a sample, because three hits are not a trend.
 */
export function SkillsStatsTab(): ReactNode {
  const { t } = useI18n();
  const [days, setDays] = useState<SkillStatsDays>(7);
  const [nonce, setNonce] = useState(0);
  const stats = useSkillQuery((signal) => getSkillStats(days, signal), [days, nonce]);
  const view = stats.data;
  const points = useMemo(() => (view === null ? [] : byDay(view)), [view]);

  if (stats.loading) return <LoadingBlock />;
  if (stats.error !== null) {
    return (
      <ErrorState
        message={describeSkillFailure(t, stats.error)}
        action={
          <Button
            size="sm"
            variant="secondary"
            onClick={() => {
              setNonce((value) => value + 1);
            }}
          >
            {t('skill.page.retry')}
          </Button>
        }
      />
    );
  }
  if (view === null) return null;

  const small = view.totals.hints < MIN_SAMPLE;

  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <Tabs
          size="sm"
          label={t('skill.stats.rangeAria')}
          value={String(days)}
          onChange={(value) => {
            setDays(Number(value) as SkillStatsDays);
          }}
          items={RANGES.map((value) => ({ value: String(value), label: t('skill.stats.days', { count: value }) }))}
        />
        {small ? <Badge tone="warning">{t('skill.stats.sampleTooSmall', { count: MIN_SAMPLE })}</Badge> : null}
      </div>

      <div className="grid gap-3 lg:grid-cols-2">
        <Card className="space-y-2">
          <CardHeader>
            <CardTitle description={t('skill.stats.hintsHint')}>{t('skill.stats.hints')}</CardTitle>
          </CardHeader>
          <Bars points={points} />
          <div className="flex flex-wrap items-center gap-3 text-[11px] leading-4 text-muted">
            <span>{t('skill.stats.totalHints', { count: view.totals.hints })}</span>
            <span>{t('skill.stats.totalFetched', { count: view.totals.fetched })}</span>
            <span>{t('skill.stats.totalDropped', { count: view.totals.dropped })}</span>
          </div>
          <p className="text-[11px] leading-4 text-muted">{t('skill.stats.droppedSeries')}</p>
        </Card>

        <Card className="space-y-2">
          <CardHeader>
            <CardTitle description={t('skill.stats.topHint')}>{t('skill.stats.top')}</CardTitle>
          </CardHeader>
          {view.top.length === 0 ? (
            <p className="text-xs text-muted">{t('skill.stats.empty')}</p>
          ) : (
            <ul className="divide-y divide-border">
              {view.top.slice(0, 8).map((entry) => (
                <li key={entry.skillId} className="flex items-center justify-between gap-2 py-1.5">
                  <div className="min-w-0">
                    <p className="truncate text-xs text-text">
                      {entry.name !== null && entry.name.length > 0
                        ? entry.name
                        : entry.slug !== null && entry.slug.length > 0
                          ? entry.slug
                          : t('skill.stats.deleted')}
                    </p>
                  </div>
                  <div className="flex shrink-0 items-center gap-1.5">
                    <Badge mono>{t('skill.stats.hintCount', { count: entry.hints })}</Badge>
                    <Badge mono>{t('skill.stats.fetchCount', { count: entry.fetched })}</Badge>
                  </div>
                </li>
              ))}
            </ul>
          )}
        </Card>
      </div>

      {/* "Why did no card ride along at all" has no skill to attribute, so it cannot live in
          the table above; the four skip counters are already recorded per process. */}
      <Card className="space-y-2">
        <CardHeader>
          <CardTitle description={t('skill.stats.bySkipRestart')}>{t('skill.stats.bySkipTitle')}</CardTitle>
        </CardHeader>
        {view.bySkip.length === 0 ? (
          <p className="text-xs text-muted">{t('skill.stats.empty')}</p>
        ) : (
          <ul className="flex flex-wrap gap-1.5">
            {view.bySkip.map((entry) => (
              <li key={entry.reason}>
                <Badge mono>{skipReasonLabel(t, entry.reason, entry.count)}</Badge>
              </li>
            ))}
          </ul>
        )}
      </Card>
    </div>
  );
}

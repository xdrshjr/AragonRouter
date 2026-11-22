'use client';

import type { ReactNode } from 'react';
import { Card } from '@/components/ui/Card';
import type { RevenueDay } from '@/components/console/api';
import { formatCents } from '@/components/console/billing/billing-format';
import {
  CHART_HEIGHT,
  CHART_WIDTH,
  buildTrendGeometry,
  shortDay,
  trendTableRows,
  trendTotals,
} from '@/components/console/subscriptions/trend-chart';
import { useI18n } from '@/i18n/LocaleProvider';

export interface RevenueTrendProps {
  series: readonly RevenueDay[];
}

function Legend({ real, mock }: { real: string; mock: string }): ReactNode {
  const { t } = useI18n();
  return (
    <ul className="flex flex-wrap items-center gap-x-4 gap-y-1 text-[11px] leading-4 text-muted">
      <li className="inline-flex items-center gap-1.5">
        <span aria-hidden="true" className="h-2.5 w-2.5 rounded-sm bg-brand" />
        {t('billing.trend.real')}
        <span className="mono tabular text-text">{real}</span>
      </li>
      <li className="inline-flex items-center gap-1.5">
        <span
          aria-hidden="true"
          className="h-2.5 w-2.5 rounded-sm border border-dashed border-muted"
        />
        {t('billing.trend.mock')}
        <span className="mono tabular text-text">{mock}</span>
      </li>
    </ul>
  );
}

/** The text twin of the chart: only days with orders, so it stays short. */
function DataTable({ series }: RevenueTrendProps): ReactNode {
  const { t } = useI18n();
  return (
    <div className="sr-only">
      <table>
        <caption>{t('billing.trend.tableCaption')}</caption>
        <thead>
          <tr>
            <th scope="col">{t('billing.trend.colDay')}</th>
            <th scope="col">{t('billing.trend.colReal')}</th>
            <th scope="col">{t('billing.trend.colMock')}</th>
            <th scope="col">{t('billing.trend.colOrders')}</th>
          </tr>
        </thead>
        <tbody>
          {trendTableRows(series).map((row) => (
            <tr key={row.day}>
              <th scope="row">{row.day}</th>
              <td>{formatCents(row.realCents)}</td>
              <td>{formatCents(row.mockCents)}</td>
              <td>{row.orders}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

/**
 * Daily paid revenue of the last 30 UTC days. Real money is a solid bar, simulated money an
 * outlined hollow one, so the two never depend on colour alone and are never added up.
 */
export function RevenueTrend({ series }: RevenueTrendProps): ReactNode {
  const { t } = useI18n();
  const totals = trendTotals(series);
  const geometry = buildTrendGeometry(series);
  const real = formatCents(totals.realCents);
  const mock = formatCents(totals.mockCents);
  return (
    <Card className="min-w-0 space-y-2 p-3 sm:col-span-2" data-testid="revenue-trend">
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <p className="label-caps">{t('billing.trend.title')}</p>
        <Legend real={real} mock={mock} />
      </div>
      {series.length === 0 ? (
        <p className="py-6 text-center text-xs text-muted">{t('billing.trend.empty')}</p>
      ) : (
        <>
          <svg
            role="img"
            aria-label={t('billing.trend.aria', {
              real,
              mock,
              orders: totals.orders,
              days: totals.activeDays,
            })}
            viewBox={`0 0 ${CHART_WIDTH} ${CHART_HEIGHT}`}
            preserveAspectRatio="none"
            className="block h-28 w-full"
          >
            <line
              x1={0}
              x2={CHART_WIDTH}
              y1={CHART_HEIGHT - 18}
              y2={CHART_HEIGHT - 18}
              stroke="var(--border-strong)"
              strokeWidth={1}
              vectorEffect="non-scaling-stroke"
            />
            {geometry.bars.map((bar) =>
              bar.kind === 'real' ? (
                <rect
                  key={`${bar.day}-real`}
                  x={bar.x}
                  y={bar.y}
                  width={bar.width}
                  height={bar.height}
                  className="fill-brand"
                />
              ) : (
                <rect
                  key={`${bar.day}-mock`}
                  x={bar.x}
                  y={bar.y}
                  width={bar.width}
                  height={bar.height}
                  fill="none"
                  strokeWidth={1.5}
                  strokeDasharray="3 2"
                  vectorEffect="non-scaling-stroke"
                  className="stroke-muted"
                />
              ),
            )}
          </svg>
          <div aria-hidden="true" className="mono flex justify-between text-[10px] text-muted">
            {geometry.tickIndexes.map((index) => (
              <span key={index}>{shortDay(series[index]?.day ?? '')}</span>
            ))}
          </div>
          <DataTable series={series} />
        </>
      )}
    </Card>
  );
}

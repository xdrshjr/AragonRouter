import Link from 'next/link';
import type { ReactNode } from 'react';
import { BENCHMARK_INPUT } from '@/components/landing/landing-benchmarks';
import {
  buildBenchmarkSection,
  type BenchmarkTableView,
} from '@/components/landing/landing-benchmark-view';
import {
  CTA_SECONDARY,
  PATHS,
  SECTION_LEAD,
  SECTION_TITLE,
} from '@/components/landing/landing-content';
import { LandingBenchmarkChart } from '@/components/landing/LandingBenchmarkChart';
import { LandingReveal } from '@/components/landing/LandingReveal';
import { cn } from '@/components/ui/cn';
import type { Translate } from '@/i18n/types';

/**
 * `#benchmarks`: the evidence, and the one section whose sentences are chosen by data.
 *
 * `buildBenchmarkSection` decides which headline the scores support, what the axis's provenance
 * label says ("reference values" or "measured"), and which method note goes under the chart.
 * This component renders `section.sourceKey`, `section.methodKey` and `section.titleKey` and
 * names none of them itself, so there is no `if` in here that could hide the provenance -
 * `tests/unit/landing/benchmarks.test.ts` fails if one appears.
 *
 * The label is a statement of where the numbers come from, not a warning about them: it sits
 * under the axis as four characters, unconditional, and the long "these numbers only show the
 * layout" sentence is gone. What it replaced was an apology; what stayed is the fact that these
 * are not this product's own measurements, and it is still decided by the data.
 *
 * The chart above is a drawing of the table below. The table is the accessible copy: real
 * cells, one per score, with the signed distance to the reference under the evolved column.
 */

function ScoreTable({ table }: { table: BenchmarkTableView }): ReactNode {
  return (
    <div className="mt-6 overflow-x-auto border-t border-border">
      <table className="w-full min-w-[40rem] border-collapse text-sm">
        <caption className="sr-only">{table.caption}</caption>
        <thead>
          <tr>
            <th scope="col" className="py-3 pr-4 text-left text-xs font-medium text-muted">
              {table.suite}
            </th>
            {table.columns.map((column) => (
              <th
                key={column.id}
                scope="col"
                className={cn(
                  'px-4 py-3 text-left align-bottom',
                  column.role === 'ours' && 'bg-surface-2',
                )}
              >
                <span className="mono block text-xs text-text">{column.name}</span>
                <span className="text-2xs text-muted">{table.roles[column.role]}</span>
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {table.rows.map((row) => (
            <tr key={row.id} className="border-t border-border">
              <th scope="row" className="py-3 pr-4 text-left align-top font-normal">
                <span className="block text-text">{row.name}</span>
                <span className="mono block text-2xs text-muted">{row.metric}</span>
              </th>
              {row.cells.map((cell, index) => {
                const role = table.columns[index]?.role;
                return (
                  <td
                    key={table.columns[index]?.id ?? index}
                    className={cn('px-4 py-3 align-middle', role === 'ours' && 'bg-surface-2')}
                  >
                    <span className="mono tabular text-text">{cell.text}</span>
                    {cell.deltaText ? (
                      <span className="mono block text-2xs text-muted">
                        {table.delta} {cell.deltaText}
                      </span>
                    ) : null}
                  </td>
                );
              })}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

export function LandingBenchmarks({ t }: { t: Translate }): ReactNode {
  const section = buildBenchmarkSection(BENCHMARK_INPUT, t);
  return (
    <section
      id="benchmarks"
      aria-labelledby="benchmarks-title"
      className="scroll-mt-28 border-t border-border xl:scroll-mt-24"
    >
      <div className="mx-auto w-full max-w-console px-6 py-24 lg:px-8 lg:py-32">
        <LandingReveal>
          <h2 id="benchmarks-title" className={SECTION_TITLE}>
            {t(section.titleKey, section.titleParams)}
          </h2>
          <p className={SECTION_LEAD}>{t('landing.benchmarks.lead')}</p>
        </LandingReveal>

        <LandingReveal delay={90}>
          <div className="mt-10 rounded-card border border-border bg-surface p-4 sm:p-6">
            <LandingBenchmarkChart view={section.chart} />
            {/* The provenance label sits under the drawing: four characters saying where the
                numbers come from, always rendered, decided by the view model. */}
            <p className="mt-1 text-2xs text-muted">{t(section.sourceKey)}</p>
            <ScoreTable table={section.table} />
          </div>
        </LandingReveal>

        <div className="mt-6 flex flex-col gap-4 sm:flex-row sm:items-start sm:justify-between">
          <div className="max-w-[72ch] text-xs leading-[18px] text-muted">
            <p className="font-medium text-text">{t('landing.benchmarks.method.title')}</p>
            {/* Only a measured round has a measured note; an unmeasured one says just where the
                numbers came from, above. */}
            {section.methodKey !== null ? (
              <p className="mt-1">{t(section.methodKey, section.methodParams ?? {})}</p>
            ) : null}
            <p className="mt-2">{t('landing.benchmarks.trademark')}</p>
          </div>
          <Link href={PATHS.console} className={CTA_SECONDARY}>
            {t('landing.benchmarks.cta')}
          </Link>
        </div>
      </div>
    </section>
  );
}

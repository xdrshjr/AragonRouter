'use client';

import { useState, type ReactNode } from 'react';
import { useI18n } from '@/i18n/LocaleProvider';
import { Badge } from '@/components/ui/Badge';
import { cn } from '@/components/ui/cn';
import { TraceBodyViewer } from '@/components/console/trace/TraceBodyViewer';
import { TraceEmptyState } from '@/components/console/trace/TraceEmptyState';
import type { TraceBodyText, TraceRsi, TraceRsiItem } from '@/components/console/api';

/**
 * C-TRACE: the RSI tab (spec §8.2 RSI injection tab, AC-5).
 *
 * This is the answer to "how did the RSI layer intervene in the user's task", so it shows the
 * two halves side by side: the **exact injected text** (byte-identical to what the model
 * received, because it comes from `renderEnvelopeLines()`) and the **itemised list** of what
 * went in - gene, memory, skill card, guidance, capability, workflow node - each with its
 * score, its budget units and the character range it occupies.
 *
 * Selecting a row highlights its range; the reverse also works, because the range is the only
 * source of truth for the highlight. Orange is used here and nowhere else in the drawer: this
 * is the one line the design gives the brand colour to.
 */

export interface TraceRsiPanelProps {
  rsi: TraceRsi;
  /** The stored `injection` body, or `null` when the trace was not captured / had none. */
  injection: TraceBodyText | null;
  loading: boolean;
  captureMode: 'meta' | 'full';
}

/** Kind -> catalogue key for the chip on each row. */
const KIND_KEYS = {
  gene: 'trace.rsi.kind.gene',
  memory: 'trace.rsi.kind.memory',
  skill: 'trace.rsi.kind.skill',
  guidance: 'trace.rsi.kind.guidance',
  capability: 'trace.rsi.kind.capability',
  graph: 'trace.rsi.kind.graph',
} as const;

function kindKey(kind: string): (typeof KIND_KEYS)[keyof typeof KIND_KEYS] | null {
  return kind in KIND_KEYS ? KIND_KEYS[kind as keyof typeof KIND_KEYS] : null;
}

/**
 * Why the budget dropped an entry, in words.
 *
 * A lookup table rather than a template key: an unknown reason from a newer server still has to
 * render as something an administrator can read, and the copy guard can only see literals.
 */
const DEGRADED_REASON_KEYS = {
  budget: 'trace.rsi.degradedReason.budget',
  form: 'trace.rsi.degradedReason.form',
  skill_error: 'trace.rsi.degradedReason.skillError',
  inject_error: 'trace.rsi.degradedReason.injectError',
} as const;

function degradedReasonLabel(
  t: (key: (typeof DEGRADED_REASON_KEYS)[keyof typeof DEGRADED_REASON_KEYS]) => string,
  reason: string,
): string {
  const key = DEGRADED_REASON_KEYS[reason as keyof typeof DEGRADED_REASON_KEYS];
  return key ? t(key) : reason;
}

/** Units of one budget line, so the header can show the split instead of only the total. */
function unitRows(rsi: TraceRsi): { key: string; label: string; value: number }[] {
  return [
    { key: 'review', label: 'trace.rsi.unitsReview', value: rsi.units.review },
    { key: 'gene', label: 'trace.rsi.kind.gene', value: rsi.units.gene },
    { key: 'memory', label: 'trace.rsi.kind.memory', value: rsi.units.memory },
    { key: 'skill', label: 'trace.rsi.kind.skill', value: rsi.units.skill },
    { key: 'guidance', label: 'trace.rsi.kind.guidance', value: rsi.units.guidance },
    { key: 'capability', label: 'trace.rsi.kind.capability', value: rsi.units.capability },
    { key: 'graph', label: 'trace.rsi.kind.graph', value: rsi.units.graph },
  ].filter((row) => row.value > 0);
}

export function TraceRsiPanel({ rsi, injection, loading, captureMode }: TraceRsiPanelProps): ReactNode {
  const { t } = useI18n();
  const [selected, setSelected] = useState<TraceRsiItem | null>(null);

  const text = injection?.text ?? null;
  const hasItems = rsi.items.length > 0;

  return (
    <div className="flex flex-col gap-4">
      <header className="flex flex-wrap items-center gap-2">
        <Badge tone="brand">{t('trace.rsi.unitsUsed', { used: rsi.units.used, budget: rsi.units.budget })}</Badge>
        {rsi.placement ? (
          <Badge tone="neutral" title={t('trace.rsi.placement')}>
            {rsi.placement === 'tail'
              ? t('trace.rsi.placement.tail')
              : t('trace.rsi.placement.system')}
          </Badge>
        ) : null}
        {unitRows(rsi).map((row) => (
          <span key={row.key} className="tabular text-[11px] leading-4 text-muted">
            {t(row.label as never)} {row.value}
          </span>
        ))}
      </header>

      {captureMode === 'meta' ? <TraceEmptyState reason="meta_mode" /> : null}

      <div className="grid min-w-0 gap-4 lg:grid-cols-2">
        <section className="flex min-w-0 flex-col gap-2">
          <h4 className="text-xs font-medium leading-5 text-text">{t('trace.rsi.full')}</h4>
          {text === null ? (
            loading ? (
              <p className="text-xs text-muted">{t('trace.loading')}</p>
            ) : (
              <TraceEmptyState
                reason={rsi.items.length === 0 ? 'not_injected' : 'no_bodies'}
                hint={rsi.items.length === 0 ? undefined : t('trace.rsi.notCaptured')}
              />
            )
          ) : (
            <TraceBodyViewer
              text={text}
              mime="text/plain"
              downloadName="injection.txt"
              actions={false}
              highlight={selected?.range ?? null}
              banner={
                selected?.range ? (
                  <p className="rounded-md border border-brand/40 bg-[color:var(--brand-soft)] px-3 py-2 text-[11px] leading-4 text-brand">
                    {t('trace.rsi.selectHint')} [{selected.range.start}, {selected.range.end})
                  </p>
                ) : null
              }
            />
          )}
        </section>

        <section className="flex min-w-0 flex-col gap-2">
          <h4 className="text-xs font-medium leading-5 text-text">{t('trace.rsi.items')}</h4>
          {hasItems ? (
            <ul className="flex min-w-0 flex-col gap-1">
              {rsi.items.map((item) => {
                const key = kindKey(item.kind);
                const active = selected?.id === item.id && selected.kind === item.kind;
                return (
                  <li key={`${item.kind}:${item.id}`}>
                    <button
                      type="button"
                      onClick={() => {
                        setSelected(active ? null : item);
                      }}
                      aria-pressed={active}
                      className={cn(
                        'flex w-full min-w-0 items-center gap-2 rounded-md border px-2 py-1.5 text-left transition-colors duration-150 ease-console',
                        'focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand',
                        active
                          ? 'border-brand/50 bg-[color:var(--brand-soft)]'
                          : 'border-border bg-surface-2 hover:border-border-strong',
                      )}
                    >
                      <Badge tone={active ? 'brand' : 'neutral'}>
                        {key ? t(key) : item.kind}
                      </Badge>
                      <span className="min-w-0 flex-1 truncate text-xs leading-5 text-text">
                        {item.name ?? item.id}
                      </span>
                      {item.score !== null ? (
                        <span className="tabular shrink-0 text-[11px] text-muted">
                          {t('trace.rsi.score', { score: item.score })}
                        </span>
                      ) : null}
                      {item.form ? (
                        <span className="shrink-0 text-[11px] text-muted">
                          {item.form === 'full'
                            ? t('trace.rsi.form.full')
                            : item.form === 'compact'
                              ? t('trace.rsi.form.compact')
                              : item.form === 'pinned'
                                ? t('trace.rsi.form.pinned')
                                : item.form}
                        </span>
                      ) : null}
                      <span className="tabular shrink-0 text-[11px] text-muted">{item.units}u</span>
                    </button>
                  </li>
                );
              })}
            </ul>
          ) : (
            <TraceEmptyState reason="not_injected" />
          )}

          {rsi.degraded.length > 0 ? (
            <div className="flex flex-col gap-1 rounded-md border border-warning/40 bg-[color:var(--warning-soft)] px-3 py-2">
              <p className="text-[11px] font-medium leading-4 text-text">{t('trace.rsi.degraded')}</p>
              <ul className="flex flex-col gap-0.5">
                {rsi.degraded.map((entry) => (
                  <li key={`${entry.kind}:${entry.id}`} className="text-[11px] leading-4 text-muted">
                    <span className="mono">{entry.id}</span> ·{' '}
                    {degradedReasonLabel(t, entry.reason)}
                  </li>
                ))}
              </ul>
            </div>
          ) : null}
        </section>
      </div>
    </div>
  );
}

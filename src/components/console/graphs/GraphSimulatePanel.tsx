'use client';

import { useState, type ReactNode } from 'react';
import { Play } from 'lucide-react';
import { Badge } from '@/components/ui/Badge';
import { Button } from '@/components/ui/Button';
import { Field, Input } from '@/components/ui/Input';
import { describeApiFailure, simulateMyGraph, type GraphSimulateView } from '@/components/console/api';
import { useI18n } from '@/i18n/LocaleProvider';

export interface GraphSimulatePanelProps {
  graphId: string;
}

/**
 * The preview panel (spec GW item 71, §7.2-6).
 *
 * What it shows is the *real* envelope text, produced by the same compile + render path the live
 * pipeline uses - not a sketch of one. It also reports the unit count and whether the budget threw
 * the segment away, because "the graph triggers but never reaches the model" is the failure a
 * member cannot otherwise see.
 */
export function GraphSimulatePanel({ graphId }: GraphSimulatePanelProps): ReactNode {
  const { t } = useI18n();
  const [message, setMessage] = useState('');
  const [result, setResult] = useState<GraphSimulateView | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function run(): Promise<void> {
    if (message.trim().length === 0) return;
    setBusy(true);
    setError(null);
    try {
      setResult(await simulateMyGraph(graphId, message));
    } catch (failure) {
      setError(describeApiFailure(failure));
    } finally {
      setBusy(false);
    }
  }

  return (
    <section className="flex flex-col gap-3 rounded-md border border-border-strong bg-surface p-3">
      <header className="flex flex-col gap-0.5">
        <h3 className="text-sm font-medium text-text">{t('graph.simulate.title')}</h3>
        <p className="text-xs text-muted">{t('graph.simulate.body')}</p>
      </header>
      <Field label={t('graph.simulate.placeholder')} error={error}>
        {(ids) => (
          <div className="flex gap-2">
            <Input
              {...ids}
              value={message}
              onChange={(event) => setMessage(event.target.value)}
              onKeyDown={(event) => {
                if (event.key === 'Enter') void run();
              }}
            />
            <Button variant="secondary" size="sm" loading={busy} onClick={() => void run()}>
              <Play className="size-4" aria-hidden />
              {t('graph.simulate.run')}
            </Button>
          </div>
        )}
      </Field>
      {result === null ? null : (
        <div className="flex flex-col gap-2">
          <div className="flex flex-wrap items-center gap-1.5">
            <Badge tone={result.wouldTrigger ? 'success' : 'neutral'} dot>
              {result.wouldTrigger ? t('graph.simulate.wouldTrigger') : t('graph.simulate.wouldNotTrigger')}
            </Badge>
            <Badge tone="neutral" mono>
              {t('graph.simulate.units', { units: result.units, budget: result.budgetUnits })}
            </Badge>
            {result.form ? (
              <Badge tone="info" mono>
                {result.form}
              </Badge>
            ) : null}
            {result.degraded.map((entry, position) => (
              <Badge key={`${entry.kind}-${position}`} tone="warning">
                {t('graph.simulate.dropped', { reason: entry.reason })}
              </Badge>
            ))}
          </div>
          {result.envelopeText === null ? (
            <p className="text-xs text-muted">{t('graph.simulate.empty')}</p>
          ) : (
            <pre className="max-h-64 overflow-auto whitespace-pre-wrap rounded border border-border bg-surface-2 p-2 font-mono text-[11px] leading-relaxed text-text">
              {result.envelopeText}
            </pre>
          )}
        </div>
      )}
    </section>
  );
}

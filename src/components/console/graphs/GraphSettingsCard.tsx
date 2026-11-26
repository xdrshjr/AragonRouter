'use client';

import { useEffect, useState, type ReactNode } from 'react';
import { Badge } from '@/components/ui/Badge';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/Card';
import { Field, Input } from '@/components/ui/Input';
import { Switch } from '@/components/ui/Switch';
import {
  describeApiFailure,
  getGraphSettings,
  getGraphStats,
  saveGraphSettings,
} from '@/components/console/api';
import type { GraphSettingsView, GraphStatsView } from '@/components/console/graphs/graph-types';
import { useI18n } from '@/i18n/LocaleProvider';
import type { MessageKey } from '@/i18n/types';

const COUNTERS: readonly { key: keyof GraphStatsView['totals']; label: MessageKey }[] = [
  { key: 'nominated', label: 'graph.stats.nominated' },
  { key: 'triggered', label: 'graph.stats.triggered' },
  { key: 'injected', label: 'graph.stats.injected' },
  { key: 'advanced', label: 'graph.stats.advanced' },
  { key: 'completed', label: 'graph.stats.completed' },
  { key: 'abandoned', label: 'graph.stats.abandoned' },
  { key: 'unmet', label: 'graph.stats.unmet' },
];

const RATES: readonly { key: keyof GraphStatsView['rates']; label: MessageKey }[] = [
  { key: 'trigger', label: 'graph.stats.triggerRate' },
  { key: 'complete', label: 'graph.stats.completeRate' },
  { key: 'abandon', label: 'graph.stats.abandonRate' },
  { key: 'budgetDropped', label: 'graph.stats.budgetDropRate' },
];

export interface GraphSettingsCardProps {
  /** The member's own switch rides along: the two are ANDed, so they belong on one card. */
  graphUse: boolean;
  onGraphUse: (value: boolean) => void;
  isAdmin: boolean;
}

/**
 * The switches and the numbers (spec GW §6.3, §7).
 *
 * The member switch and the gateway switch are on one card on purpose: "the feature is on" and
 * "I have not refused it" are two different things, and a member who turns their own switch off
 * should see *why* nothing happens even though the gateway is on.
 */
export function GraphSettingsCard({ graphUse, onGraphUse, isAdmin }: GraphSettingsCardProps): ReactNode {
  const { t } = useI18n();
  const [settings, setSettings] = useState<GraphSettingsView | null>(null);
  const [stats, setStats] = useState<GraphStatsView | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (!isAdmin) return;
    void Promise.all([getGraphSettings(), getGraphStats(7)])
      .then(([next, numbers]) => {
        setSettings(next);
        setStats(numbers);
      })
      .catch((failure: unknown) => setError(describeApiFailure(failure)));
  }, [isAdmin]);

  async function patch(next: Partial<GraphSettingsView['graph']>): Promise<void> {
    setBusy(true);
    setError(null);
    try {
      const saved = await saveGraphSettings(next);
      setSettings((current) => (current ? { ...current, graph: saved } : current));
    } catch (failure) {
      setError(describeApiFailure(failure));
    } finally {
      setBusy(false);
    }
  }

  return (
    <Card>
      <CardHeader>
        <CardTitle>{t('graph.settings.title')}</CardTitle>
      </CardHeader>
      <CardContent>
        <div className="flex flex-col gap-3">
          <div className="flex items-start gap-2">
            <Switch checked={graphUse} onCheckedChange={onGraphUse} label={t('graph.settings.mine')} />
            <div className="flex flex-col">
              <span className="text-sm text-text">{t('graph.settings.mine')}</span>
              <span className="text-xs text-muted">{t('graph.settings.mineHint')}</span>
            </div>
          </div>

          {isAdmin ? (
            <>
              <div className="flex items-start gap-2">
                <Switch
                  checked={settings?.graph.enabled ?? false}
                  onCheckedChange={(value) => void patch({ enabled: value })}
                  label={t('graph.settings.enabled')}
                  disabled={busy || settings === null}
                />
                <div className="flex flex-col">
                  <span className="text-sm text-text">{t('graph.settings.enabled')}</span>
                  <span className="text-xs text-muted">{t('graph.settings.enabledHint')}</span>
                </div>
              </div>

              <div className="grid gap-2 sm:grid-cols-2">
                <Field label={t('graph.settings.budget')} hint={t('graph.settings.budgetHint')}>
                  {(ids) => (
                    <Input
                      {...ids}
                      mono
                      type="number"
                      min={0}
                      max={2400}
                      value={settings?.graph.budgetUnits ?? 0}
                      onChange={(event) => void patch({ budgetUnits: Number(event.target.value) || 0 })}
                    />
                  )}
                </Field>
                <Field label={t('graph.settings.topK')}>
                  {(ids) => (
                    <Input
                      {...ids}
                      mono
                      type="number"
                      min={0}
                      max={5}
                      value={settings?.graph.triggerTopK ?? 0}
                      onChange={(event) => void patch({ triggerTopK: Number(event.target.value) || 0 })}
                    />
                  )}
                </Field>
                <Field label={t('graph.settings.threshold')} hint={t('graph.settings.thresholdHint')}>
                  {(ids) => (
                    <Input
                      {...ids}
                      mono
                      type="number"
                      min={0}
                      max={101}
                      value={settings?.graph.triggerImmediateScore ?? 0}
                      onChange={(event) => void patch({ triggerImmediateScore: Number(event.target.value) || 0 })}
                    />
                  )}
                </Field>
                <Field label={t('graph.settings.maxTurns')}>
                  {(ids) => (
                    <Input
                      {...ids}
                      mono
                      type="number"
                      min={3}
                      max={100}
                      value={settings?.graph.maxTurnsPerRun ?? 0}
                      onChange={(event) => void patch({ maxTurnsPerRun: Number(event.target.value) || 3 })}
                    />
                  )}
                </Field>
                <Field label={t('graph.settings.revisionKeep')}>
                  {(ids) => (
                    <Input
                      {...ids}
                      mono
                      type="number"
                      min={5}
                      max={50}
                      value={settings?.graph.revisionKeep ?? 0}
                      onChange={(event) => void patch({ revisionKeep: Number(event.target.value) || 5 })}
                    />
                  )}
                </Field>
              </div>

              {settings === null ? null : (
                <div className="flex flex-wrap gap-1.5">
                  <Badge tone="neutral" mono>
                    {settings.capacity.mine}/{settings.capacity.perUserCap}
                  </Badge>
                  <Badge tone="neutral" mono>
                    {settings.capacity.platform}/{settings.capacity.platformCap}
                  </Badge>
                </div>
              )}

              {stats === null ? null : (
                <div className="flex flex-col gap-1.5">
                  <span className="text-xs font-medium uppercase tracking-wide text-muted">
                    {t('graph.stats.title')}
                  </span>
                  <div className="flex flex-wrap gap-1.5">
                    {COUNTERS.map((counter) => (
                      <Badge key={counter.key} tone="neutral" mono>
                        {t(counter.label)} {stats.totals[counter.key]}
                      </Badge>
                    ))}
                  </div>
                  <div className="flex flex-wrap gap-1.5">
                    {RATES.map((rate) => (
                      <Badge key={rate.key} tone="info" mono>
                        {t(rate.label)} {stats.rates[rate.key]}%
                      </Badge>
                    ))}
                  </div>
                </div>
              )}
            </>
          ) : null}

          {error === null ? null : <span className="text-xs text-[color:var(--danger-text)]">{error}</span>}
        </div>
      </CardContent>
    </Card>
  );
}

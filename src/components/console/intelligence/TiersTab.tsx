'use client';

import { useEffect, useState, type ReactNode } from 'react';
import { getAgentTiers, putAgentTier } from '@/components/console/api';
import { FEATURE_KEYS, TIER_KEYS } from '@/components/console/intelligence/intelligence-copy';
import {
  AGENT_FEATURES,
  AGENT_TIERS,
  type AgentConfigView,
  type AgentFeature,
  type AgentTier,
  type SaveConfig,
  type TierMatrix,
} from '@/components/console/intelligence/intelligence-types';
import { CONFIG_BOUNDS, pendingKey } from '@/components/console/intelligence/intelligence-view';
import { NumberField } from '@/components/console/intelligence/NumberField';
import { useIntelligenceToasts } from '@/components/console/intelligence/use-intelligence-toast';
import { useAdminQuery } from '@/components/console/use-admin-query';
import { Button } from '@/components/ui/Button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/Card';
import { ErrorState } from '@/components/ui/EmptyState';
import { LoadingBlock } from '@/components/ui/Spinner';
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

export interface TiersTabProps {
  config: AgentConfigView;
  onSave: SaveConfig;
}

/** The feature x tier matrix and the two daily quotas. */
export function TiersTab({ config, onSave }: TiersTabProps): ReactNode {
  return (
    <div className="space-y-4">
      <MatrixCard />
      <QuotaCard config={config} onSave={onSave} />
    </div>
  );
}

function MatrixCard(): ReactNode {
  const { t } = useI18n();
  const toasts = useIntelligenceToasts();
  const query = useAdminQuery(getAgentTiers, []);
  const [matrix, setMatrix] = useState<TierMatrix | null>(null);
  const [pending, setPending] = useState<ReadonlySet<string>>(new Set());
  useEffect(() => {
    if (query.data) setMatrix(query.data);
  }, [query.data]);

  async function toggle(feature: AgentFeature, tier: AgentTier, allowed: boolean): Promise<void> {
    if (!matrix) return;
    const key = pendingKey(feature, tier);
    const before = matrix;
    setMatrix({ ...matrix, [feature]: { ...matrix[feature], [tier]: allowed } });
    setPending((current) => new Set(current).add(key));
    try {
      setMatrix(await putAgentTier(feature, tier, allowed));
    } catch (cause) {
      setMatrix(before);
      toasts.failure(cause, 'intelligence.tiers.saveFailed');
    } finally {
      setPending((current) => {
        const next = new Set(current);
        next.delete(key);
        return next;
      });
    }
  }

  if (query.loading) return <LoadingBlock label={t('common.state.loading')} />;
  if (!matrix) {
    return (
      <ErrorState
        title={t('intelligence.tiers.loadFailed')}
        message={query.error?.message ?? ''}
        action={
          <Button size="sm" variant="secondary" onClick={query.refresh}>
            {t('intelligence.page.retry')}
          </Button>
        }
      />
    );
  }
  return (
    <Card>
      <CardHeader divided>
        <CardTitle description={t('intelligence.tiers.description')}>
          {t('intelligence.tiers.title')}
        </CardTitle>
      </CardHeader>
      <CardContent className="space-y-3">
        <Table minWidth={420} caption={t('intelligence.tiers.title')}>
          <TableHeader>
            <TableRow>
              <TableHead>{t('intelligence.tiers.colFeature')}</TableHead>
              {AGENT_TIERS.map((tier) => (
                <TableHead key={tier}>{t(TIER_KEYS[tier])}</TableHead>
              ))}
            </TableRow>
          </TableHeader>
          <TableBody>
            {AGENT_FEATURES.map((feature) => (
              <TableRow key={feature}>
                <TableCell>{t(FEATURE_KEYS[feature])}</TableCell>
                {AGENT_TIERS.map((tier) => (
                  <TableCell key={tier}>
                    <Switch
                      size="sm"
                      label={t('intelligence.tiers.switchAria', {
                        feature: t(FEATURE_KEYS[feature]),
                        tier: t(TIER_KEYS[tier]),
                      })}
                      checked={matrix[feature][tier]}
                      pending={pending.has(pendingKey(feature, tier))}
                      onCheckedChange={(value) => {
                        void toggle(feature, tier, value);
                      }}
                    />
                  </TableCell>
                ))}
              </TableRow>
            ))}
          </TableBody>
        </Table>
        <p className="text-xs text-muted">{t('intelligence.tiers.adminNote')}</p>
      </CardContent>
    </Card>
  );
}

function QuotaCard({ config, onSave }: TiersTabProps): ReactNode {
  const { t } = useI18n();
  const toasts = useIntelligenceToasts();
  const [fast, setFast] = useState(config.quotas.fastCallsPerUserPerDay);
  const [learn, setLearn] = useState(config.quotas.learnPerUserPerDay);
  const [isSaving, setIsSaving] = useState(false);
  const dirty =
    fast !== config.quotas.fastCallsPerUserPerDay || learn !== config.quotas.learnPerUserPerDay;

  async function save(): Promise<void> {
    setIsSaving(true);
    const next = await onSave(
      { quotas: { fastCallsPerUserPerDay: fast, learnPerUserPerDay: learn } },
      'intelligence.quotas.saveFailed',
    );
    setIsSaving(false);
    if (next) toasts.success('intelligence.quotas.saved');
  }

  return (
    <Card>
      <CardHeader divided>
        <CardTitle description={t('intelligence.quotas.description')}>
          {t('intelligence.quotas.title')}
        </CardTitle>
      </CardHeader>
      <CardContent className="space-y-4">
        <div className="grid gap-3 sm:grid-cols-2">
          <NumberField
            label={t('intelligence.quotas.fast')}
            value={fast}
            bounds={CONFIG_BOUNDS.fastCallsPerDay}
            hint={t('intelligence.quotas.fastHint')}
            onChange={setFast}
          />
          <NumberField
            label={t('intelligence.quotas.learn')}
            value={learn}
            bounds={CONFIG_BOUNDS.learnPerDay}
            hint={t('intelligence.quotas.learnHint')}
            onChange={setLearn}
          />
        </div>
        <Button
          size="sm"
          disabled={!dirty}
          loading={isSaving}
          loadingLabel={t('common.state.working')}
          onClick={() => {
            void save();
          }}
        >
          {t('intelligence.quotas.save')}
        </Button>
      </CardContent>
    </Card>
  );
}

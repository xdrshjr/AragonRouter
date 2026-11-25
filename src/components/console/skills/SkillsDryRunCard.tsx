'use client';

import { useState, type ReactNode } from 'react';
import { Play } from 'lucide-react';
import { Badge } from '@/components/ui/Badge';
import { Button } from '@/components/ui/Button';
import { Card, CardHeader, CardTitle } from '@/components/ui/Card';
import { Field, Input, Textarea } from '@/components/ui/Input';
import { Select } from '@/components/ui/Select';
import {
  dryRunSkillSelection,
  isAbortError,
  type SkillDryRunView,
} from '@/components/console/api';
import { describeSkillFailure, reasonLabel } from '@/components/console/skills/skills-copy';
import { formatUnits } from '@/components/console/skills/skills-view';
import { useI18n } from '@/i18n/LocaleProvider';
import type { MessageKey } from '@/i18n/types';

const TIERS = ['basic', 'standard', 'premium'] as const;

const TIER_KEYS: Readonly<Record<(typeof TIERS)[number], MessageKey>> = {
  basic: 'skill.tier.basic',
  standard: 'skill.tier.standard',
  premium: 'skill.tier.premium',
};

/** The same function the live request path runs, so the answer cannot drift from reality. */
export function SkillsDryRunCard(): ReactNode {
  const { t } = useI18n();
  const [modelKey, setModelKey] = useState('');
  const [tier, setTier] = useState<(typeof TIERS)[number]>('standard');
  const [sentence, setSentence] = useState('');
  const [result, setResult] = useState<SkillDryRunView | null>(null);
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);

  async function run(): Promise<void> {
    setBusy(true);
    setProblem(null);
    try {
      setResult(await dryRunSkillSelection({ modelKey: modelKey.trim(), tier, sentence: sentence.trim() }));
    } catch (error) {
      if (!isAbortError(error)) setProblem(describeSkillFailure(t, error));
    } finally {
      setBusy(false);
    }
  }

  return (
    <Card className="space-y-3">
      <CardHeader>
        <CardTitle description={t('skill.dryRun.hint')}>{t('skill.dryRun.title')}</CardTitle>
      </CardHeader>
      <div className="grid gap-2 sm:grid-cols-2">
        <Field label={t('skill.dryRun.model')} hint={t('skill.dryRun.modelHint')}>
          <Input
            value={modelKey}
            mono
            placeholder={t('skill.dryRun.modelPlaceholder')}
            disabled={busy}
            onChange={(event) => {
              setModelKey(event.target.value);
            }}
          />
        </Field>
        <Field label={t('skill.dryRun.tier')}>
          <Select
            aria-label={t('skill.dryRun.tierAria')}
            value={tier}
            options={TIERS.map((value) => ({ value, label: t(TIER_KEYS[value]) }))}
            onChange={(event) => {
              setTier(event.target.value as (typeof TIERS)[number]);
            }}
          />
        </Field>
      </div>
      <Field label={t('skill.dryRun.sentence')} hint={t('skill.dryRun.sentenceHint')}>
        <Textarea
          rows={3}
          value={sentence}
          disabled={busy}
          aria-label={t('skill.dryRun.sentenceAria')}
          onChange={(event) => {
            setSentence(event.target.value);
          }}
        />
      </Field>
      <div className="flex justify-end">
        <Button
          size="sm"
          variant="primary"
          loading={busy}
          disabled={modelKey.trim().length === 0 || sentence.trim().length === 0}
          onClick={() => {
            void run();
          }}
        >
          <Play size={13} aria-hidden="true" />
          {t('skill.dryRun.run')}
        </Button>
      </div>

      {problem !== null ? (
        <p role="alert" className="text-xs leading-5 text-danger">
          {problem}
        </p>
      ) : null}

      {result !== null ? (
        <div className="space-y-3 rounded-md border border-border bg-surface-2 px-3 py-2">
          <div className="flex flex-wrap items-center gap-2">
            <Badge tone={result.wouldInject ? 'success' : 'neutral'} dot>
              {result.wouldInject ? t('skill.dryRun.wouldInject') : t('skill.dryRun.wouldSkip')}
            </Badge>
            <span className="text-[11px] text-muted">
              {t('skill.dryRun.budget', {
                units: formatUnits(result.units),
                budget: formatUnits(result.budgetUnits),
                topK: result.topK,
              })}
            </span>
          </div>

          <div>
            <p className="label-caps">{t('skill.dryRun.applies')}</p>
            {result.picks.length === 0 ? (
              <p className="text-xs text-muted">{t('skill.dryRun.appliesEmpty')}</p>
            ) : (
              <ul className="mt-1 space-y-1">
                {result.picks.map((pick) => (
                  <li key={pick.id} className="flex flex-wrap items-center gap-1.5 text-xs">
                    <span className="text-text">{pick.name}</span>
                    <span className="mono text-[11px] text-muted">{pick.slug}</span>
                    <Badge mono>{formatUnits(pick.units.full)}</Badge>
                    <Badge mono>{t('skill.dryRun.score', { score: pick.score.toFixed(2) })}</Badge>
                    {pick.pinned ? <Badge tone="brand">{t('skill.dryRun.pinned')}</Badge> : null}
                  </li>
                ))}
              </ul>
            )}
          </div>

          <div>
            <p className="label-caps">{t('skill.dryRun.excluded')}</p>
            {result.excluded.length === 0 ? (
              <p className="text-xs text-muted">{t('skill.dryRun.excludedEmpty')}</p>
            ) : (
              <ul className="mt-1 space-y-1">
                {result.excluded.map((entry) => (
                  <li key={entry.id} className="flex flex-wrap items-center gap-1.5 text-xs">
                    <span className="text-text">{entry.name.length > 0 ? entry.name : entry.slug}</span>
                    <span className="text-[11px] text-muted">{reasonLabel(t, entry.reason)}</span>
                  </li>
                ))}
              </ul>
            )}
          </div>
        </div>
      ) : null}
    </Card>
  );
}

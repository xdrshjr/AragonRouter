'use client';

import { useEffect, useState, type ReactNode } from 'react';
import { Button } from '@/components/ui/Button';
import { Card, CardHeader, CardTitle } from '@/components/ui/Card';
import { ErrorState } from '@/components/ui/EmptyState';
import { Field, Input } from '@/components/ui/Input';
import { Progress } from '@/components/ui/Progress';
import { LoadingBlock } from '@/components/ui/Spinner';
import { Switch } from '@/components/ui/Switch';
import { useToast } from '@/components/ui/Toast';
import {
  getSkillSettings,
  isAbortError,
  putSkillSettings,
  type SkillConfigView,
  type SkillSettingsView,
} from '@/components/console/api';
import { useSkillQuery } from '@/components/console/skills/use-skill-query';
import { describeSkillFailure } from '@/components/console/skills/skills-copy';
import { formatUnits } from '@/components/console/skills/skills-view';
import { useI18n } from '@/i18n/LocaleProvider';

interface NumbersForm {
  budgetUnits: string;
  retrieveTopK: string;
  bodyMaxUnits: string;
}

function numbersOf(config: SkillConfigView | null): NumbersForm {
  return {
    budgetUnits: String(config?.budgetUnits ?? 900),
    retrieveTopK: String(config?.retrieveTopK ?? 2),
    bodyMaxUnits: String(config?.bodyMaxUnits ?? 1400),
  };
}

function CapacityRow({
  label,
  used,
  cap,
}: {
  label: string;
  used: number;
  cap: number;
}): ReactNode {
  const { t } = useI18n();
  return (
    <li className="space-y-1">
      <div className="flex items-center justify-between gap-2 text-xs">
        <span className="text-text">{label}</span>
        <span className="tabular text-muted">
          {used} / {cap}
        </span>
      </div>
      <Progress
        value={used}
        max={cap}
        label={label}
        valueText={t('skill.settings.capsValue', { used, cap })}
      />
    </li>
  );
}

export interface SkillsSettingsTabProps {
  /** Notified after a save so the panel can refresh the banner and the top-K. */
  onSaved: (view: SkillSettingsView) => void;
}

/**
 * The four numbers of `agent_config.skill`, the fast-model line and the capacity board.
 *
 * The master switch is saved on its own, immediately: it is the switch every other number
 * depends on, and making it wait for a form submit invites "I turned it on but nothing
 * happened". The three numbers save together, because they are one budget decision.
 */
export function SkillsSettingsTab({ onSaved }: SkillsSettingsTabProps): ReactNode {
  const { t } = useI18n();
  const toast = useToast();
  const [nonce, setNonce] = useState(0);
  const [numbers, setNumbers] = useState<NumbersForm>(numbersOf(null));
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);

  const settings = useSkillQuery((signal) => getSkillSettings(signal), [nonce]);
  const view = settings.data;

  useEffect(() => {
    if (view !== null) setNumbers(numbersOf(view.config));
  }, [view]);

  async function save(patch: Partial<SkillConfigView>, done: string): Promise<void> {
    setBusy(true);
    setProblem(null);
    try {
      const next = await putSkillSettings(patch);
      onSaved(next);
      setNonce((value) => value + 1);
      toast.push({ title: done, tone: 'success' });
    } catch (error) {
      if (!isAbortError(error)) setProblem(describeSkillFailure(t, error));
    } finally {
      setBusy(false);
    }
  }

  if (settings.loading) return <LoadingBlock />;
  if (settings.error !== null) {
    return (
      <ErrorState
        message={describeSkillFailure(t, settings.error)}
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

  const caps = view.caps;

  return (
    <div className="grid gap-3 lg:grid-cols-2">
      <Card className="space-y-3">
        <CardHeader>
          <CardTitle description={t('skill.settings.masterHint')}>{t('skill.settings.master')}</CardTitle>
        </CardHeader>
        <Switch
          label={t('skill.settings.masterAria')}
          checked={view.config.enabled}
          pending={busy}
          onCheckedChange={(enabled) => {
            void save({ enabled }, t('skill.toast.saved'));
          }}
        />
        <p className="text-[11px] leading-4 text-muted">{t('skill.settings.masterNote')}</p>

        <div className="grid gap-2 sm:grid-cols-3">
          <Field label={t('skill.settings.budget')} hint={t('skill.settings.budgetHint')}>
            <Input
              type="number"
              min={0}
              max={2000}
              value={numbers.budgetUnits}
              disabled={busy}
              onChange={(event) => {
                setNumbers({ ...numbers, budgetUnits: event.target.value });
              }}
            />
          </Field>
          <Field label={t('skill.settings.topK')} hint={t('skill.settings.topKHint')}>
            <Input
              type="number"
              min={0}
              max={5}
              value={numbers.retrieveTopK}
              disabled={busy}
              onChange={(event) => {
                setNumbers({ ...numbers, retrieveTopK: event.target.value });
              }}
            />
          </Field>
          <Field label={t('skill.settings.bodyMax')} hint={t('skill.settings.bodyMaxHint')}>
            <Input
              type="number"
              min={200}
              max={2000}
              value={numbers.bodyMaxUnits}
              disabled={busy}
              onChange={(event) => {
                setNumbers({ ...numbers, bodyMaxUnits: event.target.value });
              }}
            />
          </Field>
        </div>
        <div className="flex justify-end">
          <Button
            size="sm"
            variant="primary"
            loading={busy}
            onClick={() => {
              void save(
                {
                  budgetUnits: Number(numbers.budgetUnits) || 0,
                  retrieveTopK: Number(numbers.retrieveTopK) || 0,
                  bodyMaxUnits: Number(numbers.bodyMaxUnits) || 200,
                },
                t('skill.toast.saved'),
              );
            }}
          >
            {t('skill.action.save')}
          </Button>
        </div>

        {view.poolWarning !== null ? (
          <div className="rounded-md border border-warning/40 bg-[color:var(--warning-soft)] px-3 py-2">
            <p className="text-xs font-medium text-text">
              {t('skill.settings.poolWarning', {
                sum: view.poolWarning.sum,
                total: view.poolWarning.total,
              })}
            </p>
            <p className="text-[11px] leading-4 text-muted">{t('skill.settings.poolWarningHint')}</p>
            <Button
              size="sm"
              variant="secondary"
              className="mt-1"
              disabled={busy}
              onClick={() => {
                setNumbers({ ...numbers, budgetUnits: String(Math.max(0, view.config.budgetUnits - (view.poolWarning?.sum ?? 0) + (view.poolWarning?.total ?? 0))) });
              }}
            >
              {t('skill.settings.poolSuggest')}
            </Button>
          </div>
        ) : null}

        {problem !== null ? (
          <p role="alert" className="text-xs leading-5 text-danger">
            {problem}
          </p>
        ) : null}
      </Card>

      <div className="space-y-3">
        <Card className="space-y-2">
          <CardHeader>
            <CardTitle description={t('skill.settings.fastHint')}>{t('skill.settings.fast')}</CardTitle>
          </CardHeader>
          {view.fastModel.label === null ? (
            <p className="rounded-md border border-warning/40 bg-[color:var(--warning-soft)] px-3 py-2 text-xs leading-5 text-text">
              {t('skill.settings.fastMissing')}
            </p>
          ) : (
            <p className="mono text-xs text-text">{view.fastModel.label}</p>
          )}
        </Card>

        <Card className="space-y-2">
          <CardHeader>
            <CardTitle description={t('skill.settings.capsHint')}>{t('skill.settings.caps')}</CardTitle>
          </CardHeader>
          <ul className="space-y-2">
            <CapacityRow
              label={t('skill.settings.capsSkills')}
              used={caps.skills}
              cap={caps.skillsCap}
            />
            <CapacityRow
              label={t('skill.settings.capsPlatform')}
              used={caps.platform}
              cap={caps.platformCap}
            />
            <CapacityRow label={t('skill.settings.capsPinned')} used={caps.pinned} cap={caps.pinnedCap} />
            <CapacityRow
              label={t('skill.settings.archivedCap')}
              used={caps.archived}
              cap={caps.archivedCap}
            />
            <CapacityRow
              label={t('skill.settings.platformArchivedCap')}
              used={caps.platformArchived}
              cap={caps.platformArchivedCap}
            />
          </ul>
          <p className="text-[11px] leading-4 text-muted">
            {t('skill.settings.orphans')}: <span className="tabular">{caps.orphans}</span>
          </p>
          <p className="text-[11px] leading-4 text-muted">
            {t('skill.settings.capsBytes', { bytes: formatUnits(caps.bytes) })}
          </p>
        </Card>
      </div>
    </div>
  );
}

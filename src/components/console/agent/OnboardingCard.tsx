'use client';

import { useId, useState, type ReactNode } from 'react';
import { Button } from '@/components/ui/Button';
import { Card } from '@/components/ui/Card';
import type { AgentPrefs, LearningMode, PrefsPatch } from '@/components/console/agent/agent-types';
import { useI18n } from '@/i18n/LocaleProvider';
import type { MessageKey } from '@/i18n/types';

interface ChoiceCopy {
  value: LearningMode;
  label: MessageKey;
  hint: MessageKey;
}

const CHOICES: readonly ChoiceCopy[] = [
  { value: 'off', label: 'agent.welcome.off', hint: 'agent.welcome.offHint' },
  { value: 'suggest', label: 'agent.welcome.suggest', hint: 'agent.welcome.suggestHint' },
  { value: 'auto', label: 'agent.welcome.auto', hint: 'agent.welcome.autoHint' },
];

export interface OnboardingCardProps {
  prefs: AgentPrefs;
  busy: boolean;
  onConfirm: (patch: PrefsPatch) => Promise<boolean>;
  onDismiss: () => void;
}

/**
 * First visit: the member chooses what happens to things the Agent learns. Until they do,
 * nothing is learned (the server enforces this); closing the card without choosing keeps it
 * that way and the card returns on the next visit.
 */
export function OnboardingCard({ prefs, busy, onConfirm, onDismiss }: OnboardingCardProps): ReactNode {
  const { t } = useI18n();
  const name = useId();
  const [choice, setChoice] = useState<LearningMode>(
    prefs.effective.geneLearning === 'off' ? 'suggest' : prefs.effective.geneLearning,
  );
  return (
    <Card className="space-y-4" data-welcome="true">
      <div className="space-y-1">
        <h3 className="text-sm font-semibold text-text">{t('agent.welcome.title')}</h3>
        <p className="max-w-3xl text-xs leading-5 text-muted">{t('agent.welcome.body')}</p>
      </div>
      <fieldset className="space-y-2">
        <legend className="text-xs font-medium text-text">{t('agent.welcome.question')}</legend>
        <div className="grid gap-2 sm:grid-cols-3">
          {CHOICES.map((entry) => (
            <label
              key={entry.value}
              className="flex cursor-pointer items-start gap-2 rounded-md border border-border p-3 text-xs has-[:checked]:border-brand has-[:checked]:bg-[color:var(--brand-soft)]"
            >
              <input
                type="radio"
                name={name}
                value={entry.value}
                checked={choice === entry.value}
                onChange={() => setChoice(entry.value)}
                className="mt-0.5 accent-brand focus-visible:outline focus-visible:outline-2 focus-visible:outline-brand"
              />
              <span className="min-w-0">
                <span className="block font-medium text-text">{t(entry.label)}</span>
                <span className="mt-0.5 block leading-5 text-muted">{t(entry.hint)}</span>
              </span>
            </label>
          ))}
        </div>
      </fieldset>
      <p className="text-[11px] leading-4 text-muted">{t('agent.welcome.notLearning')}</p>
      <div className="flex flex-wrap items-center gap-2">
        <Button
          size="sm"
          loading={busy}
          loadingLabel={t('common.state.working')}
          onClick={() => {
            void onConfirm({ geneLearning: choice, memoryLearning: choice });
          }}
        >
          {t('agent.welcome.confirm')}
        </Button>
        <Button size="sm" variant="ghost" onClick={onDismiss} disabled={busy}>
          {t('agent.welcome.dismiss')}
        </Button>
      </div>
    </Card>
  );
}

'use client';

import type { ReactNode } from 'react';
import { Rocket } from 'lucide-react';
import { Button } from '@/components/ui/Button';
import { Card } from '@/components/ui/Card';
import { useI18n } from '@/i18n/LocaleProvider';

export interface OnboardingCardProps {
  /** Opens the "new upstream" form at its first step. */
  onStart: () => void;
}

/**
 * Shown while no capability has an upstream at all: the four moves of a first setup, so an
 * administrator who has never seen this page knows what to click without reading a document.
 */
export function OnboardingCard({ onStart }: OnboardingCardProps): ReactNode {
  const { t } = useI18n();
  const steps = [
    t('capability.onboarding.step1'),
    t('capability.onboarding.step2'),
    t('capability.onboarding.step3'),
    t('capability.onboarding.step4'),
  ];
  return (
    <Card className="border-brand/40 bg-[color:var(--brand-soft)]">
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div className="min-w-0 space-y-3">
          <div className="flex items-center gap-2 text-brand">
            <Rocket size={16} aria-hidden="true" />
            <h3 className="text-sm font-semibold leading-5 text-text">
              {t('capability.onboarding.title')}
            </h3>
          </div>
          <p className="max-w-2xl text-xs leading-5 text-muted">
            {t('capability.onboarding.body')}
          </p>
          <ol className="flex flex-wrap gap-x-5 gap-y-1.5 text-xs text-text">
            {steps.map((step, index) => (
              <li key={step} className="flex items-center gap-1.5">
                <span
                  aria-hidden="true"
                  className={
                    'tabular flex h-5 w-5 items-center justify-center rounded-full ' +
                    'border border-brand/40 bg-surface text-[11px] font-semibold text-brand'
                  }
                >
                  {index + 1}
                </span>
                {step}
              </li>
            ))}
          </ol>
        </div>
        <Button variant="primary" size="md" onClick={onStart}>
          {t('capability.onboarding.start')}
        </Button>
      </div>
    </Card>
  );
}

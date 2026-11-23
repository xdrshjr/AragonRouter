'use client';

import type { ReactNode } from 'react';
import {
  SUMMARY_CLASS,
  SwitchRow,
  type SectionProps,
} from '@/components/console/intelligence/capability/CapabilitySettingsParts';
import {
  CAPABILITY_BOUNDS,
  type IntakeSettings,
} from '@/components/console/intelligence/capability/capability-types';
import {
  effectiveWaitMs,
  isIntakeOn,
  waitSeconds,
  withIntakeEnabled,
} from '@/components/console/intelligence/capability/capability-view';
import { NumberField } from '@/components/console/intelligence/NumberField';
import { Button } from '@/components/ui/Button';
import { useI18n } from '@/i18n/LocaleProvider';

export interface IntakeSectionProps extends SectionProps {
  /** A fast model is set: without one the whole group is greyed out and says why. */
  hasFastModel: boolean;
  /** The server never waits longer than the fast model's own timeout. */
  fastTimeoutMs: number;
  onGoToFastModel: () => void;
}

/** The "Task triage" group: one switch, the longest wait, and the two advanced options. */
export function IntakeSection(props: IntakeSectionProps): ReactNode {
  const { draft, change, hasFastModel, fastTimeoutMs, onGoToFastModel } = props;
  const { t } = useI18n();
  const isBlocked = !hasFastModel;
  const effective = effectiveWaitMs(draft.intake.waitMs, fastTimeoutMs);
  const setIntake = (next: Partial<IntakeSettings>): void => {
    change({ intake: { ...draft.intake, ...next } });
  };
  return (
    <fieldset
      className="space-y-2"
      data-capability-intake={isBlocked ? 'blocked' : 'available'}
    >
      <legend className="label-caps mb-1">{t('intelligence.capability.intakeTitle')}</legend>
      <SwitchRow
        label={t('intelligence.capability.intakeLabel')}
        hint={t('intelligence.capability.intakeHint', { seconds: waitSeconds(effective) })}
        checked={isIntakeOn(draft)}
        disabled={isBlocked}
        onChange={(enabled) => {
          change(withIntakeEnabled(draft, enabled));
        }}
        extra={
          isBlocked ? (
            <span data-capability-intake-hint="no_fast_model">
              {t('intelligence.capability.noFastModelHint')}{' '}
              <Button size="sm" variant="link" className="min-h-10" onClick={onGoToFastModel}>
                {t('intelligence.capability.noFastModelLink')}
              </Button>
            </span>
          ) : null
        }
      />
      <div className="max-w-xs space-y-1.5 pl-[46px]">
        <NumberField
          label={t('intelligence.capability.intakeWaitLabel')}
          hint={`${t('intelligence.capability.intakeWaitHint')} ${t(
            'intelligence.advanced.rangeHint',
            CAPABILITY_BOUNDS.intakeWaitMs,
          )}`}
          value={draft.intake.waitMs}
          bounds={CAPABILITY_BOUNDS.intakeWaitMs}
          disabled={isBlocked || !isIntakeOn(draft)}
          onChange={(waitMs) => {
            setIntake({ waitMs });
          }}
        />
        {effective < draft.intake.waitMs ? (
          <p
            role="status"
            data-capability-intake-hint="over_fast_timeout"
            className="text-xs leading-5 text-warning"
          >
            {t('intelligence.capability.intakeWaitOverFast', {
              timeout: fastTimeoutMs,
              effective,
            })}
          </p>
        ) : null}
      </div>
      <details className="rounded-md border border-border px-3 py-2">
        <summary className={SUMMARY_CLASS}>
          {t('intelligence.capability.intakeAdvancedTitle')}
        </summary>
        <div className="mt-3 space-y-2">
          <SwitchRow
            label={t('intelligence.capability.intakeDetachLabel')}
            hint={t('intelligence.capability.intakeDetachHint')}
            checked={draft.intake.detachOnLexiconHit}
            disabled={isBlocked}
            onChange={(detachOnLexiconHit) => {
              setIntake({ detachOnLexiconHit });
            }}
          />
          <SwitchRow
            label={t('intelligence.capability.intakeFollowLabel')}
            hint={t('intelligence.capability.intakeFollowHint')}
            checked={draft.intake.followThrough}
            disabled={isBlocked}
            onChange={(followThrough) => {
              setIntake({ followThrough });
            }}
          />
        </div>
      </details>
    </fieldset>
  );
}

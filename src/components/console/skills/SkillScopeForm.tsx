'use client';

import type { ReactNode } from 'react';
import { Checkbox } from '@/components/ui/Checkbox';
import { Field, Input } from '@/components/ui/Input';
import { Switch } from '@/components/ui/Switch';
import { useI18n } from '@/i18n/LocaleProvider';
import type { MessageKey } from '@/i18n/types';

/** The three tiers the grant matrix knows, in display order. */
const TIERS = ['basic', 'standard', 'premium'] as const;

const TIER_KEYS: Readonly<Record<(typeof TIERS)[number], MessageKey>> = {
  basic: 'skill.tier.basic',
  standard: 'skill.tier.standard',
  premium: 'skill.tier.premium',
};

export interface SkillScopeValue {
  models: string[] | null;
  tiers: string[] | null;
  pinned: boolean;
  enabled: boolean;
}

export interface SkillScopeFormProps {
  value: SkillScopeValue;
  onChange: (patch: Partial<SkillScopeValue>) => void;
  /** The skill's own name, so every switch has a name a screen reader can read. */
  skillName: string;
  disabled?: boolean;
  /** `retrieveTopK`, so the pinned switch can repeat the rule it obeys. */
  topK: number;
}

function parseModels(raw: string): string[] | null {
  const list = raw
    .split(',')
    .map((entry) => entry.trim())
    .filter((entry) => entry.length > 0);
  return list.length > 0 ? list : null;
}

/**
 * Models, tiers, pinning and the switch: the four scope fields of one skill.
 *
 * An empty list means "no restriction", which is why clearing the model box sends `null`
 * rather than an empty array - the server reads the two differently.
 */
export function SkillScopeForm({
  value,
  onChange,
  skillName,
  disabled = false,
  topK,
}: SkillScopeFormProps): ReactNode {
  const { t } = useI18n();
  const tiers = value.tiers ?? [];

  const toggleTier = (tier: string, on: boolean): void => {
    const next = on ? [...new Set([...tiers, tier])] : tiers.filter((entry) => entry !== tier);
    onChange({ tiers: next.length === 0 ? null : next });
  };

  return (
    <div className="space-y-3">
      <Field label={t('skill.scope.models')} hint={t('skill.scope.modelsHint')}>
        <Input
          value={(value.models ?? []).join(', ')}
          mono
          disabled={disabled}
          onChange={(event) => {
            onChange({ models: parseModels(event.target.value) });
          }}
        />
      </Field>

      <div className="space-y-1.5">
        <p className="text-xs font-medium text-text">{t('skill.scope.tiers')}</p>
        <p className="text-[11px] leading-4 text-muted">{t('skill.scope.tiersHint')}</p>
        <div className="flex flex-wrap items-center gap-4">
          {TIERS.map((tier) => (
            <label key={tier} className="flex cursor-pointer items-center gap-1.5 text-xs text-text">
              <Checkbox
                checked={tiers.includes(tier)}
                disabled={disabled}
                label={t('skill.scope.tierAria', { tier, name: skillName })}
                onCheckedChange={(checked) => {
                  toggleTier(tier, checked);
                }}
              />
              {t(TIER_KEYS[tier])}
            </label>
          ))}
        </div>
        <p className="text-[11px] leading-4 text-muted">
          {value.tiers === null
            ? t('skill.scope.tiersAll')
            : t('skill.scope.tiersSome', { tiers: tiers.join(', ') })}
        </p>
      </div>

      <Switch
        label={t('skill.scope.pinnedAria', { name: skillName })}
        description={t('skill.scope.pinned')}
        checked={value.pinned}
        disabled={disabled}
        onCheckedChange={(pinned) => {
          onChange({ pinned });
        }}
      />
      <p className="text-[11px] leading-4 text-muted">{t('skill.scope.pinnedHint', { count: topK })}</p>

      <Switch
        label={t('skill.scope.enabledAria', { name: skillName })}
        description={t('skill.scope.enabled')}
        checked={value.enabled}
        disabled={disabled}
        onCheckedChange={(enabled) => {
          onChange({ enabled });
        }}
      />
      <p className="text-[11px] leading-4 text-muted">{t('skill.scope.enabledHint')}</p>
    </div>
  );
}

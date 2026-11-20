'use client';

import type { ReactNode } from 'react';
import { Field, Input, Textarea } from '@/components/ui/Input';
import { Select } from '@/components/ui/Select';
import { Switch } from '@/components/ui/Switch';
import {
  bodyLimit,
  changeGeneType,
  GENE_FORM_LIMITS,
  type GeneDraft,
} from '@/components/console/agent/agent-drafts';
import type { GeneType } from '@/components/console/agent/agent-types';
import type { ApiKeyPublic } from '@/components/console/types';
import { useI18n } from '@/i18n/LocaleProvider';

export interface GeneFormProps {
  draft: GeneDraft;
  onChange: (draft: GeneDraft) => void;
  keys: readonly ApiKeyPublic[];
  disabled?: boolean;
  /** An existing gene keeps its type: switching it would orphan the body template. */
  typeLocked?: boolean;
}

/** The editable fields of one gene. Pure controlled form: the drawer owns saving. */
export function GeneForm({ draft, onChange, keys, disabled = false, typeLocked = false }: GeneFormProps): ReactNode {
  const { t } = useI18n();
  const limit = bodyLimit(draft.type);
  const set = (patch: Partial<GeneDraft>): void => onChange({ ...draft, ...patch });
  return (
    <div className="space-y-4">
      <Field label={t('agent.gene.fieldName')} required>
        <Input
          value={draft.name}
          maxLength={GENE_FORM_LIMITS.nameMax}
          disabled={disabled}
          onChange={(event) => set({ name: event.target.value })}
        />
      </Field>
      <div className="grid gap-4 sm:grid-cols-2">
        <Field label={t('agent.gene.fieldType')}>
          <Select
            value={draft.type}
            disabled={disabled || typeLocked}
            options={[
              { value: 'knowledge', label: t('agent.genes.typeKnowledge') },
              { value: 'skill', label: t('agent.genes.typeSkill') },
            ]}
            onChange={(event) => onChange(changeGeneType(draft, event.target.value as GeneType))}
          />
        </Field>
        <Field label={t('agent.gene.fieldScope')}>
          <Select
            value={draft.keyId}
            disabled={disabled}
            options={[
              { value: '', label: t('agent.gene.scopeAllKeys') },
              ...keys.map((key) => ({ value: key.id, label: t('agent.gene.scopeThisKey', { name: key.name }) })),
            ]}
            onChange={(event) => set({ keyId: event.target.value })}
          />
        </Field>
      </div>
      <Field label={t('agent.gene.fieldPurpose')}>
        <Input
          value={draft.purpose}
          maxLength={GENE_FORM_LIMITS.purposeMax}
          disabled={disabled}
          onChange={(event) => set({ purpose: event.target.value })}
        />
      </Field>
      <Field label={t('agent.gene.fieldTrigger')} hint={t('agent.gene.hintTrigger')}>
        <Input
          value={draft.trigger}
          maxLength={GENE_FORM_LIMITS.triggerMax}
          disabled={disabled}
          onChange={(event) => set({ trigger: event.target.value })}
        />
      </Field>
      <Field
        label={t('agent.gene.fieldBody')}
        required
        hint={
          <>
            {draft.type === 'skill' ? <span className="block">{t('agent.gene.hintSkill')}</span> : null}
            <span className="tabular block">
              {t('agent.gene.hintBodyCount', { count: draft.body.length, max: limit })}
            </span>
          </>
        }
      >
        <Textarea
          rows={8}
          value={draft.body}
          disabled={disabled}
          invalid={draft.body.length > limit}
          className="mono text-xs"
          onChange={(event) => set({ body: event.target.value })}
        />
      </Field>
      <Field label={t('agent.gene.fieldTags')} hint={t('agent.gene.hintTags', { count: GENE_FORM_LIMITS.tagsMax })}>
        <Input value={draft.tagsText} disabled={disabled} onChange={(event) => set({ tagsText: event.target.value })} />
      </Field>
      <Switch
        label={t('agent.gene.fieldPinned')}
        checked={draft.pinned}
        disabled={disabled}
        onCheckedChange={(pinned) => set({ pinned })}
      />
    </div>
  );
}

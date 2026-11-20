'use client';

import type { ReactNode } from 'react';
import { Field, Input, Textarea } from '@/components/ui/Input';
import { Select } from '@/components/ui/Select';
import { Switch } from '@/components/ui/Switch';
import { MEMORY_FORM_LIMITS, type MemoryDraft } from '@/components/console/agent/agent-drafts';
import type { MemoryLoad } from '@/components/console/agent/agent-types';
import type { ApiKeyPublic } from '@/components/console/types';
import { cn } from '@/components/ui/cn';
import { useI18n } from '@/i18n/LocaleProvider';
import type { MessageKey } from '@/i18n/types';

interface LoadCopy {
  value: MemoryLoad;
  label: MessageKey;
  hint: MessageKey;
}

const LOADS: readonly LoadCopy[] = [
  { value: 'pinned', label: 'agent.memories.loadPinned', hint: 'agent.memories.loadPinnedHint' },
  { value: 'auto', label: 'agent.memories.loadAuto', hint: 'agent.memories.loadAutoHint' },
  { value: 'manual', label: 'agent.memories.loadManual', hint: 'agent.memories.loadManualHint' },
];

export interface MemoryFormProps {
  draft: MemoryDraft;
  onChange: (draft: MemoryDraft) => void;
  keys: readonly ApiKeyPublic[];
  disabled?: boolean;
  /** Ten memories are already pinned: the "pinned" choice is off unless this one is. */
  pinLocked?: boolean;
  /** The saved summary was derived from the body, so the field starts empty. */
  summaryDerived?: boolean;
}

/** The editable fields of one memory; the drawer owns saving. */
export function MemoryForm({
  draft,
  onChange,
  keys,
  disabled = false,
  pinLocked = false,
  summaryDerived = false,
}: MemoryFormProps): ReactNode {
  const { t } = useI18n();
  const set = (patch: Partial<MemoryDraft>): void => onChange({ ...draft, ...patch });
  return (
    <div className="space-y-4">
      <Field label={t('agent.memory.fieldTitle')} required>
        <Input
          value={draft.title}
          maxLength={MEMORY_FORM_LIMITS.titleMax}
          disabled={disabled}
          onChange={(event) => set({ title: event.target.value })}
        />
      </Field>
      <Field
        label={
          <>
            {t('agent.memory.fieldSummary')}
            {summaryDerived && draft.summary === '' ? (
              <span className="ml-1 font-normal text-muted">{t('agent.memory.summaryDerived')}</span>
            ) : null}
          </>
        }
        hint={t('agent.memory.summaryHint')}
      >
        <Input
          value={draft.summary}
          maxLength={MEMORY_FORM_LIMITS.summaryMax}
          disabled={disabled}
          onChange={(event) => set({ summary: event.target.value })}
        />
      </Field>
      <Field label={t('agent.memory.fieldBody')} required>
        <Textarea
          rows={7}
          value={draft.body}
          maxLength={MEMORY_FORM_LIMITS.bodyMax}
          disabled={disabled}
          onChange={(event) => set({ body: event.target.value })}
        />
      </Field>
      <Field label={t('agent.memory.fieldTags')} hint={t('agent.gene.hintTags', { count: MEMORY_FORM_LIMITS.tagsMax })}>
        <Input value={draft.tagsText} disabled={disabled} onChange={(event) => set({ tagsText: event.target.value })} />
      </Field>
      <fieldset className="space-y-2">
        <legend className="text-xs font-medium text-text">{t('agent.memory.fieldLoad')}</legend>
        <div role="radiogroup" aria-label={t('agent.memory.loadLabel')} className="grid gap-2">
          {LOADS.map((entry) => {
            const locked = entry.value === 'pinned' && pinLocked && draft.load !== 'pinned';
            return (
              <button
                key={entry.value}
                type="button"
                role="radio"
                aria-checked={draft.load === entry.value}
                disabled={disabled || locked}
                onClick={() => set({ load: entry.value })}
                className={cn(
                  'rounded-md border px-3 py-2 text-left text-xs focus-visible:outline focus-visible:outline-2 focus-visible:outline-brand disabled:opacity-50',
                  draft.load === entry.value ? 'border-brand bg-[color:var(--brand-soft)]' : 'border-border hover:bg-surface-2',
                )}
              >
                <span className="block font-medium text-text">{t(entry.label)}</span>
                <span className="block text-muted">{t(entry.hint)}</span>
              </button>
            );
          })}
        </div>
        {pinLocked ? (
          <p className="text-xs text-warning">{t('agent.memory.pinLimit', { count: MEMORY_FORM_LIMITS.pinnedMax })}</p>
        ) : null}
      </fieldset>
      <Field label={t('agent.memory.fieldScope')}>
        <Select
          value={draft.keyId}
          disabled={disabled}
          options={[
            { value: '', label: t('agent.memory.scopeAllKeys') },
            ...keys.map((key) => ({ value: key.id, label: t('agent.memory.scopeThisKey', { name: key.name }) })),
          ]}
          onChange={(event) => set({ keyId: event.target.value })}
        />
      </Field>
      <Switch
        label={t('agent.memory.fieldEnabled')}
        checked={draft.enabled}
        disabled={disabled}
        onCheckedChange={(enabled) => set({ enabled })}
      />
    </div>
  );
}

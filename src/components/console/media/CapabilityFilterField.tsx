'use client';

import type { ReactNode } from 'react';
import { Field } from '@/components/ui/Input';
import { Select } from '@/components/ui/Select';
import { CAPABILITY_IDS } from '@/components/console/capability-types';
import { capabilityName } from '@/components/console/media/media-copy';
import { useI18n } from '@/i18n/LocaleProvider';

export interface CapabilityFilterFieldProps {
  /** A capability id, or `''` for "any". */
  value: string;
  onChange: (value: string) => void;
}

/**
 * The "capability" filter of the logs page. It sends `capability=` to the logs endpoint and, as
 * every filter there, is exact-match: pick one capability or leave it on "any".
 */
export function CapabilityFilterField({ value, onChange }: CapabilityFilterFieldProps): ReactNode {
  const { t } = useI18n();
  const options = [
    { value: '', label: t('media.logs.capabilityAny') },
    ...CAPABILITY_IDS.map((id) => ({ value: id, label: capabilityName(t, id) })),
  ];
  return (
    <div className="w-44">
      <Field label={t('media.logs.capabilityLabel')} caps>
        {({ id }) => (
          <Select
            id={id}
            options={options}
            value={value}
            onChange={(event) => onChange(event.target.value)}
            aria-label={t('media.logs.capabilityAria')}
          />
        )}
      </Field>
    </div>
  );
}

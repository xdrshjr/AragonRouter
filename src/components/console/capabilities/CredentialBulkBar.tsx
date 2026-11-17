'use client';

import type { ReactNode } from 'react';
import { FlaskConical, Power, PowerOff, RotateCcw, Trash2, X } from 'lucide-react';
import { Button } from '@/components/ui/Button';
import type { BulkCredentialAction } from '@/components/console/capability-types';
import { useI18n } from '@/i18n/LocaleProvider';
import type { MessageKey } from '@/i18n/types';

type SafeAction = Exclude<BulkCredentialAction, 'delete'>;

/** The four actions that run at once and only toast; delete is separate (it confirms first). */
const SAFE_ACTIONS: ReadonlyArray<{ action: SafeAction; label: MessageKey; icon: ReactNode }> = [
  {
    action: 'enable',
    label: 'capability.bulk.enable',
    icon: <Power size={12} aria-hidden="true" />,
  },
  {
    action: 'disable',
    label: 'capability.bulk.disable',
    icon: <PowerOff size={12} aria-hidden="true" />,
  },
  {
    action: 'test',
    label: 'capability.bulk.test',
    icon: <FlaskConical size={12} aria-hidden="true" />,
  },
  {
    action: 'reset',
    label: 'capability.bulk.reset',
    icon: <RotateCcw size={12} aria-hidden="true" />,
  },
];

export interface CredentialBulkBarProps {
  count: number;
  isBusy: boolean;
  onAction: (action: SafeAction) => void;
  onDelete: () => void;
  onClear: () => void;
}

/**
 * The bar that appears while rows are ticked: enable, disable, test, reset health and delete
 * them. Delete is the one irreversible action, so it only asks for the confirmation dialog;
 * the rest run at once and report in a toast.
 */
export function CredentialBulkBar({
  count,
  isBusy,
  onAction,
  onDelete,
  onClear,
}: CredentialBulkBarProps): ReactNode {
  const { t } = useI18n();
  if (count === 0) return null;
  return (
    <div
      role="region"
      aria-label={t('capability.bulk.region')}
      className={
        'flex flex-wrap items-center gap-2 rounded-md border border-brand/40 ' +
        'bg-[color:var(--brand-soft)] px-3 py-2'
      }
    >
      <span role="status" className="text-xs font-medium text-text">
        {t('capability.bulk.selected', { count })}
      </span>
      <div className="flex flex-wrap items-center gap-1.5">
        {SAFE_ACTIONS.map(({ action, label, icon }) => (
          <Button
            key={action}
            size="sm"
            variant="secondary"
            disabled={isBusy}
            leftIcon={icon}
            onClick={() => {
              onAction(action);
            }}
          >
            {t(label)}
          </Button>
        ))}
        <Button
          size="sm"
          variant="danger"
          disabled={isBusy}
          leftIcon={<Trash2 size={12} aria-hidden="true" />}
          onClick={onDelete}
        >
          {t('capability.bulk.delete')}
        </Button>
      </div>
      <Button
        size="sm"
        variant="ghost"
        className="ml-auto"
        leftIcon={<X size={12} aria-hidden="true" />}
        onClick={onClear}
      >
        {t('capability.bulk.clear')}
      </Button>
    </div>
  );
}

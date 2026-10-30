'use client';

import type { ReactNode } from 'react';
import { Button } from '@/components/ui/Button';
import { Modal } from '@/components/ui/Modal';
import { Switch } from '@/components/ui/Switch';
import {
  SHORTCUTS_OFF_LABEL,
  SHORTCUTS_ON_LABEL,
  SHORTCUT_ITEMS,
} from '@/components/console/credential-copy';

export interface ShortcutHelpProps {
  open: boolean;
  enabled: boolean;
  onEnabledChange: (enabled: boolean) => void;
  onClose: () => void;
}

/** The shortcut list, with the switch that turns them off (WCAG 2.1.4). */
export function ShortcutHelp({
  open,
  enabled,
  onEnabledChange,
  onClose,
}: ShortcutHelpProps): ReactNode {
  return (
    <Modal
      open={open}
      onClose={onClose}
      size="sm"
      title="Keyboard shortcuts"
      description="They only apply on this page, and never while you are typing in a field."
      footer={
        <Button size="sm" variant="secondary" onClick={onClose}>
          Close
        </Button>
      }
    >
      <dl className="divide-y divide-border">
        {SHORTCUT_ITEMS.map((item) => (
          <div key={item.keys} className="flex items-center justify-between gap-4 py-2">
            <dt>
              <kbd className="mono rounded border border-border-strong bg-surface-2 px-1.5 py-0.5 text-xs text-text">
                {item.keys}
              </kbd>
            </dt>
            <dd className="text-sm text-muted">{item.action}</dd>
          </div>
        ))}
      </dl>
      <div className="mt-3 border-t border-border pt-3">
        <Switch
          checked={enabled}
          onCheckedChange={onEnabledChange}
          label={enabled ? SHORTCUTS_OFF_LABEL : SHORTCUTS_ON_LABEL}
          description={enabled ? 'Shortcuts are on' : 'Shortcuts are off'}
        />
      </div>
    </Modal>
  );
}

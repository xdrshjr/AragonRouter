'use client';

import { useCallback, useId, useRef, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { X } from 'lucide-react';
import { cn } from '@/components/ui/cn';
import { useI18n } from '@/i18n/LocaleProvider';
import { Button } from '@/components/ui/Button';
import { useDialogBehavior } from '@/components/ui/use-dialog-behavior';

export interface DrawerProps {
  open: boolean;
  onClose: () => void;
  title: string;
  description?: ReactNode;
  children: ReactNode;
  /** Footer actions, right aligned. */
  footer?: ReactNode;
  /** Set while a write is in flight: the backdrop and Escape stop closing. */
  busy?: boolean;
  className?: string;
}

/**
 * Right-hand slide-over for the details of one row.
 *
 * Same contract as {@link Modal} (portal, `aria-modal`, focus trap, Escape, focus returned
 * to the opener, scroll lock) - the behaviour lives in `useDialogBehavior` - but it keeps
 * the list visible behind a dimmed backdrop and fills the screen on a narrow viewport.
 * The slide animation is skipped for `prefers-reduced-motion`.
 */
export function Drawer({
  open,
  onClose,
  title,
  description,
  children,
  footer,
  busy = false,
  className,
}: DrawerProps): ReactNode {
  const { t } = useI18n();
  const panelRef = useRef<HTMLDivElement | null>(null);
  const titleId = useId();
  const descriptionId = useId();
  const requestClose = useCallback(() => {
    if (!busy) onClose();
  }, [busy, onClose]);
  useDialogBehavior(open, panelRef, requestClose);

  if (!open) return null;
  // `document` is unavailable during the server render; the portal waits for mount.
  if (typeof document === 'undefined') return null;

  return createPortal(
    <div className="fixed inset-0 z-50 flex justify-end">
      <div
        aria-hidden="true"
        onClick={requestClose}
        className="fixed inset-0 bg-[color:var(--overlay)] backdrop-blur-[2px] animate-fade-in"
      />
      <div
        ref={panelRef}
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        aria-describedby={description ? descriptionId : undefined}
        tabIndex={-1}
        className={cn(
          'relative z-10 flex h-full w-full max-w-full flex-col border-l border-border',
          'bg-surface shadow-pop motion-safe:animate-slide-in-right sm:w-[28rem]',
          className,
        )}
      >
        <div className="flex items-start justify-between gap-4 border-b border-border px-4 py-3">
          <div className="min-w-0">
            <h2 id={titleId} className="truncate text-base font-semibold leading-6 text-text">
              {title}
            </h2>
            {description ? (
              <p id={descriptionId} className="mt-1 text-xs leading-5 text-muted">
                {description}
              </p>
            ) : null}
          </div>
          <Button
            variant="ghost"
            size="icon"
            onClick={requestClose}
            disabled={busy}
            aria-label={t('common.a11y.closePanel')}
            className="-mr-1 -mt-1"
          >
            <X size={16} aria-hidden="true" />
          </Button>
        </div>
        <div className="min-h-0 flex-1 overflow-y-auto px-4 py-4">{children}</div>
        {footer ? (
          <div className="flex flex-wrap items-center justify-end gap-2 border-t border-border px-4 py-3">
            {footer}
          </div>
        ) : null}
      </div>
    </div>,
    document.body,
  );
}

'use client';

import { useCallback, useEffect, useId, useRef, useState, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { X } from 'lucide-react';
import { cn } from '@/components/ui/cn';
import { Button } from '@/components/ui/Button';
import { Input } from '@/components/ui/Input';
import { useDialogBehavior } from '@/components/ui/use-dialog-behavior';
import { useI18n } from '@/i18n/LocaleProvider';

export interface ModalProps {
  open: boolean;
  onClose: () => void;
  title: string;
  description?: ReactNode;
  children: ReactNode;
  /** Footer actions, right aligned. */
  footer?: ReactNode;
  /** Width preset. */
  size?: 'sm' | 'md' | 'lg';
  /** Set while a submit is in flight: the backdrop and Escape stop closing. */
  busy?: boolean;
  /**
   * Failure message produced by the action the dialog submits. Rendered inside
   * the panel so a rejected mutation is never reported behind the overlay.
   */
  error?: string | null;
  /** Extra classes for the panel. */
  className?: string;
}

const SIZES = {
  sm: 'max-w-sm',
  md: 'max-w-lg',
  lg: 'max-w-2xl',
} as const;

/**
 * Accessible modal dialog.
 *
 * Responsibilities kept here (so no page reimplements them): portal rendering,
 * Escape to close, backdrop click to close, focus moved into the dialog and
 * restored on close, Tab cycling trapped inside the panel, and page scroll lock.
 * `busy` freezes dismissal so a half-finished mutation cannot be interrupted.
 */
export function Modal({
  open,
  onClose,
  title,
  description,
  children,
  footer,
  size = 'md',
  busy = false,
  error = null,
  className,
}: ModalProps): ReactNode {
  const { t } = useI18n();
  const panelRef = useRef<HTMLDivElement | null>(null);
  const titleId = useId();
  const descriptionId = useId();

  const requestClose = useCallback(() => {
    if (busy) return;
    onClose();
  }, [busy, onClose]);

  useDialogBehavior(open, panelRef, requestClose);

  if (!open) return null;
  // `document` is unavailable during the server render; the portal waits for mount.
  if (typeof document === 'undefined') return null;

  // z-[55] below: above a Drawer (z-50) whatever the mount order, under the toasts (z-[60]).
  return createPortal(
    <div className="fixed inset-0 z-[55] flex items-start justify-center overflow-y-auto p-4 sm:items-center">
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
          'relative z-10 my-auto w-full rounded-card border border-border bg-surface shadow-pop animate-scale-in',
          SIZES[size],
          className,
        )}
      >
        <div className="flex items-start justify-between gap-4 border-b border-border px-4 py-3">
          <div className="min-w-0">
            {/* A confirmation names its target, and a name has no spaces to break at. */}
            <h2
              id={titleId}
              className="break-words text-base font-semibold leading-6 text-text"
            >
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
            aria-label={t('common.a11y.closeDialog')}
            className="-mr-1 -mt-1"
          >
            <X size={16} aria-hidden="true" />
          </Button>
        </div>
        <div className="px-4 py-4">{children}</div>
        {error ? (
          <div className="border-t border-border px-4 py-2">
            <p role="alert" className="break-words text-xs leading-5 text-danger">
              {error}
            </p>
          </div>
        ) : null}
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

export interface ConfirmDialogProps {
  open: boolean;
  title: string;
  description: ReactNode;
  confirmLabel?: string;
  cancelLabel?: string;
  /** Renders the confirm button in the danger style (destructive actions). */
  destructive?: boolean;
  busy?: boolean;
  /** Failure message of the attempted action, rendered inside the dialog. */
  error?: string | null;
  /**
   * Text the operator must type before the confirm button enables (a guard for actions
   * that cannot be undone and touch many rows, e.g. `DELETE 120`). Compared exactly.
   */
  requireText?: string;
  /** Keeps the confirm button off while what it would confirm is not known yet. */
  isConfirmDisabled?: boolean;
  onConfirm: () => void;
  onCancel: () => void;
}

/** True once the typed text matches the required phrase (or none is required). */
export function isConfirmTextMatch(typed: string, required: string | undefined): boolean {
  return required === undefined || typed.trim() === required;
}

interface RequiredTextFieldProps {
  required: string;
  value: string;
  onChange: (value: string) => void;
}

function RequiredTextField({ required, value, onChange }: RequiredTextFieldProps): ReactNode {
  const { t } = useI18n();
  const hintId = useId();
  return (
    <div className="mt-3 space-y-1.5">
      <p id={hintId} className="text-xs leading-5 text-muted">
        {t('common.confirm.typePrefix')}{' '}
        <span className="font-mono font-semibold text-text">{required}</span>{' '}
        {t('common.confirm.typeSuffix')}
      </p>
      <Input
        value={value}
        onChange={(event) => {
          onChange(event.target.value);
        }}
        aria-label={t('common.confirm.typeAria', { value: required })}
        aria-describedby={hintId}
        autoComplete="off"
        spellCheck={false}
      />
    </div>
  );
}

/** Two-button confirmation used before every destructive console action. */
export function ConfirmDialog({
  open,
  title,
  description,
  confirmLabel,
  cancelLabel,
  destructive = false,
  busy = false,
  error = null,
  requireText,
  isConfirmDisabled = false,
  onConfirm,
  onCancel,
}: ConfirmDialogProps): ReactNode {
  const { t } = useI18n();
  const [typed, setTyped] = useState('');
  const matches = isConfirmTextMatch(typed, requireText);
  // A guard phrase typed for one confirmation must not carry over to the next.
  useEffect(() => {
    if (!open) setTyped('');
  }, [open]);
  return (
    <Modal
      open={open}
      onClose={onCancel}
      title={title}
      size="sm"
      busy={busy}
      error={error}
      footer={
        <>
          <Button variant="secondary" size="sm" onClick={onCancel} disabled={busy}>
            {cancelLabel ?? t('common.actions.cancel')}
          </Button>
          <Button
            variant={destructive ? 'danger' : 'primary'}
            size="sm"
            onClick={onConfirm}
            loading={busy}
            disabled={!matches || isConfirmDisabled}
            loadingLabel={t('common.state.working')}
          >
            {confirmLabel ?? t('common.actions.confirm')}
          </Button>
        </>
      }
    >
      <div className="text-sm leading-6 text-muted">{description}</div>
      {requireText !== undefined ? (
        <RequiredTextField required={requireText} value={typed} onChange={setTyped} />
      ) : null}
    </Modal>
  );
}

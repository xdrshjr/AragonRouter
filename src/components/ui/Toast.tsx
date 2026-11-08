'use client';

import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from 'react';
import { CheckCircle2, Info, TriangleAlert, X, XCircle } from 'lucide-react';
import { cn } from '@/components/ui/cn';
import type { ToastTone } from '@/components/console/types';
import { useI18n } from '@/i18n/LocaleProvider';

/** A button inside a toast (e.g. Undo). It never takes focus from what the user is doing. */
export interface ToastAction {
  label: string;
  onAction: () => void;
}

export interface ToastInput {
  /** Short headline, e.g. "Key created". */
  title: string;
  /** Optional detail line (server messages are already truncated by the API client). */
  description?: string;
  tone?: ToastTone;
  /** Milliseconds before auto-dismiss; `0` keeps the toast until dismissed. */
  durationMs?: number;
  action?: ToastAction;
}

interface ToastRecord extends Required<Omit<ToastInput, 'description' | 'action'>> {
  id: number;
  description?: string;
  action?: ToastAction;
}

interface ToastApi {
  push: (toast: ToastInput) => number;
  dismiss: (id: number) => void;
}

const ToastContext = createContext<ToastApi | null>(null);

const DEFAULT_DURATION_MS = 5000;
const MAX_VISIBLE = 4;

const TONE_STYLES: Record<ToastTone, string> = {
  success: 'border-brand/50',
  danger: 'border-danger/50',
  warning: 'border-warning/50',
  info: 'border-info/50',
};

const TONE_ICON: Record<ToastTone, ReactNode> = {
  success: <CheckCircle2 size={16} className="text-brand" aria-hidden="true" />,
  danger: <XCircle size={16} className="text-danger" aria-hidden="true" />,
  warning: <TriangleAlert size={16} className="text-warning" aria-hidden="true" />,
  info: <Info size={16} className="text-info" aria-hidden="true" />,
};

/**
 * Toast host. Mounted once by the console shell, so any page can report the
 * outcome of a mutation without owning layout space for it.
 *
 * Toasts are announced through `aria-live`: errors use `assertive`, everything
 * else `polite`.
 */
export function ToastProvider({ children }: { children: ReactNode }): ReactNode {
  const { t } = useI18n();
  const [toasts, setToasts] = useState<ToastRecord[]>([]);
  const nextId = useRef(1);

  const dismiss = useCallback((id: number) => {
    setToasts((current) => current.filter((toast) => toast.id !== id));
  }, []);

  const push = useCallback(
    (input: ToastInput) => {
      const id = nextId.current;
      nextId.current += 1;
      const record: ToastRecord = {
        id,
        title: input.title,
        description: input.description,
        tone: input.tone ?? 'info',
        durationMs: input.durationMs ?? DEFAULT_DURATION_MS,
        action: input.action,
      };
      setToasts((current) => {
        const next = [...current, record];
        // Keep the newest; an operator does not need a wall of history.
        return next.length > MAX_VISIBLE ? next.slice(next.length - MAX_VISIBLE) : next;
      });
      return id;
    },
    [],
  );

  const api = useMemo<ToastApi>(() => ({ push, dismiss }), [push, dismiss]);

  return (
    <ToastContext.Provider value={api}>
      {children}
      <div
        className="pointer-events-none fixed bottom-4 right-4 z-[60] flex w-[min(92vw,360px)] flex-col gap-2"
        role="region"
        aria-label={t('common.a11y.notifications')}
      >
        {toasts.map((toast) => (
          <ToastItem key={toast.id} toast={toast} onDismiss={dismiss} />
        ))}
      </div>
    </ToastContext.Provider>
  );
}

interface ToastItemProps {
  toast: ToastRecord;
  onDismiss: (id: number) => void;
}

/**
 * Auto-dismiss countdown that holds still while the pointer or keyboard focus is on the
 * toast: a message with a button (Undo) must not vanish under the cursor.
 */
function useDismissTimer(toast: ToastRecord, onDismiss: (id: number) => void) {
  const [paused, setPaused] = useState(false);
  const { id, durationMs } = toast;
  useEffect(() => {
    if (durationMs <= 0 || paused) return;
    const timer = setTimeout(() => {
      onDismiss(id);
    }, durationMs);
    return () => {
      clearTimeout(timer);
    };
  }, [id, durationMs, paused, onDismiss]);
  return {
    onMouseEnter: () => {
      setPaused(true);
    },
    onMouseLeave: () => {
      setPaused(false);
    },
    onFocus: () => {
      setPaused(true);
    },
    onBlur: () => {
      setPaused(false);
    },
  };
}

function ToastItem({ toast, onDismiss }: ToastItemProps): ReactNode {
  const { t } = useI18n();
  const hold = useDismissTimer(toast, onDismiss);
  const { action } = toast;
  return (
    <div
      role={toast.tone === 'danger' ? 'alert' : 'status'}
      aria-live={toast.tone === 'danger' ? 'assertive' : 'polite'}
      {...hold}
      className={cn(
        'pointer-events-auto flex items-start gap-2 rounded-card border bg-surface px-3 py-2.5 shadow-pop motion-safe:animate-slide-in-right',
        TONE_STYLES[toast.tone],
      )}
    >
      <span className="mt-0.5 shrink-0">{TONE_ICON[toast.tone]}</span>
      <div className="min-w-0 flex-1">
        <p className="text-sm font-medium leading-5 text-text">{toast.title}</p>
        {toast.description ? (
          <p className="mt-0.5 break-words text-xs leading-5 text-muted">{toast.description}</p>
        ) : null}
      </div>
      {action ? (
        <button
          type="button"
          onClick={() => {
            action.onAction();
            onDismiss(toast.id);
          }}
          className="shrink-0 rounded px-2 py-1 text-xs font-semibold text-brand transition-colors hover:bg-surface-2 focus-visible:outline focus-visible:outline-2 focus-visible:outline-brand"
        >
          {action.label}
        </button>
      ) : null}
      <button
        type="button"
        onClick={() => {
          onDismiss(toast.id);
        }}
        aria-label={t('common.a11y.dismissNotification')}
        className="-mr-1 -mt-1 rounded p-1 text-muted transition-colors hover:bg-surface-2 hover:text-text focus-visible:outline focus-visible:outline-2 focus-visible:outline-brand"
      >
        <X size={14} aria-hidden="true" />
      </button>
    </div>
  );
}

/**
 * Access the toast API. Returns a no-op implementation when no provider is
 * mounted, so a component can be rendered (or unit-rendered) in isolation.
 */
export function useToast(): ToastApi {
  const context = useContext(ToastContext);
  if (context) return context;
  return {
    push: () => 0,
    dismiss: () => {
      /* no provider mounted */
    },
  };
}

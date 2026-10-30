'use client';

import {
  useEffect,
  useId,
  useRef,
  useState,
  type KeyboardEvent,
  type ReactNode,
  type RefObject,
} from 'react';
import { ChevronDown, FlaskConical } from 'lucide-react';
import { Button } from '@/components/ui/Button';
import { cn } from '@/components/ui/cn';
import { TEST_MODE_HINTS, TEST_MODE_LABELS } from '@/components/console/credential-copy';
import {
  TEST_CONCURRENCY_OPTIONS,
  type QueueMode,
} from '@/components/console/credential-test-queue';

export interface TestModeMenuProps {
  /** Button text: `Test all` or `Test selected`. */
  label: string;
  onRun: (mode: QueueMode) => void;
  concurrency: number;
  onConcurrencyChange: (value: number) => void;
  disabled?: boolean;
  loading?: boolean;
  align?: 'left' | 'right';
}

const MODES: readonly QueueMode[] = ['sequential', 'parallel'];

const ITEM_CLASS = cn(
  'block w-full rounded px-2.5 py-2 text-left transition-colors duration-100',
  'hover:bg-surface-2 focus-visible:bg-surface-2 focus-visible:outline-none',
);

interface MenuBehavior {
  rootRef: RefObject<HTMLDivElement | null>;
  buttonRef: RefObject<HTMLButtonElement | null>;
  open: boolean;
  setOpen: (open: boolean) => void;
  onKeyDown: (event: KeyboardEvent<HTMLDivElement>) => void;
}

/**
 * Disclosure-menu behaviour: focus the first item on open, close on Escape (returning
 * focus to the button) or on a press outside, and walk the items with the arrow keys.
 */
function useMenuBehavior(): MenuBehavior {
  const [open, setOpen] = useState(false);
  const rootRef = useRef<HTMLDivElement | null>(null);
  const buttonRef = useRef<HTMLButtonElement | null>(null);

  useEffect(() => {
    if (!open) return;
    rootRef.current?.querySelector<HTMLElement>('[role="menuitem"]')?.focus();
    function onPointerDown(event: MouseEvent): void {
      if (event.target instanceof Node && !rootRef.current?.contains(event.target)) setOpen(false);
    }
    document.addEventListener('mousedown', onPointerDown);
    return () => {
      document.removeEventListener('mousedown', onPointerDown);
    };
  }, [open]);

  function onKeyDown(event: KeyboardEvent<HTMLDivElement>): void {
    if (event.key === 'Escape') {
      event.stopPropagation();
      setOpen(false);
      buttonRef.current?.focus();
      return;
    }
    if (event.key !== 'ArrowDown' && event.key !== 'ArrowUp') return;
    event.preventDefault();
    const items = Array.from(
      rootRef.current?.querySelectorAll<HTMLElement>('[role="menuitem"]') ?? [],
    );
    const index = items.findIndex((item) => item === document.activeElement);
    const step = event.key === 'ArrowDown' ? 1 : -1;
    items[(index + step + items.length) % items.length]?.focus();
  }

  return { rootRef, buttonRef, open, setOpen, onKeyDown };
}

interface ConcurrencyPickerProps {
  value: number;
  onChange: (value: number) => void;
}

/** 3 / 5 / 10 requests at a time; only meaningful for "All at once". */
function ConcurrencyPicker({ value, onChange }: ConcurrencyPickerProps): ReactNode {
  return (
    <div
      role="group"
      aria-label="Requests at a time"
      className="border-t border-border px-2.5 pb-1.5 pt-2"
    >
      <p className="text-[11px] leading-4 text-muted">Requests at a time for “All at once”</p>
      <div className="mt-1.5 flex gap-1">
        {TEST_CONCURRENCY_OPTIONS.map((option) => (
          <button
            key={option}
            type="button"
            aria-pressed={value === option}
            onClick={() => {
              onChange(option);
            }}
            className={cn(
              'tabular h-7 min-w-9 rounded border px-2 text-xs font-medium transition-colors',
              'focus-visible:outline focus-visible:outline-2 focus-visible:outline-brand',
              value === option
                ? 'border-brand/50 bg-[color:var(--brand-soft)] text-text'
                : 'border-border-strong text-muted hover:text-text',
            )}
          >
            {option}
          </button>
        ))}
      </div>
    </div>
  );
}

/**
 * "Test ▾": pick how a batch runs, one by one or all at once.
 *
 * A disclosure menu (`aria-haspopup`, `role="menu"`). The parallel degree is chosen in the
 * same panel because it only matters for "All at once"; the scheduler caps it at 10
 * whatever is passed.
 */
export function TestModeMenu(props: TestModeMenuProps): ReactNode {
  const { label, align = 'left' } = props;
  const menu = useMenuBehavior();
  const menuId = useId();
  return (
    <div ref={menu.rootRef} className="relative" onKeyDown={menu.onKeyDown}>
      <Button
        ref={menu.buttonRef}
        variant="secondary"
        size="sm"
        disabled={props.disabled}
        loading={props.loading}
        loadingLabel="Testing"
        aria-haspopup="menu"
        aria-expanded={menu.open}
        aria-controls={menu.open ? menuId : undefined}
        onClick={() => {
          menu.setOpen(!menu.open);
        }}
        leftIcon={<FlaskConical size={13} aria-hidden="true" />}
        rightIcon={<ChevronDown size={13} aria-hidden="true" />}
      >
        {label}
      </Button>
      {menu.open ? (
        <div
          id={menuId}
          role="menu"
          aria-label={label}
          className={cn(
            'absolute z-30 mt-1 w-72 rounded-card border border-border bg-surface p-1 shadow-pop',
            align === 'right' ? 'right-0' : 'left-0',
          )}
        >
          {MODES.map((mode) => (
            <button
              key={mode}
              type="button"
              role="menuitem"
              className={ITEM_CLASS}
              onClick={() => {
                menu.setOpen(false);
                props.onRun(mode);
              }}
            >
              <span className="block text-xs font-medium leading-4 text-text">
                {TEST_MODE_LABELS[mode]}
              </span>
              <span className="mt-0.5 block text-[11px] leading-4 text-muted">
                {TEST_MODE_HINTS[mode]}
              </span>
            </button>
          ))}
          <ConcurrencyPicker value={props.concurrency} onChange={props.onConcurrencyChange} />
        </div>
      ) : null}
    </div>
  );
}

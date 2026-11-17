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
import { useI18n } from '@/i18n/LocaleProvider';

export interface TestMenuProps {
  /** Accessible name of the trigger (names the upstream). */
  label: string;
  disabled?: boolean;
  onProbe: () => void;
  onLive: () => void;
}

const ITEM_CLASS =
  'block w-full rounded px-2.5 py-1.5 text-left text-xs text-text hover:bg-surface-2 ' +
  'focus-visible:bg-surface-2 focus-visible:outline-none';

// Left-aligned: the trigger is the first button of the card's action row, so a panel hung from
// its right edge would reach 130 px beyond the card on the left.
const MENU_CLASS =
  'absolute left-0 z-20 mt-1 w-60 rounded-md border border-border bg-surface p-1 shadow-pop';

function items(root: RefObject<HTMLDivElement | null>): HTMLButtonElement[] {
  return Array.from(root.current?.querySelectorAll<HTMLButtonElement>('[role="menuitem"]') ?? []);
}

/**
 * Open / close state of a small menu: an outside click closes it, the first item takes focus
 * on opening, Escape closes it and returns focus to the trigger, and Up / Down move between
 * the items.
 */
function useMenu(rootRef: RefObject<HTMLDivElement | null>) {
  const [isOpen, setIsOpen] = useState(false);

  function focusTrigger(): void {
    rootRef.current?.querySelector<HTMLButtonElement>('[aria-haspopup]')?.focus();
  }

  useEffect(() => {
    if (!isOpen) return;
    items(rootRef)[0]?.focus();
    function onPointerDown(event: PointerEvent): void {
      if (!rootRef.current?.contains(event.target as Node)) setIsOpen(false);
    }
    document.addEventListener('pointerdown', onPointerDown);
    return () => {
      document.removeEventListener('pointerdown', onPointerDown);
    };
  }, [isOpen, rootRef]);

  function handleKeyDown(event: KeyboardEvent<HTMLDivElement>): void {
    if (!isOpen) return;
    if (event.key === 'Escape') {
      event.stopPropagation();
      setIsOpen(false);
      focusTrigger();
      return;
    }
    if (event.key !== 'ArrowDown' && event.key !== 'ArrowUp') return;
    event.preventDefault();
    const entries = items(rootRef);
    const at = entries.findIndex((item) => item === document.activeElement);
    const step = event.key === 'ArrowDown' ? 1 : -1;
    entries[(at + step + entries.length) % entries.length]?.focus();
  }

  return { isOpen, setIsOpen, focusTrigger, handleKeyDown };
}

/**
 * The "Test" drop-down of an upstream card: the free probe, or the live test that runs a real
 * sample. A small disclosure menu (`aria-haspopup`, Escape closes and returns focus, Up / Down
 * move between the two items) rather than a native `<select>`, because each item is an action.
 */
export function TestMenu({ label, disabled = false, onProbe, onLive }: TestMenuProps): ReactNode {
  const { t } = useI18n();
  const menuId = useId();
  const rootRef = useRef<HTMLDivElement | null>(null);
  const menu = useMenu(rootRef);
  // The item that was clicked is about to unmount; the dialog the action opens restores focus
  // to whatever was focused when it opened, so the trigger must hold it by then (RW-11 4).
  const choose = (action: () => void): void => {
    menu.setIsOpen(false);
    menu.focusTrigger();
    action();
  };
  return (
    <div ref={rootRef} className="relative inline-block" onKeyDown={menu.handleKeyDown}>
      <Button
        size="sm"
        variant="secondary"
        disabled={disabled}
        aria-haspopup="menu"
        aria-expanded={menu.isOpen}
        aria-controls={menu.isOpen ? menuId : undefined}
        aria-label={t('capability.provider.testMenu', { name: label })}
        leftIcon={<FlaskConical size={12} aria-hidden="true" />}
        rightIcon={<ChevronDown size={12} aria-hidden="true" />}
        onClick={() => {
          menu.setIsOpen((current) => !current);
        }}
      >
        {t('capability.provider.test')}
      </Button>
      {menu.isOpen ? (
        <div id={menuId} role="menu" className={MENU_CLASS}>
          <button
            type="button"
            role="menuitem"
            className={ITEM_CLASS}
            onClick={() => {
              choose(onProbe);
            }}
          >
            <span className="block font-medium">{t('capability.provider.testProbe')}</span>
            <span className="block text-[11px] leading-4 text-muted">
              {t('capability.provider.testProbeHint')}
            </span>
          </button>
          <button
            type="button"
            role="menuitem"
            className={ITEM_CLASS}
            onClick={() => {
              choose(onLive);
            }}
          >
            <span className="block font-medium">{t('capability.provider.testLive')}</span>
            <span className="block text-[11px] leading-4 text-muted">
              {t('capability.provider.testLiveHint')}
            </span>
          </button>
        </div>
      ) : null}
    </div>
  );
}

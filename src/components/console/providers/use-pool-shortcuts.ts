'use client';

import { useCallback, useEffect, useRef, useState, type RefObject } from 'react';

/**
 * Keyboard shortcuts of the key workbench: `/` focuses the search, `Esc` clears the
 * selection, `?` shows the list. They only speed things up - every action is reachable
 * without them - and (WCAG 2.1.4) they can be turned off.
 */

export const SHORTCUTS_STORAGE_KEY = 'aragon.pool.shortcuts';

export type ShortcutAction = 'focus-search' | 'clear-selection' | 'show-help';

export interface ShortcutTarget {
  tagName?: string;
  isContentEditable?: boolean;
  /** True when the element is inside a dialog / drawer. */
  insideDialog?: boolean;
}

const EDITABLE_TAGS: ReadonlySet<string> = new Set(['INPUT', 'TEXTAREA', 'SELECT']);

/** Typing in a field, or anywhere in an overlay, must never trigger a shortcut. */
export function isShortcutBlocked(target: ShortcutTarget | null): boolean {
  if (target === null) return false;
  if (target.insideDialog) return true;
  if (target.isContentEditable) return true;
  return target.tagName !== undefined && EDITABLE_TAGS.has(target.tagName.toUpperCase());
}

export interface ShortcutKeyEvent {
  key: string;
  ctrlKey: boolean;
  metaKey: boolean;
  altKey: boolean;
}

/** The action a key press asks for, or `null`. Modified keys are never shortcuts. */
export function shortcutFor(
  event: ShortcutKeyEvent,
  target: ShortcutTarget | null,
): ShortcutAction | null {
  if (event.ctrlKey || event.metaKey || event.altKey) return null;
  if (isShortcutBlocked(target)) return null;
  if (event.key === '/') return 'focus-search';
  if (event.key === 'Escape') return 'clear-selection';
  if (event.key === '?') return 'show-help';
  return null;
}

export function readShortcutsEnabled(storage: Pick<Storage, 'getItem'> | null): boolean {
  try {
    return storage?.getItem(SHORTCUTS_STORAGE_KEY) !== 'off';
  } catch {
    return true;
  }
}

function browserStorage(): Storage | null {
  try {
    return typeof window === 'undefined' ? null : window.localStorage;
  } catch {
    return null;
  }
}

export interface ShortcutControls {
  enabled: boolean;
  setEnabled: (enabled: boolean) => void;
  helpOpen: boolean;
  closeHelp: () => void;
  openHelp: () => void;
}

export interface ShortcutHandlers {
  onFocusSearch: () => void;
  onClearSelection: () => void;
}

function describeTarget(target: EventTarget | null): ShortcutTarget | null {
  if (!(target instanceof HTMLElement)) return null;
  return {
    tagName: target.tagName,
    isContentEditable: target.isContentEditable,
    insideDialog: target.closest('[role="dialog"]') !== null,
  };
}

/** True when the key press belongs to the workbench (or to the bare page). */
function belongsTo(root: HTMLElement | null, target: EventTarget | null): boolean {
  if (root === null) return false;
  if (!(target instanceof Node)) return true;
  return target === document.body || root.contains(target);
}

/**
 * Wire the shortcuts to the document while the workbench is mounted. A key press counts
 * only when focus is on the page itself or inside `rootRef`, not in a field, and not in
 * an open dialog or drawer; `Esc` is left alone when there is nothing to clear.
 */
export function usePoolShortcuts(
  rootRef: RefObject<HTMLElement | null>,
  handlers: ShortcutHandlers,
  hasSelection: boolean,
): ShortcutControls {
  const [enabled, setEnabledState] = useState(true);
  const [helpOpen, setHelpOpen] = useState(false);
  const latest = useRef({ handlers, hasSelection });
  latest.current = { handlers, hasSelection };

  // Read the stored choice after mount: the server render cannot see localStorage.
  useEffect(() => {
    setEnabledState(readShortcutsEnabled(browserStorage()));
  }, []);

  useEffect(() => {
    if (!enabled) return;
    const onKeyDown = (event: KeyboardEvent): void => {
      if (!belongsTo(rootRef.current, event.target)) return;
      const action = shortcutFor(event, describeTarget(event.target));
      if (action === null) return;
      if (action === 'clear-selection' && !latest.current.hasSelection) return;
      event.preventDefault();
      if (action === 'focus-search') latest.current.handlers.onFocusSearch();
      else if (action === 'clear-selection') latest.current.handlers.onClearSelection();
      else setHelpOpen(true);
    };
    document.addEventListener('keydown', onKeyDown);
    return () => {
      document.removeEventListener('keydown', onKeyDown);
    };
  }, [enabled, rootRef]);

  const setEnabled = useCallback((next: boolean) => {
    setEnabledState(next);
    try {
      browserStorage()?.setItem(SHORTCUTS_STORAGE_KEY, next ? 'on' : 'off');
    } catch {
      // Private mode or blocked storage: the choice lasts for this page only.
    }
  }, []);

  return {
    enabled,
    setEnabled,
    helpOpen,
    openHelp: useCallback(() => {
      setHelpOpen(true);
    }, []),
    closeHelp: useCallback(() => {
      setHelpOpen(false);
    }, []),
  };
}

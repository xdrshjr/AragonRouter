'use client';

import { useEffect, useRef, type RefObject } from 'react';

const FOCUSABLE = [
  'a[href]',
  'button:not([disabled])',
  'textarea:not([disabled])',
  'input:not([disabled])',
  'select:not([disabled])',
  '[tabindex]:not([tabindex="-1"])',
].join(',');

interface OpenPanel {
  panelRef: RefObject<HTMLElement | null>;
  /** Position in the order the panels were opened; the highest is on top. */
  order: number;
}

/**
 * The panels that are open right now, oldest first. Only the last one answers the keyboard:
 * with a modal opened on top of a drawer, Escape closes the modal alone and Tab stays trapped
 * in the modal instead of being pulled into the drawer underneath.
 */
const OPEN_PANELS: OpenPanel[] = [];

let lastOrder = 0;

/**
 * The next position in the opening order. A panel takes it while it *renders*: React runs
 * the effects of children before those of their parents, so a modal that is open from the
 * first frame inside a drawer would otherwise register first and sit under its own drawer.
 */
export function nextDialogOrder(): number {
  lastOrder += 1;
  return lastOrder;
}

/**
 * Put a panel into the stack, at the place its `order` gives it (by default: on top). Call
 * the returned function when it closes.
 */
export function registerDialogPanel(
  panelRef: RefObject<HTMLElement | null>,
  order: number = nextDialogOrder(),
): () => void {
  const entry: OpenPanel = { panelRef, order };
  let at = OPEN_PANELS.length;
  while (at > 0 && (OPEN_PANELS[at - 1]?.order ?? 0) > order) at -= 1;
  OPEN_PANELS.splice(at, 0, entry);
  return () => {
    const index = OPEN_PANELS.indexOf(entry);
    if (index >= 0) OPEN_PANELS.splice(index, 1);
  };
}

/** The Escape key events a panel has already answered. */
const ESCAPES_HANDLED = new WeakSet<object>();

/** True when this panel is the newest open one (also true for the only one). */
export function isTopmostDialogPanel(panelRef: RefObject<HTMLElement | null>): boolean {
  return OPEN_PANELS[OPEN_PANELS.length - 1]?.panelRef === panelRef;
}

/** The one property the page lock writes; a body in the browser, a plain object in a test. */
export interface ScrollLockTarget {
  style: { overflow: string };
}

let scrollLockHolders = 0;
let scrollLockRestoreTo = '';

/**
 * Stop the page behind the open panels from scrolling; call the returned function to let go.
 *
 * Counted, not saved per panel: when a drawer and a modal over it unmount in the same commit,
 * React runs the parent's cleanup first, so a per-panel "restore what I found" would put back
 * the `hidden` the other panel had captured and leave the page stuck. The original value is
 * restored only when the last holder lets go, whatever order they leave in.
 */
export function lockPageScroll(target: ScrollLockTarget): () => void {
  if (scrollLockHolders === 0) scrollLockRestoreTo = target.style.overflow;
  scrollLockHolders += 1;
  target.style.overflow = 'hidden';
  let isReleased = false;
  return () => {
    if (isReleased) return;
    isReleased = true;
    scrollLockHolders -= 1;
    if (scrollLockHolders === 0) target.style.overflow = scrollLockRestoreTo;
  };
}

/**
 * The keyboard rules of one panel: Escape asks to close, Tab and Shift+Tab stay inside it.
 * A panel that is not the topmost one ignores the key altogether.
 */
export function handleDialogKeyDown(
  event: KeyboardEvent,
  panel: HTMLElement | null,
  requestClose: () => void,
  isTopmost: boolean,
): void {
  if (!isTopmost) return;
  if (event.key === 'Escape') {
    // Every open panel listens on the document. Closing the modal re-renders before the
    // next listener runs, which then finds the drawer under it topmost: the one key press
    // would close both. An event is acted on once.
    if (ESCAPES_HANDLED.has(event)) return;
    ESCAPES_HANDLED.add(event);
    event.preventDefault();
    requestClose();
    return;
  }
  if (event.key !== 'Tab' || !panel) return;
  trapTab(event, panel);
}

/**
 * The behaviour every overlay panel shares, so a modal and a drawer cannot drift apart:
 * focus moves into the panel on open and returns to the element that opened it, Escape
 * closes, Tab cycles inside the panel, and the page behind does not scroll.
 *
 * `requestClose` is the caller's gate (a busy panel refuses to close).
 */
export function useDialogBehavior(
  open: boolean,
  panelRef: RefObject<HTMLElement | null>,
  requestClose: () => void,
): void {
  const previouslyFocused = useRef<HTMLElement | null>(null);
  const openedAt = useRef(0);
  if (!open) openedAt.current = 0;
  else if (openedAt.current === 0) openedAt.current = nextDialogOrder();

  // Join the stack of open panels once per opening (not on every re-render of the callbacks).
  useEffect(() => {
    if (!open) return;
    return registerDialogPanel(panelRef, openedAt.current);
  }, [open, panelRef]);

  // Move focus in on open, restore it on close. A panel that opened with another one on top
  // of it (a drawer whose modal was open from the first frame) leaves the focus where it is.
  useEffect(() => {
    if (!open) return;
    previouslyFocused.current =
      document.activeElement instanceof HTMLElement ? document.activeElement : null;
    if (!isTopmostDialogPanel(panelRef)) return;
    const panel = panelRef.current;
    const first = panel?.querySelector<HTMLElement>(FOCUSABLE);
    (first ?? panel)?.focus();
    return () => {
      previouslyFocused.current?.focus?.();
    };
  }, [open, panelRef]);

  // Lock page scrolling while the panel is open.
  useEffect(() => {
    if (!open) return;
    return lockPageScroll(document.body);
  }, [open]);

  // Escape to close, Tab to cycle inside the panel.
  useEffect(() => {
    if (!open) return;
    function onKeyDown(event: KeyboardEvent): void {
      handleDialogKeyDown(event, panelRef.current, requestClose, isTopmostDialogPanel(panelRef));
    }
    document.addEventListener('keydown', onKeyDown, true);
    return () => {
      document.removeEventListener('keydown', onKeyDown, true);
    };
  }, [open, panelRef, requestClose]);
}

/** Keep Tab / Shift+Tab inside `panel`. */
function trapTab(event: KeyboardEvent, panel: HTMLElement): void {
  const focusable = Array.from(panel.querySelectorAll<HTMLElement>(FOCUSABLE)).filter(
    (element) => element.offsetParent !== null || element === document.activeElement,
  );
  if (focusable.length === 0) {
    event.preventDefault();
    panel.focus();
    return;
  }
  const first = focusable[0];
  const last = focusable[focusable.length - 1];
  if (!first || !last) return;
  const active = document.activeElement;
  if (event.shiftKey && (active === first || !panel.contains(active))) {
    event.preventDefault();
    last.focus();
  } else if (!event.shiftKey && (active === last || !panel.contains(active))) {
    event.preventDefault();
    first.focus();
  }
}

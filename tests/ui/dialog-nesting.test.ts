/**
 * A modal opened on top of a drawer (the capability console's credential dialogs over the
 * upstream drawer) must be the only panel that answers the keyboard: Escape closes the modal
 * and not the drawer under it, and Shift+Tab inside the modal is not pulled into the drawer.
 *
 * The document-level listeners of every open panel all see the same key event, so the
 * decision is "am I the topmost open panel?" (`isTopmostDialogPanel`). It is exercised here
 * without a DOM: the stack and the key handler are plain functions.
 */

import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import type { RefObject } from 'react';
import { describe, expect, it, vi } from 'vitest';
import {
  handleDialogKeyDown,
  isTopmostDialogPanel,
  lockPageScroll,
  nextDialogOrder,
  registerDialogPanel,
  type ScrollLockTarget,
} from '@/components/ui/use-dialog-behavior';

const SRC = fileURLToPath(new URL('../../src/', import.meta.url));

function panelRef(): RefObject<HTMLElement | null> {
  return { current: null };
}

interface FakeKey {
  event: KeyboardEvent;
  preventDefault: ReturnType<typeof vi.fn>;
}

function key(name: string, shiftKey = false): FakeKey {
  const preventDefault = vi.fn();
  return { event: { key: name, shiftKey, preventDefault } as unknown as KeyboardEvent, preventDefault };
}

describe('the stack of open panels', () => {
  it('treats a lone panel as the topmost one (behaviour with one dialog is unchanged)', () => {
    const only = panelRef();
    const leave = registerDialogPanel(only);
    expect(isTopmostDialogPanel(only)).toBe(true);
    leave();
    expect(isTopmostDialogPanel(only)).toBe(false);
  });

  it('makes the newest panel the topmost, and hands back to the one below when it closes', () => {
    const drawer = panelRef();
    const modal = panelRef();
    const leaveDrawer = registerDialogPanel(drawer);
    const leaveModal = registerDialogPanel(modal);
    expect(isTopmostDialogPanel(modal)).toBe(true);
    expect(isTopmostDialogPanel(drawer)).toBe(false);
    leaveModal();
    expect(isTopmostDialogPanel(drawer)).toBe(true);
    leaveDrawer();
  });

  it('puts a modal that was open from the first frame above its own drawer', () => {
    // React runs the effects of a child before its parent's, so the modal registers first;
    // the order the panels rendered in (the drawer first) decides who is on top.
    const drawer = panelRef();
    const modal = panelRef();
    const drawerOrder = nextDialogOrder();
    const modalOrder = nextDialogOrder();
    const leaveModal = registerDialogPanel(modal, modalOrder);
    const leaveDrawer = registerDialogPanel(drawer, drawerOrder);
    expect(isTopmostDialogPanel(modal)).toBe(true);
    expect(isTopmostDialogPanel(drawer)).toBe(false);
    leaveModal();
    expect(isTopmostDialogPanel(drawer)).toBe(true);
    leaveDrawer();
  });

  it('keeps the order when a panel below closes first or registers twice', () => {
    const first = panelRef();
    const second = panelRef();
    const leaveFirst = registerDialogPanel(first);
    const leaveSecond = registerDialogPanel(second);
    leaveFirst();
    expect(isTopmostDialogPanel(second)).toBe(true);
    leaveSecond();
    expect(isTopmostDialogPanel(second)).toBe(false);
  });
});

describe('the key handler of a panel under another', () => {
  it('ignores Escape: the drawer under a modal does not close', () => {
    const close = vi.fn();
    const escape = key('Escape');
    handleDialogKeyDown(escape.event, null, close, false);
    expect(close).not.toHaveBeenCalled();
    expect(escape.preventDefault).not.toHaveBeenCalled();
  });

  it('ignores Tab and Shift+Tab: it does not pull focus into itself', () => {
    const close = vi.fn();
    const panel = { querySelectorAll: vi.fn(), focus: vi.fn(), contains: vi.fn() } as unknown as HTMLElement;
    for (const event of [key('Tab'), key('Tab', true)]) {
      handleDialogKeyDown(event.event, panel, close, false);
      expect(event.preventDefault).not.toHaveBeenCalled();
    }
    expect((panel as unknown as { querySelectorAll: ReturnType<typeof vi.fn> }).querySelectorAll).not
      .toHaveBeenCalled();
    expect(close).not.toHaveBeenCalled();
  });

  it('closes only one panel per Escape even when the modal leaves the stack mid-event', () => {
    // In a browser React re-renders between two listeners of one key press, so by the time
    // the drawer's listener runs the modal is gone and the drawer reads as topmost.
    const closeModal = vi.fn();
    const closeDrawer = vi.fn();
    const escape = key('Escape');

    handleDialogKeyDown(escape.event, null, closeModal, true);
    handleDialogKeyDown(escape.event, null, closeDrawer, true);

    expect(closeModal).toHaveBeenCalledTimes(1);
    expect(closeDrawer).not.toHaveBeenCalled();
  });

  it('answers the next Escape key press again (the guard is per event, not per panel)', () => {
    const close = vi.fn();

    handleDialogKeyDown(key('Escape').event, null, close, true);
    handleDialogKeyDown(key('Escape').event, null, close, true);

    expect(close).toHaveBeenCalledTimes(2);
  });

  it('still closes the topmost panel on Escape, exactly as before', () => {
    const close = vi.fn();
    const escape = key('Escape');
    handleDialogKeyDown(escape.event, null, close, true);
    expect(close).toHaveBeenCalledTimes(1);
    expect(escape.preventDefault).toHaveBeenCalledTimes(1);
  });

  it('leaves other keys alone for any panel', () => {
    const close = vi.fn();
    const other = key('a');
    handleDialogKeyDown(other.event, null, close, true);
    expect(close).not.toHaveBeenCalled();
    expect(other.preventDefault).not.toHaveBeenCalled();
  });
});

describe('the page scroll lock under nested panels', () => {
  function page(overflow = ''): ScrollLockTarget {
    return { style: { overflow } };
  }

  it('locks while a panel is open and puts back what it found', () => {
    const body = page('auto');
    const release = lockPageScroll(body);
    expect(body.style.overflow).toBe('hidden');
    release();
    expect(body.style.overflow).toBe('auto');
  });

  it('stays locked until the last panel lets go, in either order', () => {
    const body = page();
    const releaseDrawer = lockPageScroll(body);
    const releaseModal = lockPageScroll(body);
    releaseModal();
    expect(body.style.overflow).toBe('hidden');
    releaseDrawer();
    expect(body.style.overflow).toBe('');
  });

  it('is not left stuck when the drawer under a modal unmounts first (React cleans parents first)', () => {
    const body = page();
    const releaseDrawer = lockPageScroll(body);
    const releaseModal = lockPageScroll(body);
    releaseDrawer();
    expect(body.style.overflow).toBe('hidden');
    releaseModal();
    expect(body.style.overflow).toBe('');
  });

  it('counts a release once, so a repeated cleanup cannot unlock a panel that is still open', () => {
    const body = page();
    const releaseDrawer = lockPageScroll(body);
    const releaseModal = lockPageScroll(body);
    releaseModal();
    releaseModal();
    expect(body.style.overflow).toBe('hidden');
    releaseDrawer();
    expect(body.style.overflow).toBe('');
  });
});

describe('wiring', () => {
  const hook = readFileSync(join(SRC, 'components/ui/use-dialog-behavior.ts'), 'utf8');

  it('registers a panel once per opening, not once per change of its close callback', () => {
    expect(hook).toMatch(
      /registerDialogPanel\(panelRef, openedAt\.current\);\s*\}, \[open, panelRef\]\)/,
    );
  });

  it('takes its place in the stack while rendering, so a parent sits under its children', () => {
    expect(hook).toContain('openedAt.current = nextDialogOrder()');
  });

  it('asks the stack on every key press', () => {
    expect(hook).toContain('isTopmostDialogPanel(panelRef)');
  });

  it('is the hook both overlays use, so a drawer and a modal share one stack', () => {
    expect(readFileSync(join(SRC, 'components/ui/Modal.tsx'), 'utf8')).toContain('useDialogBehavior(');
    expect(readFileSync(join(SRC, 'components/ui/Drawer.tsx'), 'utf8')).toContain('useDialogBehavior(');
  });
});

describe('paint order of a modal opened over a drawer', () => {
  const zOf = (file: string): number => {
    const source = readFileSync(join(SRC, file), 'utf8');
    const root = /createPortal\(\s*<div className="fixed inset-0 (z-(?:\[(\d+)\]|(\d+)))/.exec(source);
    expect(root, `${file} must open its portal with a z-index`).not.toBeNull();
    return Number(root?.[2] ?? root?.[3]);
  };

  it('paints the modal above the drawer even when it was mounted first', () => {
    // Both portals are `fixed inset-0`, so with one z-index the later DOM node wins. A modal
    // that opens together with its drawer (the "add the first key" dialog after creating an
    // upstream) mounts first and was drawn *behind* the drawer, while holding the focus.
    expect(zOf('components/ui/Modal.tsx')).toBeGreaterThan(zOf('components/ui/Drawer.tsx'));
  });

  it('keeps toasts above a modal, so a failure raised by the dialog stays readable', () => {
    const toast = /fixed bottom-4 right-4 z-\[(\d+)\]/.exec(
      readFileSync(join(SRC, 'components/ui/Toast.tsx'), 'utf8'),
    );
    expect(Number(toast?.[1])).toBeGreaterThan(zOf('components/ui/Modal.tsx'));
  });
});

describe('Tab when the focus was lost from inside an open panel', () => {
  interface FakeFocusable {
    offsetParent: object;
    focus: ReturnType<typeof vi.fn>;
  }

  function fakePanel(): { panel: HTMLElement; first: FakeFocusable; last: FakeFocusable } {
    const first: FakeFocusable = { offsetParent: {}, focus: vi.fn() };
    const last: FakeFocusable = { offsetParent: {}, focus: vi.fn() };
    const panel = {
      querySelectorAll: () => [first, last],
      contains: () => false,
      focus: vi.fn(),
    } as unknown as HTMLElement;
    return { panel, first, last };
  }

  it('pulls a forward Tab back to the first control instead of leaving the modal', () => {
    // A button that unmounts or is disabled mid-flow (the "Add" button of the add-keys dialog
    // turns into the result view) leaves `document.activeElement` on <body>. The natural next
    // stop is then the page *behind* the modal, so a keyboard user landed on the drawer's close
    // button with the modal still open.
    vi.stubGlobal('document', { activeElement: {} });
    try {
      const { panel, first } = fakePanel();
      const tab = key('Tab');
      handleDialogKeyDown(tab.event, panel, vi.fn(), true);
      expect(tab.preventDefault).toHaveBeenCalledTimes(1);
      expect(first.focus).toHaveBeenCalledTimes(1);
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it('still lets a forward Tab move on between two controls inside the panel', () => {
    const { panel, first, last } = fakePanel();
    (panel as unknown as { contains: () => boolean }).contains = () => true;
    vi.stubGlobal('document', { activeElement: first });
    try {
      const tab = key('Tab');
      handleDialogKeyDown(tab.event, panel, vi.fn(), true);
      expect(tab.preventDefault).not.toHaveBeenCalled();
      expect(last.focus).not.toHaveBeenCalled();
    } finally {
      vi.unstubAllGlobals();
    }
  });
});

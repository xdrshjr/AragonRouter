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

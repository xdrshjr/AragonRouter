/**
 * Run a React hook for real - state, refs, effects and their cleanups - without a DOM library.
 *
 * The UI suite has no jsdom (and may not gain one), so a hook that owns state has so far been
 * testable only through the pure helpers it calls. This host mounts a null-rendering probe on a
 * stub container: React's reconciler only needs the handful of properties it reads off the
 * root node and the window, and a component that renders `null` never touches a host element.
 * Everything the hook does - `useState` updates, `useRef` persistence, effect cleanup on
 * unmount - is the real React runtime, in either its development or production build.
 *
 * Not a test file (no `.test.` in the name), so vitest does not collect it.
 */

import { createElement, type ReactElement } from 'react';
import { flushSync } from 'react-dom';
import { createRoot, type Root } from 'react-dom/client';

/** The window properties the client reconciler reads while it schedules and commits work. */
interface StubWindow {
  event: undefined;
  document: StubDocument;
  HTMLIFrameElement: new () => object;
  addEventListener: () => void;
  removeEventListener: () => void;
}

interface StubDocument {
  nodeType: 9;
  activeElement: null;
  body: null;
  defaultView: StubWindow | null;
  documentElement: object | null;
  addEventListener: () => void;
  removeEventListener: () => void;
}

const NOOP = (): void => undefined;

function buildStubWindow(): StubWindow {
  const document: StubDocument = {
    nodeType: 9,
    activeElement: null,
    body: null,
    defaultView: null,
    documentElement: null,
    addEventListener: NOOP,
    removeEventListener: NOOP,
  };
  const stub: StubWindow = {
    event: undefined,
    document,
    HTMLIFrameElement: class {},
    addEventListener: NOOP,
    removeEventListener: NOOP,
  };
  document.defaultView = stub;
  return stub;
}

function buildContainer(stub: StubWindow): Element {
  const container = {
    nodeType: 1,
    nodeName: 'DIV',
    tagName: 'DIV',
    namespaceURI: 'http://www.w3.org/1999/xhtml',
    ownerDocument: stub.document,
    addEventListener: NOOP,
    removeEventListener: NOOP,
  };
  stub.document.documentElement = container;
  return container as unknown as Element;
}

/**
 * Put the stub window in place. A state update that lands after the component unmounted still
 * reads `window.event`, so keep it installed until the file is done and call the returned
 * function from `afterAll`.
 */
export function installHeadlessDom(): () => Promise<void> {
  const holder = globalThis as unknown as { window?: unknown };
  const previous = holder.window;
  holder.window = buildStubWindow();
  return async () => {
    // React's scheduled passive commit reads window.event even after a synchronous unmount.
    await new Promise<void>((resolve) => setImmediate(resolve));
    if (previous === undefined) delete holder.window;
    else holder.window = previous;
  };
}

/** A mounted hook. */
export interface HookHost<T> {
  /** What the hook returned on its latest render. */
  readonly current: T;
  /**
   * Run `action` the way a click handler runs: state updates it makes before its first `await`
   * are rendered before this returns. Updates made later are rendered by the scheduler on the
   * event loop, so wait for them with {@link until}.
   */
  act: <R>(action: () => R) => R;
  /** Unmount, running the cleanups of its effects. Safe to call twice. */
  unmount: () => void;
}

/**
 * Mount `useHook` and render it once. Call {@link installHeadlessDom} first. `wrap` puts the
 * probe inside providers (a context the hook reads), exactly as the page would.
 */
export function renderHeadless<T>(
  useHook: () => T,
  wrap?: (probe: ReactElement) => ReactElement,
): HookHost<T> {
  const latest: { value: T | undefined; hasValue: boolean } = { value: undefined, hasValue: false };
  function Probe(): null {
    latest.value = useHook();
    latest.hasValue = true;
    return null;
  }
  const stub = (globalThis as unknown as { window?: StubWindow }).window;
  if (stub === undefined) throw new Error('hook-host: call installHeadlessDom() first');
  const root: Root = createRoot(buildContainer(stub));
  let isMounted = true;
  flushSync(() => root.render(wrap ? wrap(createElement(Probe)) : createElement(Probe)));
  return {
    get current(): T {
      if (!latest.hasValue) throw new Error('hook-host: the hook has not rendered');
      return latest.value as T;
    },
    act: <R>(action: () => R): R => {
      let result: R | undefined;
      flushSync(() => {
        result = action();
      });
      return result as R;
    },
    unmount: () => {
      if (!isMounted) return;
      isMounted = false;
      flushSync(() => root.unmount());
    },
  };
}

/**
 * Wait until `isDone()` holds, letting the event loop (React's scheduler, the stubbed network,
 * file writes) turn in between. Fails with `label` instead of hanging.
 */
export async function until(isDone: () => boolean, label: string, timeoutMs = 5000): Promise<void> {
  const deadline = Date.now() + timeoutMs;
  while (!isDone()) {
    if (Date.now() > deadline) throw new Error(`hook-host: timed out waiting for ${label}`);
    await new Promise<void>((resolve) => setTimeout(resolve, 2));
  }
}

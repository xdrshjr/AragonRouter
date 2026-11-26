'use client';

import { useEffect, useState } from 'react';
import { normalizeGatewayOrigin } from '@/shared/gateway-origin/pure';

/**
 * The address this console is being used from.
 *
 * The server frame already carries a derived origin (`initialOrigin`), so the first paint
 * shows a real address instead of a "resolving" placeholder. Once mounted, the browser
 * is the authority: `window.location.origin` is the one value that is guaranteed to work
 * for the person looking at the screen, whatever proxy chain sits in front of the
 * server. The correction happens in an effect, never during render, because a state that
 * differed between the server render and the first client render is a hydration
 * mismatch - React would discard the subtree and the page would flicker.
 *
 * Unlike `useDocOrigin`, a malformed value can never throw here: both the browser origin
 * and `initialOrigin` pass through a non-throwing validator, since a render-time throw
 * would blank the whole page over a bad `PUBLIC_BASE_URL`.
 *
 * @param initialOrigin The server-derived origin, already normalized. Optional: callers
 *   that have no server value simply get the mounted-time correction.
 * @returns The origin to display, or `null` while nothing reliable is known yet.
 */
export function useGatewayOrigin(initialOrigin?: string | null): string | null {
  const [origin, setOrigin] = useState<string | null>(() =>
    normalizeGatewayOrigin(initialOrigin ?? null));

  useEffect(() => {
    const fromBrowser = normalizeGatewayOrigin(window.location.origin);
    if (fromBrowser === null) return;
    // A no-op state write when the two agree keeps React from re-rendering the card on
    // every mount, which is the common case.
    setOrigin((current) => (current === fromBrowser ? current : fromBrowser));
  }, []);

  return origin;
}

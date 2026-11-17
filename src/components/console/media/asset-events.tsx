'use client';

import {
  createContext,
  useContext,
  useEffect,
  useRef,
  useState,
  type ReactNode,
} from 'react';
import type { AssetDto } from '@/components/console/capability-types';

export type AssetDeletedListener = (asset: AssetDto) => void;

/**
 * What the Studio's tabs tell each other about assets. A video job's card, "my assets", the
 * image strip and the speech list all show the same file, and each keeps its own copy of the
 * data, so a delete confirmed in one place has to be announced to the rest instead of waiting
 * for them to fetch again.
 */
export interface AssetEvents {
  /** The server confirmed that `asset` is gone. */
  publishDeleted: (asset: AssetDto) => void;
  /** Hear every deletion from now on; the returned function stops listening. */
  subscribeDeleted: (listener: AssetDeletedListener) => () => void;
}

/** One channel. The Studio makes one of its own, so nothing is shared between pages or tests. */
export function createAssetEvents(): AssetEvents {
  const listeners = new Set<AssetDeletedListener>();
  return {
    publishDeleted: (asset) => {
      // A copy: a listener that unsubscribes while it is being told must not skip the next one.
      for (const listener of [...listeners]) listener(asset);
    },
    subscribeDeleted: (listener) => {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
  };
}

const AssetEventsContext = createContext<AssetEvents | null>(null);

/** Gives every tab below it the same channel. */
export function AssetEventsProvider({ children }: { children: ReactNode }): ReactNode {
  const [events] = useState(createAssetEvents);
  return <AssetEventsContext.Provider value={events}>{children}</AssetEventsContext.Provider>;
}

/**
 * Hear every asset deletion in the Studio (the caller's own included) and get the function
 * that announces one. Outside a Studio the component has a channel to itself, so a tab that is
 * rendered alone still drops what it deleted.
 */
export function useAssetDeletions(
  onDeleted: AssetDeletedListener,
): AssetEvents['publishDeleted'] {
  const shared = useContext(AssetEventsContext);
  const [own] = useState(createAssetEvents);
  const events = shared ?? own;
  const latestListener = useRef(onDeleted);
  latestListener.current = onDeleted;
  useEffect(
    () => events.subscribeDeleted((asset) => latestListener.current(asset)),
    [events],
  );
  return events.publishDeleted;
}

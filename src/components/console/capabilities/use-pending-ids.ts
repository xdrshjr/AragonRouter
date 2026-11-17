'use client';

import { useCallback, useState } from 'react';

export interface PendingIds {
  ids: ReadonlySet<string>;
  /** Mark an id as busy while `work` runs, and release it however the work ends. */
  track: <T>(id: string, work: () => Promise<T>) => Promise<T>;
}

/**
 * The ids with a write in flight (a switch, a row action), so each control can show its own
 * pending state without blocking the rest of the table.
 */
export function usePendingIds(): PendingIds {
  const [ids, setIds] = useState<ReadonlySet<string>>(new Set());

  const track = useCallback(async <T,>(id: string, work: () => Promise<T>): Promise<T> => {
    setIds((current) => new Set(current).add(id));
    try {
      return await work();
    } finally {
      setIds((current) => {
        const next = new Set(current);
        next.delete(id);
        return next;
      });
    }
  }, []);

  return { ids, track };
}

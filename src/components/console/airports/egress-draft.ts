'use client';

import { useCallback, useEffect, useState } from 'react';
import type { EgressMode, NodeStrategy, ProviderEgressPublic } from '@/components/console/types';

/** What the operator is editing; seeded from the stored binding once it has loaded. */
export interface EgressDraft {
  mode: EgressMode;
  strategy: NodeStrategy;
  selected: string[];
  isDirectFallbackAllowed: boolean;
  /**
   * Kept, not edited: the dialog owns mode/pool/strategy, but a pin set elsewhere (or through
   * the API) must survive a save instead of being cleared by the whole-binding PUT.
   */
  pinnedNodeId: string | null;
  setMode: (mode: EgressMode) => void;
  setStrategy: (strategy: NodeStrategy) => void;
  setDirectFallbackAllowed: (allow: boolean) => void;
  toggle: (airportId: string, isChecked: boolean) => void;
  move: (airportId: string, delta: number) => void;
}

/**
 * The editable copy of a provider's egress binding.
 *
 * It starts at the defaults (direct, failover, no pool) and takes over the stored binding as
 * soon as `loaded` arrives, so the dialog can render before the read finishes.
 *
 * @param loaded the stored binding, or `null` while it is still being read or could not be
 */
export function useEgressDraft(loaded: ProviderEgressPublic | null): EgressDraft {
  const [mode, setMode] = useState<EgressMode>('direct');
  const [strategy, setStrategy] = useState<NodeStrategy>('failover');
  const [selected, setSelected] = useState<string[]>([]);
  const [isDirectFallbackAllowed, setDirectFallbackAllowed] = useState(false);
  const [pinnedNodeId, setPinnedNodeId] = useState<string | null>(null);

  useEffect(() => {
    if (loaded === null) return;
    setMode(loaded.mode);
    setStrategy(loaded.strategy);
    setSelected(loaded.airports.map((airport) => airport.id));
    setDirectFallbackAllowed(loaded.allowDirectFallback);
    setPinnedNodeId(loaded.pinnedNodeId);
  }, [loaded]);

  const toggle = useCallback((airportId: string, isChecked: boolean) => {
    setSelected((current) =>
      isChecked ? [...current, airportId] : current.filter((id) => id !== airportId),
    );
  }, []);

  const move = useCallback((airportId: string, delta: number) => {
    setSelected((current) => {
      const index = current.indexOf(airportId);
      const next = index + delta;
      if (index < 0 || next < 0 || next >= current.length) return current;
      const copy = [...current];
      copy.splice(index, 1);
      copy.splice(next, 0, airportId);
      return copy;
    });
  }, []);

  return {
    mode, strategy, selected, isDirectFallbackAllowed, pinnedNodeId,
    setMode, setStrategy, setDirectFallbackAllowed, toggle, move,
  };
}

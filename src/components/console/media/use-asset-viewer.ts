'use client';

import { useCallback, useState } from 'react';
import type { AssetDto } from '@/components/console/capability-types';

interface ViewerState {
  assets: AssetDto[];
  index: number;
}

export interface AssetViewerState {
  assets: AssetDto[];
  /** Index of the open picture, or `null` while the viewer is closed. */
  index: number | null;
  open: (assets: AssetDto[], index: number) => void;
  close: () => void;
  setIndex: (index: number) => void;
}

/** Which set of pictures the viewer is browsing and which one it shows. */
export function useAssetViewer(): AssetViewerState {
  const [viewer, setViewer] = useState<ViewerState | null>(null);
  const open = useCallback((assets: AssetDto[], index: number) => {
    setViewer({ assets, index });
  }, []);
  const close = useCallback(() => {
    setViewer(null);
  }, []);
  const setIndex = useCallback((index: number) => {
    setViewer((current) => (current ? { ...current, index } : null));
  }, []);
  return { assets: viewer?.assets ?? [], index: viewer?.index ?? null, open, close, setIndex };
}

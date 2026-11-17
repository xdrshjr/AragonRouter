'use client';

import { useMediaQuery } from '@/components/console/use-media-query';

/** Below 640 px a table folds into cards (spec 9.1), so 320 px never scrolls sideways. */
const CARD_LAYOUT_QUERY = '(max-width: 639px)';

/**
 * Whether the page should draw its lists as cards. `false` on the server and on the first
 * client render (no `window` yet), so hydration never mismatches; the answer follows the
 * viewport afterwards.
 */
export function useCardLayout(): boolean {
  return useMediaQuery(CARD_LAYOUT_QUERY);
}

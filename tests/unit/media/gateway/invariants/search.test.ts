import { defineMatrix } from './matrix';

/**
 * W3-4 / AC-43: the three catalogue searches across every failure point and every egress.
 * A search is an idempotent read: unlike a paid POST it may be repeated after an uncertain
 * failure, and it gives its unit back when it fails.
 */
defineMatrix('search billing invariants', ['search_images', 'search_videos', 'search_sounds']);

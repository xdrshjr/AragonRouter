import { defineMatrix } from './matrix';

/**
 * W3-4 / AC-43: `ai_image` (one image, and a batch of three) across every failure point and
 * every egress, through the real route handler and the real database.
 */
defineMatrix('ai_image billing invariants', ['image', 'batch']);

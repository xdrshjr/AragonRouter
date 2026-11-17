import { defineMatrix } from './matrix';

/**
 * W3-4 / AC-43: `tts` in both of its shapes (a stored asset behind a URL, and a stream that
 * keeps its concurrency slot until it ends) across every failure point and every egress.
 */
defineMatrix('tts billing invariants', ['speech', 'stream']);

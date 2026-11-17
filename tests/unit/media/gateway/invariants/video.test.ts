import { defineMatrix } from './matrix';

/**
 * W3-4 / AC-43: the submission half of `ai_video` across every failure point and every egress.
 * The log row is written once, at submission; polling and download belong to the job tests.
 */
defineMatrix('ai_video submission billing invariants', ['video']);

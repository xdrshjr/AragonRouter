import { defineMatrix } from './matrix';

/**
 * W3-4 / AC-43: saving a search result into the caller's assets across every failure point and
 * every egress. Ingest is a free download: it takes a `generate` concurrency slot and one
 * search unit, and gives the unit back on any failure.
 */
defineMatrix('ingest billing invariants', ['ingest']);

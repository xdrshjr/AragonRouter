/**
 * The vocabulary of the oracle of the billing-invariant matrix (spec §16.4 W3-4, AC-43): the
 * capabilities, the failure points, the egress paths and what one verdict says.
 *
 * The oracle is three files (`verdict-types`, `verdict-rows`, `verdicts`) and they import
 * nothing but each other: a static scan in `verdict-table.test.ts` keeps classify / admission
 * (L-22) out of them.
 *
 * Reading a cell:
 *  - `delivered` counts requests the UPSTREAM received (`[primary, secondary]`, or the sum when
 *    the split between concurrent batch items is not pinned). A refused tunnel delivers nothing.
 *  - `route` is how the call moved on after its first attempt failed.
 *  - `reserved` / `refunded` are quota units; the day's counter must gain the difference.
 */

export type Family = 'image' | 'batch' | 'speech' | 'stream' | 'video' | 'search' | 'ingest';

export type CapabilityKey =
  | 'image'
  | 'batch'
  | 'speech'
  | 'stream'
  | 'video'
  | 'search_images'
  | 'search_videos'
  | 'search_sounds'
  | 'ingest';

export const FAMILY_OF: Readonly<Record<CapabilityKey, Family>> = {
  image: 'image',
  batch: 'batch',
  speech: 'speech',
  stream: 'stream',
  video: 'video',
  search_images: 'search',
  search_videos: 'search',
  search_sounds: 'search',
  ingest: 'ingest',
};

export type EgressKey = 'direct' | 'node1' | 'node2';
export const EGRESS_KEYS: readonly EgressKey[] = ['direct', 'node1', 'node2'];

export const FAILURE_POINTS = [
  'ok',
  'tier',
  'quota',
  'concurrency',
  'planning',
  'full_account',
  'dial',
  'dial_all',
  'cut',
  'auth401',
  'auth403',
  'auth_all',
  'rate429',
  'rate_all',
  'server503',
  'server_all',
  'gateway502',
  'rejected',
  'bad_answer',
  'partial',
  'artifact',
  'artifact_partial',
  'storage',
  'abort',
  'abort_download',
  'stream_break',
  'stream_cancel',
  'stream_abort',
  'stream_budget',
] as const;

export type FailurePoint = (typeof FAILURE_POINTS)[number];

/**
 * How a call moved on after its first attempt failed:
 *  - `none`     it did not (one attempt, or no attempt at all);
 *  - `key`      the next credential of the same upstream (the first was rejected, not billed);
 *  - `redial`   the same upstream again through the egress plan (another node, or the same one
 *               again when the plan has a single node);
 *  - `upstream` the next upstream instance;
 *  - `any`      the outcome is pinned, the path to it is not (it depends on node cooldowns).
 */
export type Route = 'none' | 'key' | 'redial' | 'upstream' | 'any';

export interface Verdict {
  /** HTTP status the client sees; `gone` when the client has hung up and none is delivered. */
  status: number | 'gone';
  /** `error.code` of the body; `null` on success; `undefined` when the spec does not pin it. */
  code: string | null | undefined;
  /** Requests the upstreams received, per `[primary, secondary]` or summed. */
  delivered: readonly [number, number] | number;
  /** Artifact downloads the CDN received. */
  cdn: number;
  route: Route;
  /** Quota units taken at admission (0 when admission refused the call). */
  reserved: number;
  /** Quota units given back. */
  refunded: number;
  logRows: 0 | 1;
  /** The `error` column of the one log row; `undefined` when the spec does not pin it. */
  logError: string | null | undefined;
  /** `Retry-After` the client must get, in seconds; `positive` for "some positive number". */
  retryAfter?: number | 'positive';
  /** `media_assets` rows the call leaves behind. */
  assets: number;
  /** `media_jobs` rows the call leaves behind. */
  jobs: number;
  /** A batch: how many images failed, and the `errors[].code` of each. */
  failedItems?: number;
  failedCodes?: readonly string[];
  /** A streamed answer: whether the body arrives whole, breaks, or is cancelled by the client. */
  stream?: 'complete' | 'errors' | 'cancelled';
}

export interface NotApplicable {
  na: string;
}

/** Applicable and specified, but not run: the reason names the cell that already proves it. */
export interface Covered {
  covered: string;
}

export type Cell = Verdict | NotApplicable | Covered;

export function isVerdict(cell: Cell): cell is Verdict {
  return !('na' in cell) && !('covered' in cell);
}

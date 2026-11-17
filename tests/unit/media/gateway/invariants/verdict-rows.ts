import {
  type Cell,
  type EgressKey,
  type Family,
  type FailurePoint,
  type NotApplicable,
  type Verdict,
} from './verdict-types';

/**
 * The rows of the oracle: what SHOULD happen at every (capability x failure point x egress),
 * written by hand from the design, never derived from the code under test (L-22).
 *
 * Each row names the rule it comes from: spec §5.9 (classification and failure-to-HTTP
 * tables), R-1 / R-20 (a paid POST that may have been sent is never sent again), AC-32 (the
 * same across nodes), IM-18 / IM-39 (what a refund may and may not cover) and §5.4 (admission
 * order and what a refusal writes).
 */
export type Cells = Readonly<Record<EgressKey, Cell>>;

export interface Row {
  /** The rule this row is derived from. */
  why: string;
  /** Why a family without a cell is not applicable. */
  elsewhere: string;
  cells: Partial<Record<Family, Cells>>;
}

/* ------------------------------------------------------------------ *
 * What a call of each family consumes and leaves behind when it succeeds
 * ------------------------------------------------------------------ */

interface Traits {
  units: number;
  okStatus: number;
  cdn: number;
  assets: number;
  jobs: number;
  delivered: readonly [number, number];
}

const TRAITS: Readonly<Record<Family, Traits>> = {
  image: { units: 1, okStatus: 200, cdn: 1, assets: 1, jobs: 0, delivered: [1, 0] },
  batch: { units: 3, okStatus: 200, cdn: 3, assets: 3, jobs: 0, delivered: [3, 0] },
  speech: { units: 1, okStatus: 200, cdn: 0, assets: 1, jobs: 0, delivered: [1, 0] },
  stream: { units: 1, okStatus: 200, cdn: 0, assets: 0, jobs: 0, delivered: [1, 0] },
  video: { units: 1, okStatus: 202, cdn: 0, assets: 0, jobs: 1, delivered: [1, 0] },
  search: { units: 1, okStatus: 200, cdn: 0, assets: 0, jobs: 0, delivered: [1, 0] },
  ingest: { units: 1, okStatus: 201, cdn: 1, assets: 1, jobs: 0, delivered: [0, 0] },
};

type Overrides = Partial<Verdict>;

/** The call went through (a batch may have lost some items; say so in the overrides). */
function win(family: Family, overrides: Overrides = {}): Verdict {
  const traits = TRAITS[family];
  return {
    status: traits.okStatus,
    code: null,
    delivered: traits.delivered,
    cdn: traits.cdn,
    route: 'none',
    reserved: traits.units,
    refunded: 0,
    logRows: 1,
    logError: null,
    assets: traits.assets,
    jobs: traits.jobs,
    ...(family === 'stream' ? { stream: 'complete' as const } : {}),
    ...overrides,
  };
}

/** Admitted, then failed: the unit is spent unless the overrides say it came back. */
function lose(
  family: Family,
  status: Verdict['status'],
  code: Verdict['code'],
  overrides: Overrides,
): Verdict {
  return {
    status,
    code,
    delivered: [0, 0],
    cdn: 0,
    route: 'none',
    reserved: TRAITS[family].units,
    refunded: 0,
    logRows: 1,
    logError: undefined,
    assets: 0,
    jobs: 0,
    ...overrides,
  };
}

/** Refused before admission reserved anything: no upstream, no quota, no slot. */
function refuse(status: number, code: string, overrides: Overrides = {}): Verdict {
  return {
    status,
    code,
    delivered: [0, 0],
    cdn: 0,
    route: 'none',
    reserved: 0,
    refunded: 0,
    logRows: 0,
    logError: null,
    assets: 0,
    jobs: 0,
    ...overrides,
  };
}

const na = (reason: string): NotApplicable => ({ na: reason });
const same = (cell: Cell): Cells => ({ direct: cell, node1: cell, node2: cell });
const bySide = (direct: Cell, nodes: Cell): Cells => ({ direct, node1: nodes, node2: nodes });
const NOT_REACHED =
  'refused before the egress layer is consulted: nothing leaves, so the node count cannot ' +
  'matter and the direct cell is the whole proof';
const directOnly = (cell: Cell): Cells => ({
  direct: cell,
  node1: na(NOT_REACHED),
  node2: na(NOT_REACHED),
});

const PAID: readonly Family[] = ['image', 'speech', 'stream', 'video'];

/** The same cell for every paid single call (a batch and the others are written apart). */
function forPaid(make: (family: Family) => Cells): Partial<Record<Family, Cells>> {
  return Object.fromEntries(PAID.map((family) => [family, make(family)]));
}

/* ------------------------------------------------------------------ *
 * The table
 * ------------------------------------------------------------------ */

const UNIT_REFUND = (family: Family): number => TRAITS[family].units;

/**
 * A rejected attempt is not a billed one, so the call may move on and still be paid for once.
 * `[401, ok]`: the credential was refused, the next one is tried (§5.9: 401/403 -> credential).
 */
function rotatesKey(family: Family, delivered: Verdict['delivered']): Cells {
  return same(win(family, { delivered, route: 'key' }));
}

function allKeysRefused(family: Family): Cells {
  return same(
    lose(family, 503, 'capability_unavailable', {
      delivered: [2, 2],
      route: 'upstream',
      refunded: UNIT_REFUND(family),
      logError: 'invalid_credentials',
    }),
  );
}

/** A 2xx with an unreadable body: one delivery, no retry, the unit back. */
function bad(family: Family): Cells {
  return same(
    lose(family, 502, 'invalid_provider_response', {
      delivered: [1, 0],
      refunded: UNIT_REFUND(family),
      logError: 'invalid_provider_response',
    }),
  );
}

export const ROWS: Readonly<Record<FailurePoint, Row>> = {
  ok: {
    why: 'control: a clean call is delivered once, consumes its units and writes one log row',
    elsewhere: '',
    cells: {
      image: same(win('image')),
      batch: same(win('batch')),
      speech: same(win('speech')),
      stream: same(win('stream')),
      video: same(win('video')),
      search: same(win('search')),
      ingest: same(win('ingest')),
    },
  },

  tier: {
    why:
      '§5.4 step 2: the tier gate is the one refusal that is audited (403 + a log row); it comes ' +
      'before the slot and the quota, so nothing is reserved',
    elsewhere: '',
    cells: Object.fromEntries(
      (Object.keys(TRAITS) as Family[]).map((family) => [
        family,
        directOnly(refuse(403, 'tier_denied', { logRows: 1, logError: 'tier_denied' })),
      ]),
    ),
  },

  quota: {
    why:
      '§5.4 step 5: an exhausted day is refused with 429 + Retry-After (seconds to UTC ' +
      'midnight); ' +
      'a slot taken at step 4 is given back (RV-26); no log row',
    elsewhere: '',
    cells: Object.fromEntries(
      (Object.keys(TRAITS) as Family[]).map((family) => [
        family,
        directOnly(refuse(429, 'quota_exceeded', { retryAfter: 'positive' })),
      ]),
    ),
  },

  concurrency: {
    why:
      '§5.4 step 4: a caller at its limit is refused with 429 + Retry-After 2 (5 for jobs); the ' +
      'refusal holds and releases nothing, so the slots another call holds stay exactly as they ' +
      'were',
    elsewhere: 'searches take no concurrency slot (§5.4 step 4: "检索不计")',
    cells: {
      image: directOnly(refuse(429, 'too_many_inflight', { retryAfter: 2 })),
      batch: directOnly(refuse(429, 'too_many_inflight', { retryAfter: 2 })),
      speech: directOnly(refuse(429, 'too_many_inflight', { retryAfter: 2 })),
      stream: directOnly(refuse(429, 'too_many_inflight', { retryAfter: 2 })),
      video: directOnly(refuse(429, 'too_many_jobs', { retryAfter: 5 })),
      // W3-5 c: saving a search result takes a `generate` slot (D-30).
      ingest: directOnly(refuse(429, 'too_many_inflight', { retryAfter: 2 })),
    },
  },

  planning: {
    why:
      '§5.5 / candidates: nothing that is configured can serve the request -> 400 ' +
      'invalid_request, ' +
      'before any upstream is contacted; the unit is reserved at admission and handed straight ' +
      'back (it provably started no work). Ingest validates the host before it admits anything',
    elsewhere: '',
    cells: {
      ...Object.fromEntries(
        (['image', 'batch', 'speech', 'stream', 'video', 'search'] as Family[]).map((family) => [
          family,
          directOnly(
            lose(family, 400, 'invalid_request', {
              refunded: UNIT_REFUND(family),
              logError: 'invalid_request',
            }),
          ),
        ]),
      ),
      ingest: directOnly(refuse(400, 'invalid_request')),
    },
  },

  full_account: {
    why:
      'IM-19: an account with no room left is refused after admission and before the upstream is ' +
      'called, and the whole unit comes back (the generation never started)',
    elsewhere:
      'a stream and a search write no asset, so they have no storage pre-check (IM-54 1); ingest ' +
      'has none either and meets its storage limit while downloading (point `storage`)',
    cells: Object.fromEntries(
      (['image', 'batch', 'speech', 'video'] as Family[]).map((family) => [
        family,
        directOnly(
          lose(family, 413, 'storage_quota_exceeded', {
            refunded: UNIT_REFUND(family),
            logError: 'storage_quota_exceeded',
          }),
        ),
      ]),
    ),
  },

  dial: {
    why:
      '§5.9: a failure BEFORE the request left (refused connection, refused tunnel) proves ' +
      'nothing ' +
      'was received, so the call moves on and is paid for once. Direct has no node: the next ' +
      'upstream serves. Through nodes the egress plan re-dials first (sendThroughPlan, bounded ' +
      'by AIRPORT_MAX_NODE_ATTEMPTS; the classifier row "node, else provider" is dead code, D-37)',
    elsewhere: '',
    cells: {
      ...forPaid((family) =>
        bySide(
          win(family, { delivered: [0, 1], route: 'upstream' }),
          win(family, { delivered: [1, 0], route: 'redial' }),
        ),
      ),
      batch: bySide(
        win('batch', { delivered: 3, route: 'upstream' }),
        win('batch', { delivered: 3, route: 'redial' }),
      ),
      search: bySide(
        win('search', { delivered: [0, 1], route: 'upstream' }),
        win('search', { delivered: [1, 0], route: 'redial' }),
      ),
      ingest: bySide(
        lose('ingest', 502, 'upstream_unavailable', {
          refunded: 1,
          logError: 'upstream_unavailable',
        }),
        win('ingest', { route: 'redial' }),
      ),
    },
  },

  dial_all: {
    why:
      '§5.9: when every attempt is refused before it left, nothing was received anywhere (zero ' +
      'delivered) and every unit comes back. Direct ends as `unreachable` (502); through nodes ' +
      'the ' +
      'exhausted plan is 503 egress_unavailable',
    elsewhere: '',
    cells: {
      ...forPaid((family) =>
        bySide(
          lose(family, 502, 'upstream_unavailable', {
            route: 'upstream',
            refunded: UNIT_REFUND(family),
            logError: 'unreachable',
          }),
          lose(family, 503, 'egress_unavailable', {
            route: 'any',
            refunded: UNIT_REFUND(family),
            logError: 'egress_unavailable',
          }),
        ),
      ),
      batch: bySide(
        lose('batch', 502, 'upstream_unavailable', {
          route: 'any',
          refunded: 3,
          logError: 'unreachable',
        }),
        lose('batch', 503, 'egress_unavailable', {
          route: 'any',
          refunded: 3,
          logError: 'egress_unavailable',
        }),
      ),
      search: bySide(
        lose('search', 502, 'upstream_unavailable', {
          route: 'upstream',
          refunded: 1,
          logError: 'unreachable',
        }),
        lose('search', 503, 'egress_unavailable', {
          route: 'any',
          refunded: 1,
          logError: 'egress_unavailable',
        }),
      ),
      ingest: bySide(
        lose('ingest', 502, 'upstream_unavailable', {
          refunded: 1,
          logError: 'upstream_unavailable',
        }),
        lose('ingest', 503, 'egress_unavailable', {
          route: 'any',
          refunded: 1,
          logError: 'egress_unavailable',
        }),
      ),
    },
  },

  cut: {
    why:
      'R-1 / R-20 / AC-32: a paid POST that was received and whose answer never came may have ' +
      'started the work, so it is NEVER sent again (not on a key, a node or an upstream) and its ' +
      'unit is not refunded: submission_unknown, 502 (a video submission is a 202 with a failed ' +
      'job). A read (search, download) is safe to repeat: it moves on',
    elsewhere: '',
    cells: {
      ...Object.fromEntries(
        (['image', 'speech', 'stream'] as Family[]).map((family) => [
          family,
          same(
            lose(family, 502, 'upstream_unavailable', {
              delivered: [1, 0],
              logError: 'submission_unknown',
            }),
          ),
        ]),
      ),
      video: same(win('video', { delivered: [1, 0], logError: 'submission_unknown' })),
      batch: same(
        win('batch', {
          delivered: 3,
          cdn: 2,
          assets: 2,
          failedItems: 1,
          failedCodes: ['upstream_unavailable'],
        }),
      ),
      search: bySide(
        win('search', { delivered: [1, 1], route: 'upstream' }),
        win('search', { delivered: [2, 0], route: 'redial' }),
      ),
      ingest: bySide(
        lose('ingest', 502, 'upstream_unavailable', {
          cdn: 1,
          refunded: 1,
          logError: 'upstream_unavailable',
        }),
        win('ingest', { cdn: 2, route: 'redial' }),
      ),
    },
  },

  auth401: {
    why:
      '§5.9: 401 -> invalid_credentials, retry on the next credential; a rejected call is not ' +
      'billed',
    elsewhere:
      'an ingest download carries no upstream key; a 401 from the CDN is just a failed download ' +
      '(point `artifact`)',
    cells: {
      ...forPaid((family) => rotatesKey(family, [2, 0])),
      batch: rotatesKey('batch', 4),
      search: rotatesKey('search', [2, 0]),
    },
  },

  auth403: {
    why:
      '§5.9: 403 is invalid_credentials (ARK: not_entitled; Unsplash: rate_limited) and every ' +
      'one of ' +
      'them retries on the next credential',
    elsewhere: 'an ingest download carries no upstream key (see `auth401`)',
    cells: {
      ...forPaid((family) => rotatesKey(family, [2, 0])),
      batch: rotatesKey('batch', 4),
      search: rotatesKey('search', [2, 0]),
    },
  },

  auth_all: {
    why:
      '§5.9 failure-to-HTTP: bad credentials on every key of every upstream is an operator ' +
      'problem ' +
      'worded neutrally (503 capability_unavailable, the real reason only in the log); none was ' +
      'billed, so the unit comes back',
    elsewhere:
      'a batch\'s concurrent items race for the credentials\' cooldown, which the spec does not ' +
      'pin ' +
      '(one item\'s refusal cools the key the next item would have tried); an ingest has no key',
    cells: {
      ...forPaid(allKeysRefused),
      search: allKeysRefused('search'),
    },
  },

  rate429: {
    why: '§5.9: 429 -> rate_limited, retry on the next credential; a throttled call is not billed',
    elsewhere: 'an ingest download carries no upstream key (see `auth401`)',
    cells: {
      ...forPaid((family) => rotatesKey(family, [2, 0])),
      batch: rotatesKey('batch', 4),
      search: rotatesKey('search', [2, 0]),
    },
  },

  rate_all: {
    why:
      '§5.9 failure-to-HTTP: every key throttled -> 429 upstream_rate_limited with the ' +
      'upstream\'s ' +
      'Retry-After; none was billed, so the unit comes back',
    elsewhere:
      "a batch's concurrent items race for the credentials' cooldown (see `auth_all`), and an " +
      "ingest has no key",
    cells: {
      ...forPaid((family) =>
        same(
          lose(family, 429, 'upstream_rate_limited', {
            delivered: [2, 2],
            route: 'upstream',
            refunded: UNIT_REFUND(family),
            retryAfter: 7,
            logError: 'rate_limited',
          }),
        ),
      ),
      search: same(
        lose('search', 429, 'upstream_rate_limited', {
          delivered: [2, 2],
          route: 'upstream',
          refunded: 1,
          retryAfter: 7,
          logError: 'rate_limited',
        }),
      ),
    },
  },

  server503: {
    why:
      '§5.9: 500 / 503 is the upstream refusing the call itself (nothing started), so the next ' +
      'upstream may serve it and the call is still paid for once',
    elsewhere: 'an ingest has one source URL: a 5xx from the CDN is a failed download (`artifact`)',
    cells: {
      ...forPaid((family) => same(win(family, { delivered: [1, 1], route: 'upstream' }))),
      batch: same(win('batch', { delivered: 4, route: 'upstream' })),
      search: same(win('search', { delivered: [1, 1], route: 'upstream' })),
    },
  },

  server_all: {
    why:
      '§5.9: every upstream refusing with 5xx is 502 upstream_unavailable; each refusal started ' +
      'nothing, so the unit comes back',
    elsewhere: 'see `auth_all` (batch cooldown race) and `server503` (ingest)',
    cells: {
      ...forPaid((family) =>
        same(
          lose(family, 502, 'upstream_unavailable', {
            delivered: [1, 1],
            route: 'upstream',
            refunded: UNIT_REFUND(family),
            logError: 'upstream_error',
          }),
        ),
      ),
      search: same(
        lose('search', 502, 'upstream_unavailable', {
          delivered: [1, 1],
          route: 'upstream',
          refunded: 1,
          logError: 'upstream_error',
        }),
      ),
    },
  },

  gateway502: {
    why:
      'RV-4: a 502 / 504 on a paid POST comes from a middle box and proves nothing about the ' +
      'upstream, so it is submission_unknown: not resent, not refunded. A read is repeated (5xx)',
    elsewhere:
      "an ingest has one source URL: a middle box's 502 from the CDN is a failed download " +
      "(`artifact`)",
    cells: {
      ...Object.fromEntries(
        (['image', 'speech', 'stream'] as Family[]).map((family) => [
          family,
          same(
            lose(family, 502, 'upstream_unavailable', {
              delivered: [1, 0],
              logError: 'submission_unknown',
            }),
          ),
        ]),
      ),
      video: same(win('video', { delivered: [1, 0], logError: 'submission_unknown' })),
      batch: same(
        win('batch', {
          delivered: 3,
          cdn: 2,
          assets: 2,
          failedItems: 1,
          failedCodes: ['upstream_unavailable'],
        }),
      ),
      search: same(win('search', { delivered: [1, 1], route: 'upstream' })),
    },
  },

  rejected: {
    why:
      '§5.9: a 400 that names moderation is content_rejected (422), not retried; the upstream ' +
      'refused it, so the unit comes back',
    elsewhere:
      'moderation applies to generated content (a batch has its own point, `partial`); a search ' +
      'or a download has no prompt',
    cells: {
      ...forPaid((family) =>
        same(
          lose(family, 422, 'content_rejected', {
            delivered: [1, 0],
            refunded: UNIT_REFUND(family),
            logError: 'content_rejected',
          }),
        ),
      ),
    },
  },

  bad_answer: {
    why:
      '§5.9: a 2xx whose body cannot be read is invalid_provider_response (502): it is not ' +
      'retried ' +
      '(nothing says another key would do better) and it is not one of the two failures that may ' +
      'be billed (aborted, submission_unknown; IM-18), so the unit comes back',
    elsewhere:
      'a batch repeats the single-image outcome per item; a stream judges its first frame, not a ' +
      'buffered body; an ingest has no API answer',
    cells: {
      image: bad('image'),
      speech: bad('speech'),
      video: bad('video'),
      search: bad('search'),
    },
  },

  partial: {
    why:
      '§5.7.A / IM-18: a batch may succeed in part and is still a 200; only the failed item\'s ' +
      'unit comes back, and only because the upstream refused it',
    elsewhere: 'only a batch can succeed in part',
    cells: {
      batch: same(
        win('batch', {
          delivered: 3,
          cdn: 2,
          assets: 2,
          refunded: 1,
          failedItems: 1,
          failedCodes: ['content_rejected'],
        }),
      ),
    },
  },

  artifact: {
    why:
      '§5.9: a download that fails after the upstream answered is 502 upstream_unavailable; ' +
      'IM-39 keeps the refund for it (the platform or the CDN failed, and the member cannot ' +
      'cause it), and it never makes the paid POST run again',
    elsewhere:
      'speech audio arrives inside the API answer; a video\'s file is fetched by the poll worker ' +
      '(jobs tests); a search has no artifact',
    cells: {
      image: same(
        lose('image', 502, 'upstream_unavailable', {
          delivered: [1, 0],
          cdn: 1,
          refunded: 1,
          logError: 'upstream_unavailable',
        }),
      ),
      batch: same(
        lose('batch', 502, 'upstream_unavailable', {
          delivered: 3,
          cdn: 3,
          refunded: 3,
          logError: 'upstream_unavailable',
        }),
      ),
      ingest: same(
        lose('ingest', 502, 'upstream_unavailable', {
          cdn: 1,
          refunded: 1,
          logError: 'upstream_unavailable',
        }),
      ),
    },
  },

  artifact_partial: {
    why: 'see `artifact`: only the item whose download failed gets its unit back',
    elsewhere: 'only a batch can succeed in part',
    cells: {
      batch: same(
        win('batch', {
          delivered: 3,
          cdn: 3,
          assets: 2,
          refunded: 1,
          failedItems: 1,
          failedCodes: ['upstream_unavailable'],
        }),
      ),
    },
  },

  storage: {
    why:
      'IM-39: the account had room for one byte, so the pre-check passed; once the upstream has ' +
      'delivered, a refusal to store is the account\'s own doing (413) and the unit is NOT ' +
      'refunded, or the same paid call could be repeated for free. An ingest is free to refund',
    elsewhere:
      'a stream writes no asset; a video submission stores nothing; a search stores nothing',
    cells: {
      image: same(
        lose('image', 413, 'storage_quota_exceeded', {
          delivered: [1, 0],
          cdn: 1,
          logError: 'storage_quota_exceeded',
        }),
      ),
      batch: same(
        lose('batch', 413, 'storage_quota_exceeded', {
          delivered: 3,
          cdn: 3,
          logError: 'storage_quota_exceeded',
        }),
      ),
      speech: same(
        lose('speech', 413, 'storage_quota_exceeded', {
          delivered: [1, 0],
          logError: 'storage_quota_exceeded',
        }),
      ),
      ingest: same(
        lose('ingest', 413, 'storage_quota_exceeded', {
          cdn: 1,
          refunded: 1,
          logError: 'storage_quota_exceeded',
        }),
      ),
    },
  },

  abort: {
    why:
      'IM-18: a caller who hangs up after the request left may already be paying, so the unit is ' +
      'not refunded whatever the stage; nothing is delivered to a client that is gone. A search ' +
      'is ' +
      'a free read and gives its unit back (spec 5.7.D)',
    elsewhere: 'an ingest has no upstream call to hang up on (point `abort_download`)',
    cells: {
      ...forPaid((family) =>
        same(
          lose(family, 'gone', undefined, {
            delivered: [1, 0],
            logError: 'aborted',
          }),
        ),
      ),
      batch: same(lose('batch', 'gone', undefined, { delivered: 2, logError: 'aborted' })),
      search: same(
        lose('search', 'gone', undefined, {
          delivered: [1, 0],
          refunded: 1,
          logError: 'aborted',
        }),
      ),
    },
  },

  abort_download: {
    why:
      'IM-18: hanging up while the artifact downloads is a hang-up after the upstream ' +
      'delivered, so ' +
      'a generated call keeps its unit spent; a saved search result is free and refunds. No half ' +
      'file survives. The error token of an aborted download is not pinned by the spec',
    elsewhere: 'only a call that downloads an artifact can be cut off while doing it',
    cells: {
      image: same(
        lose('image', 'gone', undefined, { delivered: [1, 0], cdn: 1, logError: undefined }),
      ),
      batch: same(
        lose('batch', 'gone', undefined, { delivered: 2, cdn: 2, logError: undefined }),
      ),
      ingest: same(
        lose('ingest', 'gone', undefined, { cdn: 1, refunded: 1, logError: undefined }),
      ),
    },
  },

  stream_break: {
    why:
      '§5.7.C: after the first frame HTTP can only cut the stream: the answer stays 200, the log ' +
      'says `stream_truncated`, the unit stays spent and the slot is freed when the stream ends',
    elsewhere: 'only a streamed answer can break after its head was sent',
    cells: {
      stream: same(
        win('stream', { stream: 'errors', logError: 'stream_truncated' }),
      ),
    },
  },

  stream_cancel: {
    why:
      '§5.4: a stream holds its slot until it ends OR the client cancels; a cancelled stream is ' +
      'a ' +
      'truncated one (log `stream_truncated`), the unit stays spent',
    elsewhere: 'only a streamed answer can be cancelled by its reader',
    cells: {
      stream: same(
        win('stream', { stream: 'cancelled', logError: 'stream_truncated' }),
      ),
    },
  },

  stream_abort: {
    why:
      'W3-5 d / D-31: a caller who hangs up (the request signal aborts) after the first frame ' +
      'ends ' +
      'the stream even if nobody reads or cancels it: the upstream body is cancelled, the log ' +
      'says `stream_truncated`, the unit stays spent and the slot is freed',
    elsewhere: 'only a streamed answer outlives the call that opened it',
    cells: {
      stream: same(
        win('stream', { stream: 'errors', logError: 'stream_truncated' }),
      ),
    },
  },

  stream_budget: {
    why:
      'W3-5 d / RT-7: a stream that outlives `TTS_STREAM_BUDGET_MS` (300 s) is cut by the ' +
      'gateway, however a node trickles its bytes: same ending as a break (the unit stays spent, ' +
      '`stream_truncated`, the slot is freed) and the timer does not outlive the stream',
    elsewhere: 'only a streamed answer can run past a total time budget',
    cells: {
      stream: same(
        win('stream', { stream: 'errors', logError: 'stream_truncated' }),
      ),
    },
  },
};

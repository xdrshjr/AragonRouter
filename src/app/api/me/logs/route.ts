import { fail, okList, withAuth } from '@/lib/api-helpers';
import { listApiKeyIdsForOwner } from '@/lib/apikeys';
import {
  MAX_MODEL_FILTER_LENGTH,
  listRequestLogs,
  parseCursor,
  parseLogLimit,
  type ListLogsOptions,
  type RequestLogDetail,
} from '@/lib/logs';
import { CAPABILITY_IDS, isCapabilityId } from '@/lib/media/types';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

/**
 * C-ME-API `GET /api/me/logs`: the caller's own request log, keyset paginated.
 *
 * Everything runs behind `withAuth` (a guest gets `401 {error:{message:"unauthorized"}}`,
 * a member and an admin are welcome) and the page is always restricted to the key ids
 * the authenticated account owns - revoked keys included, because rows written with a
 * since-revoked key are still that account's history.
 *
 * Response: `200 {data: RequestLogPublic[], nextCursor: string|null}` - the same
 * envelope `GET /api/admin/logs` returns, so one console transport can read both.
 *
 * Query parameters (all optional):
 *  - `limit`   page size, default 50, capped at 200. An
 *              unusable value falls back to the default instead of failing: paging is
 *              not a place where a 400 helps a console.
 *  - `cursor`  `<created_at>|<id>` from a previous `nextCursor`. Anything else is a
 *              `400`, because silently restarting from page one would look like
 *              "there is no more data" and drop rows from the console's list.
 *  - `status`  HTTP status filter. Empty/absent means "any"; a value that is not an
 *              integer is a `400` (filters are explicit, so a typo must not silently
 *              return everything).
 *  - `model`   exact match by default (the documented behaviour of the shared
 *              `listRequestLogs` filter). `modelMatch=prefix` or `modelMatch=contains`
 *              opts into the loose modes, which are matched with escaped `LIKE`
 *              patterns so `%`/`_` in a model name stay literal. Longer than
 *              {@link MAX_MODEL_FILTER_LENGTH} characters is a `400`.
 *
 *  - `capability`  only the rows of one media capability (`ai_image`, `tts`, ...). An
 *              unknown capability is a `400`, like a malformed `status`.
 *
 * `protocol`, `path` and `apiKeyId` are deliberately *not* read here: a member has no
 * business filtering by another account's key id, and the endpoints/paths it uses are
 * not a secret worth exposing through a filter oracle.
 *
 * "My rows" are the rows of my keys *or* rows logged for my account: a media call made from
 * the console with the session cookie has no `api_key_id`, only a `user_id`.
 */

/** Accepted `modelMatch` modes; `exact` is the default and the historical behaviour. */
const MODEL_MATCH_MODES = ['exact', 'prefix', 'contains'] as const;

type ModelMatchMode = (typeof MODEL_MATCH_MODES)[number];

interface ModelFilter {
  value: string;
  mode: ModelMatchMode;
}

interface LogQuery {
  limit: number;
  cursor: string | null;
  status: number | null;
  model: ModelFilter | null;
  capability: string | null;
}

/** Whose rows the page may show: the account's keys, plus rows logged for the account. */
interface LogOwnerScope {
  apiKeyIds: readonly string[];
  ownerUserId: string;
}

type ParsedQuery = { ok: true; query: LogQuery } | { ok: false; message: string };

type ParsedValue<T> = { ok: true; value: T } | { ok: false; message: string };

/** `status` must be an integer of at most three digits (an HTTP status), or empty. */
function parseStatusFilter(raw: string | null): ParsedValue<number | null> {
  if (raw === null) return { ok: true, value: null };
  const trimmed = raw.trim();
  if (trimmed.length === 0) return { ok: true, value: null };
  if (!/^\d{1,3}$/.test(trimmed)) {
    return { ok: false, message: 'status must be an integer' };
  }
  return { ok: true, value: Number.parseInt(trimmed, 10) };
}

/** `model` keeps its historical exact match unless `modelMatch` asks for more. */
function parseModelFilter(
  raw: string | null,
  rawMode: string | null,
): ParsedValue<ModelFilter | null> {
  if (raw === null) return { ok: true, value: null };
  const value = raw.trim();
  if (value.length === 0) return { ok: true, value: null };
  if (value.length > MAX_MODEL_FILTER_LENGTH) {
    return {
      ok: false,
      message: `model must be at most ${MAX_MODEL_FILTER_LENGTH} characters`,
    };
  }
  const requested = (rawMode ?? '').trim().toLowerCase();
  if (requested.length === 0) return { ok: true, value: { value, mode: 'exact' } };
  const mode = MODEL_MATCH_MODES.find((candidate) => candidate === requested);
  if (!mode) {
    return {
      ok: false,
      message: `modelMatch must be one of ${MODEL_MATCH_MODES.join(', ')}`,
    };
  }
  return { ok: true, value: { value, mode } };
}

/** `capability` must be one of the six capability ids, or empty. */
function parseCapabilityFilter(raw: string | null): ParsedValue<string | null> {
  const trimmed = raw?.trim() ?? '';
  if (trimmed.length === 0) return { ok: true, value: null };
  if (isCapabilityId(trimmed)) return { ok: true, value: trimmed };
  return { ok: false, message: `capability must be one of ${CAPABILITY_IDS.join(', ')}` };
}

/** Validate the whole query string once, before anything touches the database. */
function parseLogQuery(url: URL): ParsedQuery {
  const cursorParam = url.searchParams.get('cursor');
  if (cursorParam !== null && cursorParam.length > 0 && !parseCursor(cursorParam)) {
    return { ok: false, message: 'cursor must have the form <created_at>|<id>' };
  }

  const status = parseStatusFilter(url.searchParams.get('status'));
  if (!status.ok) return status;

  const model = parseModelFilter(url.searchParams.get('model'), url.searchParams.get('modelMatch'));
  if (!model.ok) return model;

  const capability = parseCapabilityFilter(url.searchParams.get('capability'));
  if (!capability.ok) return capability;

  return {
    ok: true,
    query: {
      limit: parseLogLimit(url.searchParams.get('limit')),
      cursor: cursorParam !== null && cursorParam.length > 0 ? cursorParam : null,
      status: status.value,
      model: model.value,
      capability: capability.value,
    },
  };
}

/** Translate the validated query into the repository options, keeping `model` exclusive. */
function buildListOptions(query: LogQuery, scope: LogOwnerScope): ListLogsOptions {
  const model = query.model;
  return {
    limit: query.limit,
    cursor: query.cursor,
    status: query.status,
    model: model?.mode === 'exact' ? model.value : null,
    modelPrefix: model?.mode === 'prefix' ? model.value : null,
    modelContains: model?.mode === 'contains' ? model.value : null,
    capability: query.capability,
    apiKeyIds: scope.apiKeyIds,
    ownerUserId: scope.ownerUserId,
  };
}

/**
 * Failures that are the operator's problem (a rejected key, an empty balance, an account
 * without the product, a wrong endpoint). The wire tells a member only "temporarily
 * unavailable"; the log row keeps the precise token for the operator, so the member's copy of
 * the row must not carry it either.
 */
const OPERATOR_ONLY_ERRORS: ReadonlySet<string> = new Set([
  'invalid_credentials',
  'quota_exhausted',
  'not_entitled',
  'upstream_misconfigured',
]);

/**
 * A member sees *that* a media call happened and what it did, never which upstream instance
 * served it (the instance name is the operator's own wording) and never why the operator's
 * side failed. The model stays (it is the member's own choice and the Studio lists it).
 * Relay rows keep every field they always had.
 */
function maskMediaOperatorFields(entry: RequestLogDetail): RequestLogDetail {
  if (entry.protocol !== 'media') return entry;
  const isOperatorProblem = entry.error !== null && OPERATOR_ONLY_ERRORS.has(entry.error);
  return {
    ...entry,
    upstream: null,
    error: isOperatorProblem ? 'capability_unavailable' : entry.error,
  };
}

export async function GET(request: Request): Promise<Response> {
  return withAuth(request, (incoming, context) => {
    const parsed = parseLogQuery(new URL(incoming.url));
    if (!parsed.ok) return fail(parsed.message, 400);

    const scope: LogOwnerScope = {
      apiKeyIds: listApiKeyIdsForOwner(context.user.id),
      ownerUserId: context.user.id,
    };
    const result = listRequestLogs(buildListOptions(parsed.query, scope));
    return okList(result.data.map(maskMediaOperatorFields), result.nextCursor);
  });
}

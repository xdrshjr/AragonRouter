import { fail, mapDomainError, ok, okList, parseJsonBody, withAdmin } from '@/lib/api-helpers';
import { ModelValidationError, listModels, upsertModel } from '@/lib/model-catalog';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

/**
 * C-MODELS-WIRE: the model catalog and its three-tier grant matrix.
 *
 * Every handler runs behind `withAdmin` (C-GUARD): a guest gets
 * `401 {error:{message:"unauthorized"}}` and a member
 * `403 {error:{message:"forbidden"}}` before any catalog code runs.
 *
 * The catalog stores no credential, so nothing here can leak one: the only
 * upstream-derived column is the provider *label* an operator typed in.
 */

/**
 * Map a catalog failure to the C4 error envelope.
 *
 * `ModelValidationError` is what `model-catalog.ts` raises for "the caller sent
 * something unusable" (C-CATALOG documents that as a 400). `mapDomainError` covers the
 * shared domain errors; anything unexpected is rethrown so `withAdmin` answers 500
 * instead of blaming the request.
 */
function respondToCatalogError(error: unknown): Response {
  if (error instanceof ModelValidationError) return fail(error.message, 400);
  const mapped = mapDomainError(error);
  if (mapped) return mapped;
  throw error;
}

/** C-MODELS-WIRE: every catalog entry, each carrying its `basic/standard/premium` switches. */
export async function GET(request: Request): Promise<Response> {
  return withAdmin(request, () => okList(listModels()));
}

/**
 * C-MODELS-WIRE: add a model to the catalog (or refresh an existing entry).
 *
 * The body is `{modelId, provider?, note?}`; `modelId` is required and normalized by
 * `normalizeModelId` (trimmed, control characters stripped, at most 200 characters).
 *
 * Idempotent by `modelId` (C-CATALOG):
 *  - a brand new entry answers **201** and starts with all three tiers allowed;
 *  - re-posting an existing `modelId` answers 201 with the existing row, updating only
 *    the descriptive columns that were actually sent and **never** resetting the
 *    grants or the `enabled` flag. That is also how an operator edits `provider`/
 *    `note` later, so neither a re-add nor a sync can silently re-open a closed model.
 *
 * @returns `201 {data: ModelPublic}`; `400` for malformed JSON, an unusable `modelId`,
 *   or a `provider`/`note` that is not a short string.
 */
export async function POST(request: Request): Promise<Response> {
  return withAdmin(request, async (incoming) => {
    const parsed = await parseJsonBody(incoming);
    if (!parsed.ok) return fail(parsed.message, parsed.status);
    try {
      const model = upsertModel({
        modelId: parsed.body.modelId,
        provider: parsed.body.provider,
        note: parsed.body.note,
      });
      return ok(model, 201);
    } catch (error) {
      return respondToCatalogError(error);
    }
  });
}

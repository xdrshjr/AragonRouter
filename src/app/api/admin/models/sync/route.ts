import { ok, withAdmin } from '@/lib/api-helpers';
import { getProviderTestTimeoutMs } from '@/lib/env';
import {
  ModelValidationError,
  findModelByModelId,
  normalizeModelId,
  upsertModel,
} from '@/lib/model-catalog';
import { listEnabledProviders, type RelayProvider } from '@/lib/providers';
import { MODELS_PATH, joinUpstreamUrl, upstreamAuthHeaders } from '@/lib/upstream';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

/**
 * C-MODELS-WIRE `POST /api/admin/models/sync`: pull the model list of every enabled
 * upstream into the catalog.
 *
 * Rules the endpoint is judged by:
 *
 *  1. **Grants are never reset.** Every write goes through `upsertModel`, which for an
 *     existing entry refreshes only the descriptive `provider` column (C-CATALOG).
 *     Re-running a sync therefore cannot re-open a model an operator closed for a tier,
 *     re-enable a model that was switched off, or overwrite a hand-written note.
 *  2. **One bad upstream is not a broken sync.** Each provider is fetched
 *     independently; a timeout, an HTTP error or a malformed body only adds that
 *     provider's name to `failedProviders`, and the surviving bodies are still stored.
 *  3. **No credential leaves the process.** Only the provider *label* is persisted;
 *     failure reports carry names, never the upstream key or its response body.
 */

interface ProviderModelList {
  data?: unknown;
}

/** What one reachable upstream contributed; `provider` is the label stored per model. */
interface SyncOutcome {
  provider: string;
  modelIds: string[];
}

/**
 * Fetch one upstream's `/v1/models` and return its usable model ids.
 *
 * @throws Error on a non-2xx answer, an unreadable body or an unexpected payload
 *   shape. The caller turns that into a `failedProviders` entry. The message never
 *   contains the upstream credential or the response body, and only the error *name*
 *   is ever logged.
 */
async function fetchProviderModelIds(provider: RelayProvider): Promise<string[]> {
  const response = await fetch(joinUpstreamUrl(provider.baseUrl, MODELS_PATH), {
    method: 'GET',
    headers: {
      accept: 'application/json',
      ...upstreamAuthHeaders(provider.protocol, provider.apiKey),
    },
    signal: AbortSignal.timeout(getProviderTestTimeoutMs()),
    cache: 'no-store',
  });
  if (!response.ok) throw new Error(`upstream responded ${response.status}`);
  const payload = (await response.json()) as ProviderModelList;
  if (!Array.isArray(payload?.data)) throw new Error('upstream returned an unexpected model list');

  const modelIds: string[] = [];
  for (const item of payload.data) {
    const raw =
      typeof item === 'string'
        ? item
        : item && typeof item === 'object' && typeof (item as { id?: unknown }).id === 'string'
          ? (item as { id: string }).id
          : null;
    if (raw === null) continue;
    try {
      // Same normalization the admin POST applies, so a synced id and a hand-typed id
      // become the same catalog key; an absurd upstream id is skipped, never stored.
      modelIds.push(normalizeModelId(raw));
    } catch (error) {
      if (!(error instanceof ModelValidationError)) throw error;
    }
  }
  return modelIds;
}

/** Record a provider-level failure once per request, without echoing anything upstream sent. */
function reportProviderFailure(
  provider: string,
  stage: 'fetch' | 'store',
  error: unknown,
  failedProviders: string[],
): void {
  const name = error instanceof Error ? error.name : 'unknown';
  console.error(`[models] sync failed for provider "${provider}" (${stage}): ${name}`);
  if (!failedProviders.includes(provider)) failedProviders.push(provider);
}

/**
 * Write every collected model id into the catalog.
 *
 * A duplicate id inside one run is stored once and counts once, so `added + updated`
 * is the number of distinct models the reachable upstreams reported.
 */
function persistCatalogEntries(
  outcomes: readonly SyncOutcome[],
  failedProviders: string[],
): { added: number; updated: number } {
  let added = 0;
  let updated = 0;
  const seen = new Set<string>();
  for (const outcome of outcomes) {
    for (const modelId of outcome.modelIds) {
      if (seen.has(modelId)) continue;
      seen.add(modelId);
      const existed = findModelByModelId(modelId) !== null;
      try {
        // `provider` only: grants, `note` and `enabled` of an existing row stay as the
        // operator left them (that is the "never reset the matrix" guarantee).
        upsertModel({ modelId, provider: outcome.provider });
      } catch (error) {
        if (!(error instanceof ModelValidationError)) throw error;
        reportProviderFailure(outcome.provider, 'store', error, failedProviders);
        continue;
      }
      if (existed) updated += 1;
      else added += 1;
    }
  }
  return { added, updated };
}

/**
 * C-MODELS-WIRE: sync the catalog from all enabled upstreams.
 *
 * @returns `{data:{added, updated, failedProviders}}`. `failedProviders` is sorted so
 *   the response is stable; it is empty when every upstream answered.
 */
export async function POST(request: Request): Promise<Response> {
  return withAdmin(request, async () => {
    const providers = listEnabledProviders();
    const settled = await Promise.allSettled(
      providers.map((provider) => fetchProviderModelIds(provider)),
    );

    const failedProviders: string[] = [];
    const outcomes: SyncOutcome[] = [];
    settled.forEach((result, index) => {
      const provider = providers[index];
      if (!provider) return;
      if (result.status === 'rejected') {
        reportProviderFailure(provider.name, 'fetch', result.reason, failedProviders);
        return;
      }
      outcomes.push({ provider: provider.name, modelIds: result.value });
    });

    const { added, updated } = persistCatalogEntries(outcomes, failedProviders);
    failedProviders.sort();
    return ok({ added, updated, failedProviders });
  });
}

import { authorizeClientRequest, clientError } from '@/lib/api-helpers';
import { getProviderTestTimeoutMs } from '@/lib/env';
import {
  assertModelAllowedFor,
  listModels,
  resolveKeyAccess,
  type KeyAccess,
} from '@/lib/model-catalog';
import { listEnabledProviders, type RelayProvider } from '@/lib/providers';
import { MODELS_PATH, joinUpstreamUrl, upstreamAuthHeaders } from '@/lib/upstream';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

interface ModelEntry {
  id: string;
  object: 'model';
  owned_by: string;
  provider: string;
}

async function modelsForProvider(provider: RelayProvider): Promise<ModelEntry[]> {
  try {
    const response = await fetch(joinUpstreamUrl(provider.baseUrl, MODELS_PATH), {
      method: 'GET',
      headers: {
        accept: 'application/json',
        ...upstreamAuthHeaders(provider.protocol, provider.apiKey),
      },
      signal: AbortSignal.timeout(getProviderTestTimeoutMs()),
      cache: 'no-store',
    });
    if (!response.ok) return [];
    const payload = (await response.json()) as { data?: unknown };
    if (!Array.isArray(payload?.data)) return [];
    const entries: ModelEntry[] = [];
    for (const item of payload.data) {
      const id =
        typeof item === 'string'
          ? item
          : item && typeof item === 'object' && typeof (item as { id?: unknown }).id === 'string'
            ? (item as { id: string }).id
            : null;
      if (!id) continue;
      entries.push({ id, object: 'model', owned_by: provider.name, provider: provider.protocol });
    }
    return entries;
  } catch {
    // An unreachable provider must not fail the whole listing.
    return [];
  }
}

/**
 * C-ENFORCE: keep only the models this credential may relay to.
 *
 * Uses the very same verdict the relay applies (`assertModelAllowedFor`), so the list a
 * client sees can never advertise a model the entry point would refuse. System level
 * keys and keys owned by an admin resolve to an unrestricted scope and see everything;
 * the catalog's default-open rule means an upstream model that was never added to the
 * catalog stays visible.
 */
function filterForAccess(data: ModelEntry[], access: KeyAccess): ModelEntry[] {
  if (!access.restricted) return data;
  return data.filter((entry) => assertModelAllowedFor(access, entry.id).ok);
}

/**
 * `C-CATALOG` `enabled` is the administrator's off switch: an entry that was turned off
 * must stop being advertised, for every credential (a system key sees "every enabled
 * model", not "every model an upstream happens to serve").
 *
 * A model the catalog does not know stays visible - the same default-open rule the tier
 * matrix follows. A catalog read failure degrades to "nothing hidden" instead of an empty
 * catalogue: hiding every model because one query failed would break clients for a
 * cosmetic reason, while the tier filter still applies.
 */
function disabledModelIds(): Set<string> {
  const disabled = new Set<string>();
  try {
    for (const model of listModels()) {
      if (!model.enabled) disabled.add(model.modelId);
    }
  } catch (error) {
    console.error('[models] unable to read the model catalog:', error);
  }
  return disabled;
}

/**
 * Aggregated model catalogue for clients: every enabled provider is asked for
 * `{baseUrl}/v1/models` and the answers are merged (OpenAI list shape), then filtered by
 * the catalog's `enabled` switch and by the tier of the presented key.
 *
 * The degradation rule is unchanged: when no upstream answers, the response is
 * `200 {object:'list', data: []}` rather than an error.
 */
export async function GET(request: Request): Promise<Response> {
  const auth = authorizeClientRequest(request);
  if (!auth.ok) return auth.response;

  let providers: RelayProvider[] = [];
  try {
    providers = listEnabledProviders();
  } catch (error) {
    console.error('[models] unable to load providers:', error);
    providers = [];
  }

  const settled = await Promise.all(providers.map((provider) => modelsForProvider(provider)));
  const seen = new Set<string>();
  const merged: ModelEntry[] = [];
  for (const entry of settled.flat()) {
    if (seen.has(entry.id)) continue;
    seen.add(entry.id);
    merged.push(entry);
  }

  let data: ModelEntry[];
  try {
    const hidden = disabledModelIds();
    const visible = merged.filter((entry) => !hidden.has(entry.id));
    data = filterForAccess(visible, resolveKeyAccess(auth.apiKey));
  } catch (error) {
    // Account and grant lookups are IO: a failure must answer the C2 shape (never an
    // unstructured 500) and must not degrade into the unfiltered list.
    console.error('[models] unable to apply the tier filter:', error);
    return clientError('internal error while resolving the key tier', 500, 'api_error');
  }

  return new Response(JSON.stringify({ object: 'list', data }), {
    status: 200,
    headers: {
      'content-type': 'application/json; charset=utf-8',
      'cache-control': 'no-store',
    },
  });
}

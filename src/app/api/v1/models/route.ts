import { authorizeClientRequest, clientError } from '@/lib/api-helpers';
import {
  assertModelAllowedFor,
  listModels,
  resolveKeyAccess,
  type KeyAccess,
} from '@/lib/model-catalog';
import { listEnabledRoutes } from '@/lib/model-routes';
import { fetchModelsViaPool, listEnabledProviders, type RelayProvider } from '@/lib/providers';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

interface ModelEntry {
  id: string;
  object: 'model';
  owned_by: string;
  provider: string;
  /** C-RELAY-LOG sibling: the human-facing label, on route entries only. */
  display_name?: string;
}

async function modelsForProvider(provider: RelayProvider): Promise<ModelEntry[]> {
  try {
    const response = await fetchModelsViaPool(provider);
    if (!response) return [];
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
 * C-ROUTE-RELAY: the routes a client may call, as model entries.
 *
 * A route is a model name this gateway serves itself, so it is listed even when every
 * upstream is unreachable: the pool is local configuration, not an upstream fact. The
 * catalog row `createRoute` writes is `provider='route'`, which is what makes the tier
 * matrix and the `enabled` switch below apply to a route exactly as they apply to an
 * upstream model - no second filtering rule is invented here.
 *
 * A route read failure degrades to "no route entries" instead of failing the listing.
 */
function routeEntries(): ModelEntry[] {
  try {
    return listEnabledRoutes().map((route) => ({
      id: route.publicModelId,
      object: 'model' as const,
      owned_by: 'aragon',
      provider: 'route',
      display_name: route.displayName,
    }));
  } catch (error) {
    console.error('[models] unable to read the model routes:', error);
    return [];
  }
}

/**
 * Merge the upstream catalogue with the local route entries.
 *
 * A route wins a name collision: it is the name clients are told to use, and its upstream
 * models are exactly what the pool members are called.
 */
function mergeEntries(upstream: ModelEntry[], routes: ModelEntry[]): ModelEntry[] {
  const byId = new Map<string, ModelEntry>();
  for (const entry of upstream) byId.set(entry.id, entry);
  for (const entry of routes) byId.set(entry.id, entry);
  return [...byId.values()];
}

/**
 * Aggregated model catalogue for clients: every enabled provider is asked for
 * `{baseUrl}/v1/models` and the answers are merged (OpenAI list shape) with the locally
 * configured routes, then filtered by the catalog's `enabled` switch and by the tier of
 * the presented key.
 *
 * The degradation rule is unchanged: when no upstream answers and no route is configured,
 * the response is `200 {object:'list', data: []}` rather than an error.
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
  const merged = mergeEntries(settled.flat(), routeEntries());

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

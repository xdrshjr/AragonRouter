import { fail, mapDomainError, parseJsonBody } from '@/lib/api-helpers';

/** Small helpers shared by the billing route handlers (guard -> parse -> service -> envelope). */

/** Run a handler body and turn a known domain error into its stable-coded response. */
export async function billingGuard(work: () => Response | Promise<Response>): Promise<Response> {
  try {
    return await work();
  } catch (error) {
    const mapped = mapDomainError(error);
    if (mapped) return mapped;
    throw error;
  }
}

/** Parse a JSON object body; the failure arm is the response to return. */
export async function readJsonObject(
  request: Request,
): Promise<{ ok: true; body: Record<string, unknown> } | { ok: false; response: Response }> {
  const parsed = await parseJsonBody(request);
  if (!parsed.ok) return { ok: false, response: fail(parsed.message, parsed.status) };
  return { ok: true, body: parsed.body };
}

/** `limit` query parameter as an integer, `undefined` when absent or malformed. */
export function readLimit(url: URL, fallback?: number): number | undefined {
  const raw = url.searchParams.get('limit');
  const value = raw === null ? Number.NaN : Number(raw);
  return Number.isInteger(value) && value > 0 ? value : fallback;
}

/** Optional string query parameter (`''` counts as absent). */
export function readParam(url: URL, name: string): string | undefined {
  const value = url.searchParams.get(name);
  return value === null || value === '' ? undefined : value;
}

/** Optional integer query parameter (epoch ms, limits). */
export function readIntParam(url: URL, name: string): number | undefined {
  const raw = readParam(url, name);
  if (raw === undefined) return undefined;
  const value = Number(raw);
  return Number.isInteger(value) ? value : undefined;
}

/** A CSV attachment. The file name is built by the caller from dates only, never user input. */
export function csvDownload(csv: string, fileName: string, truncated: boolean): Response {
  const headers: Record<string, string> = {
    'content-type': 'text/csv; charset=utf-8',
    'content-disposition': `attachment; filename="${fileName}"`,
    'cache-control': 'no-store',
  };
  if (truncated) headers['x-aragon-export-truncated'] = 'true';
  return new Response(csv, { status: 200, headers });
}

import { listOf } from './airports-shapes';
import { adminRequest } from './transport';

/**
 * Request helpers shared by the two files of the media plane's admin client
 * (`capability.ts`, `capability-media.ts`). Nothing here is exported through the barrel.
 */

/** Path segment encoding. */
export const enc = encodeURIComponent;

type QueryValue = string | number | undefined;

/** `?a=1&b=2` from the defined, non-empty values; `''` when there are none. */
export function toQueryString(params: Readonly<Record<string, QueryValue>>): string {
  const search = new URLSearchParams();
  for (const [name, value] of Object.entries(params)) {
    if (value !== undefined && value !== '') search.set(name, String(value));
  }
  const text = search.toString();
  return text.length > 0 ? `?${text}` : '';
}

/** A `{data, nextCursor}` list answer, normalised row by row. */
export async function readPage<T>(
  path: string,
  normalize: (raw: unknown) => T,
  signal?: AbortSignal,
): Promise<{ data: T[]; nextCursor: string | null }> {
  const { rows, nextCursor } = listOf(await adminRequest(path, { signal }), path);
  return { data: rows.map(normalize), nextCursor };
}

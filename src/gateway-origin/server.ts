import { headers } from 'next/headers';
import { getPublicBaseUrl } from '@/lib/env';
import { resolveGatewayOriginFromHeaders } from '@/shared/gateway-origin/pure';

/**
 * Server-side resolution of the origin this deployment is reachable at.
 *
 * Only a Server Component (a page, a layout or a route handler) may import this module:
 * it touches `next/headers`. Client components must use `useGatewayOrigin` and the pure
 * helpers in `src/shared/gateway-origin/pure.ts` instead.
 *
 * It lives outside `src/shared/**` on purpose. That tree holds the guarantee "no Node
 * builtins, no `next/headers`, no `@/lib`", which `tests/unit/api-docs/catalog.test.ts`
 * enforces for every module in it; this file needs both of the first two. Sitting beside
 * `src/i18n/server.ts` - which carries the same "server only" contract - keeps that
 * guarantee literally true instead of quietly exempting one folder.
 *
 * Failures fall back to `null` rather than throwing, for the same reason as
 * `resolveRequestLocale`: `headers()` throws during a static render, and a console that
 * cannot read the request should still paint the page with a "resolving" placeholder
 * instead of returning a 500.
 */

/**
 * The origin to display: the explicit `PUBLIC_BASE_URL` first, else the forwarded headers.
 *
 * The order is not opportunistic. An operator who set `PUBLIC_BASE_URL` has stated that
 * the request `Host` is *not* the address users browse to (CDN, extra proxy layer, a
 * tunnel), so their answer outranks anything this process can infer from a header.
 *
 * @returns The normalized origin, or `null` when nothing usable is available.
 */
export async function resolveRequestOrigin(): Promise<string | null> {
  const configured = getPublicBaseUrl();
  if (configured !== null) return configured;
  try {
    const headerStore = await headers();
    return resolveGatewayOriginFromHeaders({
      forwardedProto: headerStore.get('x-forwarded-proto'),
      forwardedHost: headerStore.get('x-forwarded-host'),
      host: headerStore.get('host'),
    });
  } catch {
    return null;
  }
}

/**
 * The explicitly configured `PUBLIC_BASE_URL`, for the "these two disagree" note.
 *
 * The console cannot read an environment variable itself, so the value is handed over
 * from the server alongside the request origin the browser will end up using.
 *
 * @returns The configured origin, or `null` when the variable is unset or invalid.
 */
export function resolveConfiguredOrigin(): string | null {
  return getPublicBaseUrl();
}

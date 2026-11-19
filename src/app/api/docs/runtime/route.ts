import { renderSkillRuntimeSource } from '@/shared/api-docs/runtime-source';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

/** Portable, anonymous source; no instance configuration participates. */
export function GET(request: Request): Response {
  const headers = { 'cache-control': 'no-store', 'x-content-type-options': 'nosniff',
    'content-type': 'text/javascript; charset=utf-8' };
  if (new URL(request.url).search) return new Response(JSON.stringify({
    error: { code: 'invalid_request', message: 'Query parameters are not supported' },
  }), { status: 400, headers: { ...headers, 'content-type': 'application/json' } });
  return new Response(renderSkillRuntimeSource(), { headers });
}

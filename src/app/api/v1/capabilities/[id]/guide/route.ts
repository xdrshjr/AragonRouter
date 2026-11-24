import { mediaFail } from '@/lib/api-helpers';
import {
  GUIDE_LOCALES,
  GUIDE_SHELLS,
  renderGuide,
  type GuideLocale,
} from '@/lib/agent/capability/guide';
import { resolveOrigin } from '@/lib/agent/capability/origin';
import type { ShellFlavor } from '@/lib/agent/capability/shell';
import { loadAgentConfig } from '@/lib/agent/config';
import { ensureCapabilityCatalog } from '@/lib/media/catalog';
import { isCapabilityId } from '@/lib/media/types';
import { describeCapabilitiesFor } from '@/lib/media/view';
import { withMediaCaller } from '../../../media/_shared';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

interface GuideRouteContext {
  params: Promise<{ id: string }>;
}

function readLocale(request: Request): GuideLocale | null {
  const raw = new URL(request.url).searchParams.get('lang');
  if (raw === null) return 'en';
  return (GUIDE_LOCALES as readonly string[]).includes(raw) ? (raw as GuideLocale) : null;
}

/** `?shell=` chooses the example command; an unknown value is refused, exactly like `lang`. */
function readShell(request: Request): ShellFlavor | null {
  const raw = new URL(request.url).searchParams.get('shell');
  if (raw === null) return 'posix';
  return (GUIDE_SHELLS as readonly string[]).includes(raw) ? (raw as ShellFlavor) : null;
}

/**
 * L2 of the capability cards (spec CA 7.2): the full guide of one capability as Markdown, for
 * an Agent that decides to read it. An unavailable capability still answers `200`, with the
 * reason in the Status section, so the Agent can explain it to the user. It is fetched on
 * demand and never travels inside a request body.
 *
 * @returns `200 text/markdown`, `400 invalid_request` for a bad `lang` or `shell`, `404 not_found`
 *   for an unknown id, `401` without a valid key, session or pass.
 */
export async function GET(request: Request, context: GuideRouteContext): Promise<Response> {
  return withMediaCaller(
    request,
    'capabilities.guide',
    async (caller) => {
      const { id } = await context.params;
      if (!isCapabilityId(id)) return mediaFail('not_found', 'not found', 404);
      const locale = readLocale(request);
      if (!locale) return mediaFail('invalid_request', 'lang must be en or zh-CN', 400);
      const shell = readShell(request);
      if (!shell) return mediaFail('invalid_request', 'shell must be posix or powershell', 400);
      ensureCapabilityCatalog();
      const view = describeCapabilitiesFor(caller, Date.now()).find((entry) => entry.id === id);
      if (!view) return mediaFail('not_found', 'not found', 404);
      const origin = resolveOrigin({ publicOrigin: loadAgentConfig().capability.publicOrigin, request });
      return new Response(renderGuide({ view, origin, locale, shell }), {
        status: 200,
        headers: {
          'content-type': 'text/markdown; charset=utf-8',
          'cache-control': 'no-store',
          'x-content-type-options': 'nosniff',
        },
      });
    },
    { allowPass: true },
  );
}

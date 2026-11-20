import { ok } from '@/lib/api-helpers';
import { fastModelOptions } from '@/lib/agent/admin-service';
import { withAgentAdmin } from '@/lib/agent/http';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

/** Providers (with catalog models) and model routes that can serve as the fast model. */
export async function GET(request: Request): Promise<Response> {
  return withAgentAdmin(request, () => ok(fastModelOptions()));
}

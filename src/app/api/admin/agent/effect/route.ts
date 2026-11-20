import { ok } from '@/lib/api-helpers';
import { validationError } from '@/lib/agent/errors';
import { effectDto } from '@/lib/agent/effect/service';
import { withAgentAdmin } from '@/lib/agent/http';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const DEFAULT_DAYS = 14;
const MAX_MODEL_CHARS = 200;

/** Reflection against the control group: `?days=1..90&model=<public model id, empty = all>`. */
export async function GET(request: Request): Promise<Response> {
  return withAgentAdmin(request, (incoming) => {
    const params = new URL(incoming.url).searchParams;
    const rawDays = params.get('days');
    const days = rawDays === null || rawDays === '' ? DEFAULT_DAYS : Number(rawDays);
    if (!Number.isInteger(days) || days < 1 || days > 90) {
      throw validationError('days', 'days must be an integer from 1 to 90');
    }
    const model = (params.get('model') ?? '').trim();
    if (model.length > MAX_MODEL_CHARS) throw validationError('model', 'model is too long');
    return ok(effectDto(days, model === '' ? null : model));
  });
}

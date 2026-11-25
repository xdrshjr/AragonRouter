import { ok } from '@/lib/api-helpers';
import { SkillError } from '@/lib/agent/skills/errors';
import { withSkillAdmin } from '@/lib/agent/skills/http';
import { statsOf } from '@/lib/agent/skills/service';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const DAY_WINDOWS = ['7', '30', '90'] as const;

type DayWindow = 7 | 30 | 90;

/** The window is one of three fixed sizes; the daily aggregation is bounded by it. */
function readDays(params: URLSearchParams): DayWindow {
  const raw = params.get('days');
  if (raw === null || raw === '') return 7;
  if ((DAY_WINDOWS as readonly string[]).includes(raw)) return Number(raw) as DayWindow;
  throw new SkillError('SKILL_VALIDATION', `days must be one of ${DAY_WINDOWS.join(', ')}`, {
    field: 'days',
  });
}

/** Hints, fetches and unmet looks per day, plus the totals and the ten busiest skills. */
export async function GET(request: Request): Promise<Response> {
  return withSkillAdmin(request, async (incoming) => {
    const days = readDays(new URL(incoming.url).searchParams);
    return ok(statsOf(days));
  });
}

import { buildDocResponse } from '@/lib/api-docs/http';

export const runtime = 'nodejs';

/** Public Agent Skill entry with a relative reference link. */
export function GET(request: Request): Response { return buildDocResponse(request, 'skill'); }

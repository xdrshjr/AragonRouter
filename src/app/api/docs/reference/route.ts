import { buildDocResponse } from '@/lib/api-docs/http';

export const runtime = 'nodejs';

/** Public portable API reference. It does not probe or initialize any business service. */
export function GET(request: Request): Response { return buildDocResponse(request, 'reference'); }

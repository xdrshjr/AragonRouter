import { buildDocResponse } from '@/lib/api-docs/http';

export const runtime = 'nodejs';

/** Public document package metadata, measured from the actual UTF-8 response bytes. */
export function GET(request: Request): Response { return buildDocResponse(request, 'manifest'); }

import { validationError } from '@/lib/agent/errors';
import { downloadResponse, withAgentMember } from '@/lib/agent/http';
import { exportMemoriesJson, exportMemoriesMarkdown } from '@/lib/agent/memory/transfer';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

/** Download the member's memories as JSON or Markdown (`?format=`); never cacheable. */
export async function GET(request: Request): Promise<Response> {
  return withAgentMember(request, (incoming, auth) => {
    const format = new URL(incoming.url).searchParams.get('format') ?? 'json';
    if (format === 'markdown') {
      return downloadResponse(
        exportMemoriesMarkdown(auth.user.id),
        'aragon-memories.md',
        'text/markdown; charset=utf-8',
      );
    }
    if (format !== 'json') throw validationError('format', 'format must be json or markdown');
    return downloadResponse(
      exportMemoriesJson(auth.user.id),
      'aragon-memories.json',
      'application/json; charset=utf-8',
    );
  });
}

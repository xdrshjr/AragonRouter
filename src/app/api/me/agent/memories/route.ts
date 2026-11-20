import { ok, okList } from '@/lib/api-helpers';
import { loadAgentConfig } from '@/lib/agent/config';
import { assertNotDisabled, readBody, readChoice, readPage, withAgentMember } from '@/lib/agent/http';
import { readMemoryInput } from '@/lib/agent/member-input';
import { createMemory, listMemories } from '@/lib/agent/memory/repository';
import { keyNamesOf, toMemoryDto } from '@/lib/agent/view';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const LOADS = ['pinned', 'auto', 'manual'] as const;

/** The member's active memories (pending ones live in the inbox). */
export async function GET(request: Request): Promise<Response> {
  return withAgentMember(request, (incoming, auth) => {
    const params = new URL(incoming.url).searchParams;
    const page = readPage(params);
    const result = listMemories(auth.user.id, {
      load: readChoice(params, 'load', LOADS),
      q: params.get('q')?.trim() || undefined,
      limit: page.limit,
      cursor: page.cursor,
    });
    const keys = keyNamesOf(auth.user.id);
    return okList(result.rows.map((memory) => toMemoryDto(memory, keys)), result.nextCursor);
  });
}

/** Save a memory by hand (active at once). */
export async function POST(request: Request): Promise<Response> {
  return withAgentMember(request, async (incoming, auth) => {
    assertNotDisabled(auth.user.id);
    const input = readMemoryInput(auth.user.id, await readBody(incoming));
    const memory = createMemory(auth.user.id, input, {
      perUserCap: loadAgentConfig().memory.perUserCap,
    });
    return ok(toMemoryDto(memory, keyNamesOf(auth.user.id)), 201);
  });
}

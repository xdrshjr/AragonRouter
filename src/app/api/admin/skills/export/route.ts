import { withSkillAdmin } from '@/lib/agent/skills/http';
import { downloadResponse } from '@/lib/agent/http';
import { exportSkillPack } from '@/lib/agent/skills/transfer';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

/** `?ids=a,b,c` limits the bundle; without it every platform skill is exported. */
function readIds(raw: string | null): string[] {
  if (raw === null) return [];
  return raw
    .split(',')
    .map((id) => id.trim())
    .filter((id) => id.length > 0);
}

/** The file name carries the UTC day so two downloads never look alike in a folder listing. */
function dayStamp(): string {
  return new Date().toISOString().slice(0, 10);
}

/** The platform library as a `aragon-skill` bundle (a download, never a JSON envelope). */
export async function GET(request: Request): Promise<Response> {
  return withSkillAdmin(request, async (incoming) => {
    const pack = exportSkillPack(null, readIds(new URL(incoming.url).searchParams.get('ids')));
    return downloadResponse(
      JSON.stringify(pack),
      `aragon-skills-${dayStamp()}.json`,
      'application/json; charset=utf-8',
    );
  });
}

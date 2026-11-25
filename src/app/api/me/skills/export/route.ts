import { downloadResponse } from '@/lib/agent/http';
import { withSkillMember } from '@/lib/agent/skills/http';
import { exportSkillPack } from '@/lib/agent/skills/transfer';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

/** `?ids=a,b,c` narrows the pack; without it the whole library goes out. */
function readIds(request: Request): string[] {
  const raw = new URL(request.url).searchParams.get('ids');
  if (raw === null) return [];
  return raw
    .split(',')
    .map((id) => id.trim())
    .filter((id) => id.length > 0);
}

/** Download the caller's skills as a portable JSON pack (`aragon-skills-YYYY-MM-DD.json`). */
export async function GET(request: Request): Promise<Response> {
  return withSkillMember(request, (incoming, auth) => {
    const pack = exportSkillPack(auth.user.id, readIds(incoming));
    const day = new Date(pack.exportedAt).toISOString().slice(0, 10);
    return downloadResponse(
      JSON.stringify(pack),
      `aragon-skills-${day}.json`,
      'application/json; charset=utf-8',
    );
  });
}

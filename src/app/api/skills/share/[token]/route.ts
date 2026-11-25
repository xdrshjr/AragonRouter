/**
 * Public read of one shared skill (spec SK §7.5, AC-SK-19).
 *
 * No session and no api key: the token is the only credential. Expired, revoked, exhausted,
 * archived and unknown tokens all answer the same 404, so a link is never an existence oracle.
 * The body is the same Markdown the keyed route serves and never carries the owner, an internal
 * id, a counter or an attachment.
 */
import { buildSkillMarkdown } from '@/lib/agent/skills/frontmatter';
import { resolveShareToken } from '@/lib/agent/skills/shares';
import { jsonResponse } from '@/lib/api-helpers';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

interface ShareRouteContext {
  params: Promise<{ token: string }>;
}

function notFound(): Response {
  return jsonResponse({ error: { message: 'not found', code: 'SKILL_NOT_FOUND' } }, 404);
}

/**
 * `GET /api/skills/share/{token}` - the skill behind a read-only link.
 *
 * @returns `200 text/markdown` with `cache-control: no-store` and the two headers that keep a
 *   shared link out of caches and search engines; `404 {error:{message:'not found',
 *   code:'SKILL_NOT_FOUND'}}` for every unusable token.
 */
export async function GET(_request: Request, context: ShareRouteContext): Promise<Response> {
  const { token } = await context.params;
  const resolved = resolveShareToken(token);
  if (!resolved) return notFound();

  const skill = resolved.skill;
  const markdown = buildSkillMarkdown({
    name: skill.name,
    description: skill.description,
    whenToUse: skill.whenToUse,
    license: skill.license,
    tags: skill.tags,
    frontmatter: skill.frontmatter,
    body: skill.body,
  });
  return new Response(markdown, {
    status: 200,
    headers: {
      'content-type': 'text/markdown; charset=utf-8',
      'cache-control': 'no-store',
      'referrer-policy': 'no-referrer',
      'x-robots-tag': 'noindex, nofollow',
    },
  });
}

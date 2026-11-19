import { DEFAULT_LOCALE, type Locale } from '@/i18n/types';
import { buildDocManifest } from './artifacts';
import { renderReferenceMarkdown } from '@/shared/api-docs/markdown';
import { renderSkillMarkdown } from '@/shared/api-docs/skill';

export interface DocQuery { locale: Locale; download: boolean; }

/** Exact public-query whitelist; malformed and duplicated values are rejected. */
export function parseDocQuery(url: URL, allowDownload: boolean): DocQuery {
  const allowed = allowDownload ? ['lang', 'download'] : ['lang'];
  for (const key of url.searchParams.keys()) {
    if (!allowed.includes(key) || url.searchParams.getAll(key).length !== 1) {
      throw new Error('Unknown or repeated documentation parameter');
    }
  }
  const locale = url.searchParams.get('lang') ?? DEFAULT_LOCALE;
  if (locale !== 'en' && locale !== 'zh-CN') throw new Error('Unsupported documentation language');
  const download = url.searchParams.get('download');
  if (download !== null && download !== '1') throw new Error('download must be 1');
  return { locale, download: download === '1' };
}

/** Public deterministic response; authentication headers deliberately have no effect. */
export function buildDocResponse(
  request: Request, kind: 'skill' | 'reference' | 'manifest',
): Response {
  const headers = new Headers({
    'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff',
  });
  let query: DocQuery;
  try { query = parseDocQuery(new URL(request.url), kind !== 'manifest'); }
  catch {
    headers.set('Content-Type', 'application/json; charset=utf-8');
    return new Response(JSON.stringify({ error: { code: 'invalid_request',
      message: 'Invalid documentation query parameters' } }), { status: 400, headers });
  }
  if (kind === 'manifest') {
    headers.set('Content-Type', 'application/json; charset=utf-8');
    return new Response(JSON.stringify(buildDocManifest(query.locale)), { headers });
  }
  headers.set('Content-Type', 'text/markdown; charset=utf-8');
  if (query.download) {
    const file = kind === 'skill' ? 'SKILL.md' : `aragon-router-api.${query.locale}.md`;
    headers.set('Content-Disposition', `attachment; filename="${file}"`);
  }
  const body = kind === 'skill'
    ? renderSkillMarkdown(query.locale) : renderReferenceMarkdown(query.locale);
  return new Response(body, { headers });
}

import { createHash } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { getApiDocSections, getDocOperations, DOCS_VERSION } from '@/shared/api-docs/catalog';
import { renderReferenceMarkdown, renderDocSectionMarkdown } from '@/shared/api-docs/markdown';
import { renderSkillMarkdown } from '@/shared/api-docs/skill';
import { buildDocManifest } from '@/lib/api-docs/artifacts';
import { GET as getReference } from '@/app/api/docs/reference/route';
import { GET as getSkill } from '@/app/api/docs/skill/route';
import { GET as getManifest } from '@/app/api/docs/manifest/route';
import { GET as getRuntime } from '@/app/api/docs/runtime/route';
import { renderSkillRuntimeSource } from '@/shared/api-docs/runtime-source';

describe('public portable reference exports', () => {
  it('exports exactly the hashed portable runtime and rejects every query', async () => {
    const body = renderSkillRuntimeSource();
    const manifest = buildDocManifest('en');
    expect(manifest.runtime?.bytes).toBe(Buffer.byteLength(body));
    expect(manifest.runtime?.sha256).toBe(createHash('sha256').update(body).digest('hex'));
    expect(await getRuntime(new Request('http://localhost/api/docs/runtime')).text()).toBe(body);
    expect(getRuntime(new Request('http://localhost/api/docs/runtime?lang=en')).status).toBe(400);
    expect(body).not.toContain('DATABASE_PATH');
  });
  for (const locale of ['en', 'zh-CN'] as const) {
    it(`renders complete stable ${locale} artifacts with real hashes`, () => {
      const reference = renderReferenceMarkdown(locale);
      const skill = renderSkillMarkdown(locale);
      const manifest = buildDocManifest(locale);
      expect(reference).toContain(`docsVersion: ${DOCS_VERSION}`);
      expect(skill).toContain('name: aragon-router-api');
      expect(skill).toContain(`version: "${DOCS_VERSION}"`);
      expect(skill).toContain('references/api-reference.md');
      expect(skill.split('\n').length).toBeLessThanOrEqual(200);
      for (const section of getApiDocSections()) {
        expect(reference).toContain(`<a id="${section.id}"></a>`);
        expect(reference).toContain(renderDocSectionMarkdown(section, locale).trim());
      }
      for (const operation of getDocOperations()) {
        expect(reference).toContain(`${operation.method} ${operation.path}`);
      }
      for (const [name, body, maximum] of [
        ['skill', skill, 32768], ['reference', reference, 262144],
      ] as const) {
        expect(Buffer.byteLength(body)).toBeLessThanOrEqual(maximum);
        expect(body.endsWith('\n')).toBe(true);
        expect(body.endsWith('\n\n')).toBe(false);
        expect(body).not.toContain('\r');
        expect(manifest.artifacts[name].bytes).toBe(Buffer.byteLength(body));
        expect(manifest.artifacts[name].sha256)
          .toBe(createHash('sha256').update(body).digest('hex'));
      }
      expect(reference).not.toContain('process.env.DATABASE_PATH');
      expect(reference).not.toContain('ar-live-');
      console.log(locale, 'bytes', manifest.artifacts.reference.bytes,
        'docsVersion', manifest.docsVersion, manifest.artifacts.reference.sha256);
    });
  }

  it('serves identical anonymous content regardless of credentials or locale cookies', async () => {
    for (const handler of [getReference, getSkill, getManifest]) {
      const anonymous = await handler(new Request('http://localhost/api/docs/reference?lang=en'));
      const withKey = await handler(new Request('http://localhost/api/docs/reference?lang=en', {
        headers: { Cookie: 'aragon_locale=zh-CN; session=untrusted',
          Authorization: 'Bearer example-invalid' },
      }));
      expect(anonymous.status).toBe(200);
      expect(await anonymous.text()).toBe(await withKey.text());
      expect(anonymous.headers.get('cache-control')).toBe('no-store');
      expect(anonymous.headers.get('x-content-type-options')).toBe('nosniff');
      expect(anonymous.headers.has('set-cookie')).toBe(false);
    }
  });

  it('rejects invalid, repeated and unknown parameters and uses fixed download names', async () => {
    for (const query of ['lang=fr', 'lang=en&lang=en', 'download=0', 'unknown=1',
      'download=1&download=1', 'baseUrl=https://evil.example']) {
      const response = await getReference(new Request(
        'http://localhost/api/docs/reference?' + query));
      expect(response.status, query).toBe(400);
      expect(await response.json()).toMatchObject({ error: { code: 'invalid_request' } });
    }
    expect((await getManifest(new Request('http://localhost/api/docs/manifest?download=1'))).status)
      .toBe(400);
    const reference = await getReference(new Request('http://localhost/api/docs/reference?' +
      'lang=zh-CN&download=1'));
    expect(reference.headers.get('content-disposition'))
      .toBe('attachment; filename="aragon-router-api.zh-CN.md"');
    expect(reference.headers.get('content-type')).toBe('text/markdown; charset=utf-8');
    const defaultResponse = await getSkill(new Request('http://localhost/api/docs/skill'));
    expect(await defaultResponse.text()).toBe(renderSkillMarkdown('en'));
  });
});

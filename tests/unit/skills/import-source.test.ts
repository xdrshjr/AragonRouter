import { describe, expect, it } from 'vitest';
import { extractPlainText, fetchSource } from '@/lib/agent/skills/import/source';
import { SkillError } from '@/lib/agent/skills/errors';

const PUBLIC_LOOKUP = (async () => [{ address: '93.184.216.34', family: 4 }]) as never;

function html(body: string, status = 200, type = 'text/html; charset=utf-8'): Response {
  return new Response(body, { status, headers: { 'content-type': type } });
}

describe('web import: fetching the source (AC-SK-21)', () => {
  it('refuses a loopback, a file URL and a private address before any request', async () => {
    for (const url of ['http://127.0.0.1/x', 'http://localhost/x', 'file:///etc/passwd', 'ftp://example.test/x']) {
      await expect(fetchSource(url, { lookup: PUBLIC_LOOKUP })).rejects.toBeInstanceOf(SkillError);
    }
    const long = `https://example.test/${'a'.repeat(3000)}`;
    await expect(fetchSource(long, { lookup: PUBLIC_LOOKUP })).rejects.toBeInstanceOf(SkillError);
  });

  it('refuses a host that resolves to a private address', async () => {
    const privateLookup = (async () => [{ address: '10.0.0.5', family: 4 }]) as never;
    await expect(
      fetchSource('https://internal.test/x', { lookup: privateLookup, fetchImpl: (async () => html('x')) as never }),
    ).rejects.toBeInstanceOf(SkillError);
  });

  it('strips scripts, styles, comments and tags from an HTML page', async () => {
    const page = [
      '<!doctype html><html><head><style>body{color:red}</style>',
      '<script>alert(1)</script></head>',
      '<body><!-- hidden --><h1>Weekly &amp; report</h1><p>Read the template.</p></body></html>',
    ].join('');
    const fetched = await fetchSource('https://example.test/page', {
      lookup: PUBLIC_LOOKUP,
      fetchImpl: (async () => html(page)) as never,
    });
    expect(fetched.text).toContain('Weekly & report');
    expect(fetched.text).toContain('Read the template.');
    expect(fetched.text).not.toContain('script');
    expect(fetched.text).not.toContain('<');
  });

  it('refuses a content type it cannot read and a page larger than the cap', async () => {
    await expect(
      fetchSource('https://example.test/x', {
        lookup: PUBLIC_LOOKUP,
        fetchImpl: (async () => html('binary', 200, 'image/png')) as never,
      }),
    ).rejects.toMatchObject({ details: { code: 'unsupported_content_type' } });
    const huge = 'x'.repeat(300 * 1024);
    await expect(
      fetchSource('https://example.test/x', {
        lookup: PUBLIC_LOOKUP,
        fetchImpl: (async () => html(huge, 200, 'text/plain')) as never,
      }),
    ).rejects.toMatchObject({ details: { code: 'fetch_too_large' } });
  });

  it('reports a failing status as fetch_failed', async () => {
    await expect(
      fetchSource('https://example.test/missing', {
        lookup: PUBLIC_LOOKUP,
        fetchImpl: (async () => html('nope', 404, 'text/plain')) as never,
      }),
    ).rejects.toMatchObject({ details: { code: 'fetch_failed' } });
  });

  it('refuses the cloud metadata address and stops after the second redirect', async () => {
    // 169.254.169.254 is the address that answers with instance credentials on AWS/GCP/Aliyun:
    // an import must never be able to reach it (spec SK R-SK-3).
    await expect(
      fetchSource('http://169.254.169.254/latest/meta-data/', {
        lookup: PUBLIC_LOOKUP,
        fetchImpl: (async () => html('credentials')) as never,
      }),
    ).rejects.toBeInstanceOf(SkillError);
    const hops: string[] = [];
    const redirecting = (async (input: string | URL | Request) => {
      const raw = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
      hops.push(new URL(raw).pathname);
      return new Response(null, { status: 302, headers: { location: `/hop${hops.length + 1}` } });
    }) as never;
    // The first request plus two followed redirects; the third redirect is refused, so no
    // fourth request is ever made.
    await expect(
      fetchSource('https://example.test/hop1', { lookup: PUBLIC_LOOKUP, fetchImpl: redirecting }),
    ).rejects.toMatchObject({ code: 'SKILL_URL_REJECTED' });
    expect(hops).toEqual(['/hop1', '/hop2', '/hop3']);
  });

  it('refuses a page that declares no content type at all', async () => {
    await expect(
      fetchSource('https://example.test/x', {
        lookup: PUBLIC_LOOKUP,
        fetchImpl: (async () =>
          new Response('<html>hi</html>', { status: 200, headers: { 'content-type': '' } })) as never,
      }),
    ).rejects.toMatchObject({ details: { code: 'unsupported_content_type' } });
  });

  it('caps the extracted text at the source ceiling', () => {
    const long = `<p>${'word '.repeat(20000)}</p>`;
    expect(extractPlainText(long).length).toBeLessThanOrEqual(24000);
  });
});

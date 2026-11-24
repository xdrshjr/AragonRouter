/**
 * The landing page's language switch (`src/i18n/locale-action.ts`).
 *
 * `tests/unit/landing/structure.test.ts` only proves the footer *holds* the form; nothing
 * proved what the action does with it. That gap hid a real defect: an unknown `locale` or an
 * edited `next` used to fall through to a cookie write, so a forged POST could reset a
 * reader's stored language. The contract below is the one `docs/plans/landing-visual-refresh/
 * spec.md` AC-13 states - a rejected form writes nothing and goes to `/`.
 *
 * `next/headers` and `next/navigation` are mocked because this is a server-only module: the
 * cookie store records calls, and `redirect` throws a sentinel the way `NEXT_REDIRECT` does.
 */

import { beforeEach, describe, expect, it, vi } from 'vitest';

const cookieSet = vi.fn();
const headerGet = vi.fn<(name: string) => string | null>(() => null);

vi.mock('next/headers', () => ({
  cookies: async () => ({ set: cookieSet }),
  headers: async () => ({ get: headerGet }),
}));

class RedirectSignal extends Error {
  constructor(readonly target: string) {
    super(`redirect:${target}`);
  }
}

vi.mock('next/navigation', () => ({
  redirect: (target: string) => {
    throw new RedirectSignal(target);
  },
}));

const { switchLandingLocale } = await import('@/i18n/locale-action');

/** The two fields the footer's form really sends. */
function form(fields: Record<string, string>): FormData {
  const data = new FormData();
  for (const [name, value] of Object.entries(fields)) data.append(name, value);
  return data;
}

/** Run the action and return where it sent the visitor (it always redirects). */
async function run(data: FormData): Promise<string> {
  try {
    await switchLandingLocale(data);
  } catch (error) {
    if (error instanceof RedirectSignal) return error.target;
    throw error;
  }
  throw new Error('the action returned instead of redirecting');
}

beforeEach(() => {
  cookieSet.mockClear();
  headerGet.mockReset();
  headerGet.mockReturnValue(null);
});

describe('switchLandingLocale', () => {
  it('writes the cookie and returns to the page that asked', async () => {
    const target = await run(form({ locale: 'zh-CN', next: '/' }));

    expect(target).toBe('/');
    expect(cookieSet).toHaveBeenCalledTimes(1);
    expect(cookieSet).toHaveBeenCalledWith('aragon_locale', 'zh-CN', {
      path: '/',
      maxAge: expect.any(Number),
      sameSite: 'lax',
      secure: false,
    });
  });

  it('normalises the regional tags a browser can send', async () => {
    await run(form({ locale: 'zh-Hans-CN', next: '/' }));
    expect(cookieSet.mock.calls[0]?.[1]).toBe('zh-CN');
  });

  it('writes nothing when the locale is not one we ship', async () => {
    // A forged value must not overwrite the language the reader already chose.
    const target = await run(form({ locale: 'klingon', next: '/' }));

    expect(target).toBe('/');
    expect(cookieSet).not.toHaveBeenCalled();
  });

  it('writes nothing when `next` points off-site', async () => {
    for (const next of ['//evil.test', '/\\evil.test', 'https://evil.test/', '/a\\b']) {
      cookieSet.mockClear();
      const target = await run(form({ locale: 'en', next }));

      expect(target, next).toBe('/');
      expect(cookieSet, next).not.toHaveBeenCalled();
    }
  });

  it('accepts a local path and follows it', async () => {
    const target = await run(form({ locale: 'en', next: '/console/docs' }));
    expect(target).toBe('/console/docs');
    expect(cookieSet).toHaveBeenCalledTimes(1);
  });

  it('treats a missing `next` as the site root', async () => {
    const target = await run(form({ locale: 'en' }));
    expect(target).toBe('/');
    expect(cookieSet).toHaveBeenCalledTimes(1);
  });

  it('marks the cookie Secure when the proxy says the request was HTTPS', async () => {
    headerGet.mockImplementation((name) =>
      name === 'x-forwarded-proto' ? 'https,http' : null,
    );

    await run(form({ locale: 'en', next: '/' }));

    expect(cookieSet.mock.calls[0]?.[2]).toMatchObject({ secure: true });
  });

  it('keeps the cookie non-Secure on plain HTTP, so a LAN deployment still switches', async () => {
    headerGet.mockImplementation((name) => (name === 'x-forwarded-proto' ? 'http' : null));

    await run(form({ locale: 'zh-CN', next: '/' }));

    expect(cookieSet.mock.calls[0]?.[2]).toMatchObject({ secure: false });
  });
});

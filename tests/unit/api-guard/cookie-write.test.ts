import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { DELETE as deleteUserRoute } from '@/app/api/admin/users/[id]/route';
import { POST as createKeyRoute } from '@/app/api/admin/keys/route';
import { POST as logoutRoute } from '@/app/api/auth/logout/route';
import {
  authorizeMediaCaller,
  withAdmin,
  withAuth,
  type AuthHandler,
} from '@/lib/api-helpers';
import { queryOne } from '@/lib/db';
import { getUserById } from '@/lib/users';
import {
  adminHeaders,
  createMemberUser,
  memberHeaders,
  prepareTestEnv,
  routeContext,
} from '../test-helpers';

/**
 * AC-41 (RT-3): the cross-site write guard lives in `withAdmin` / `withAuth`, applies only to
 * a session token carried by a Cookie, and leaves `Authorization: Bearer` alone.
 */

type Wrapper = (request: Request, handler: AuthHandler) => Promise<Response>;

const WRAPPERS: ReadonlyArray<[string, Wrapper]> = [
  ['withAdmin', withAdmin],
  ['withAuth', withAuth],
];
const SITES: ReadonlyArray<string | undefined> = [
  undefined,
  'same-origin',
  'none',
  'same-site',
  'cross-site',
  'garbage',
];
const METHODS = ['GET', 'POST', 'PATCH', 'DELETE'] as const;
const TRUSTED_SITES = new Set<string | undefined>([undefined, 'same-origin', 'none']);

function bearerOf(cookieHeaders: Record<string, string>): Record<string, string> {
  const token = (cookieHeaders.cookie ?? '').split('=')[1] ?? '';
  return { authorization: `Bearer ${token}` };
}

function build(method: string, headers: Record<string, string>, body?: string): Request {
  return new Request('http://gateway.test/api/admin/anything', { method, headers, body });
}

describe('the cross-site write guard of the console wrappers (AC-41)', () => {
  beforeEach(() => {
    prepareTestEnv();
  });
  afterEach(() => vi.restoreAllMocks());

  for (const [wrapperName, wrapper] of WRAPPERS) {
    describe(wrapperName, () => {
      for (const method of METHODS) {
        for (const site of SITES) {
          for (const source of ['cookie', 'bearer'] as const) {
            const label = `${method}_${site ?? 'no_header'}_via_${source}`;
            const refused = source === 'cookie' && method !== 'GET' && !TRUSTED_SITES.has(site);
            it(`${refused ? 'refuses' : 'runs_the_handler_for'}_${label}`, async () => {
              const cookie = adminHeaders();
              const credential = source === 'cookie' ? cookie : bearerOf(cookie);
              const headers = site === undefined ? credential : { ...credential, 'sec-fetch-site': site };
              const handler = vi.fn(async () => new Response('ran', { status: 200 }));
              const response = await wrapper(build(method, headers), handler);
              if (refused) {
                expect(response.status).toBe(401);
                expect(await response.json()).toEqual({ error: { message: 'unauthorized' } });
                expect(handler).not.toHaveBeenCalled();
              } else {
                expect(response.status).toBe(200);
                expect(handler).toHaveBeenCalledTimes(1);
              }
            });
          }
        }
      }
    });
  }

  describe('the body type of a cookie write', () => {
    const ACCEPTED = ['application/json', 'application/json; charset=utf-8'];
    const REFUSED: ReadonlyArray<string | undefined> = ['text/plain', 'application/x-www-form-urlencoded', undefined];

    for (const [wrapperName, wrapper] of WRAPPERS) {
      for (const contentType of ACCEPTED) {
        it(`${wrapperName}_lets_a_cookie_write_declared_as_${contentType.replace(/\W+/g, '_')}_through`, async () => {
          const headers = { ...adminHeaders(), 'content-type': contentType, 'content-length': '2' };
          const response = await wrapper(build('POST', headers, '{}'), async () => new Response('ran'));
          expect(response.status).toBe(200);
        });
      }
      for (const contentType of REFUSED) {
        it(`${wrapperName}_answers_400_to_a_cookie_write_declared_as_${contentType ?? 'nothing'}`, async () => {
          const base = { ...adminHeaders(), 'content-length': '2' };
          const headers = contentType === undefined ? base : { ...base, 'content-type': contentType };
          const request = new Request('http://gateway.test/api/admin/anything', {
            method: 'POST',
            headers,
            body: new Blob(['{}']),
          });
          const handler = vi.fn(async () => new Response('ran'));
          const response = await wrapper(request, handler);
          expect(response.status).toBe(400);
          expect((await response.json()).error.message).toMatch(/application\/json/);
          expect(handler).not.toHaveBeenCalled();
        });
      }
      it(`${wrapperName}_gives_a_guest_the_401_and_not_the_400`, async () => {
        const headers = { 'content-type': 'text/plain', 'content-length': '2' };
        const response = await wrapper(build('POST', headers, '{}'), async () => new Response('ran'));
        expect(response.status).toBe(401);
      });
      it(`${wrapperName}_does_not_apply_the_body_rule_to_a_bearer_session_token`, async () => {
        const headers = { ...bearerOf(adminHeaders()), 'content-type': 'text/plain', 'content-length': '2' };
        const response = await wrapper(build('POST', headers, '{}'), async () => new Response('ran'));
        expect(response.status).toBe(200);
      });
    }
  });
});

describe('the edge forms of the guard, with every answer written out (AC-41)', () => {
  beforeEach(() => {
    prepareTestEnv();
  });
  afterEach(() => vi.restoreAllMocks());

  /** What each wrapper answers to one request, as `[wrapper name, status]` pairs. */
  async function statusesOf(method: string, headers: Record<string, string>): Promise<number[]> {
    const statuses: number[] = [];
    for (const [, wrapper] of WRAPPERS) {
      const request = build(method, headers);
      statuses.push((await wrapper(request, async () => new Response('ran'))).status);
    }
    return statuses;
  }

  it('judges_a_request_that_carries_both_a_cookie_and_a_bearer_token_as_cookie_carried', async () => {
    // Adding a header must not be a way around the guard: the cookie is still attached.
    const both = { ...adminHeaders(), ...bearerOf(adminHeaders()), 'sec-fetch-site': 'same-site' };
    expect(await statusesOf('POST', both)).toEqual([401, 401]);
  });

  it('reads_the_fetch_site_without_regard_to_case_or_surrounding_blanks', async () => {
    const trusted = { ...adminHeaders(), 'sec-fetch-site': '  Same-Origin ' };
    const hostile = { ...adminHeaders(), 'sec-fetch-site': ' CROSS-SITE ' };
    expect(await statusesOf('DELETE', trusted)).toEqual([200, 200]);
    expect(await statusesOf('DELETE', hostile)).toEqual([401, 401]);
  });

  it('refuses_an_empty_fetch_site_value_instead_of_reading_it_as_absent', async () => {
    const empty = { ...adminHeaders(), 'sec-fetch-site': '' };
    expect(await statusesOf('POST', empty)).toEqual([401, 401]);
  });

  it('guards_put_like_the_other_state_changing_methods', async () => {
    const sameSite = { ...adminHeaders(), 'sec-fetch-site': 'same-site' };
    expect(await statusesOf('PUT', sameSite)).toEqual([401, 401]);
  });

  it('lets_a_head_request_through_whatever_site_it_comes_from', async () => {
    const crossSite = { ...adminHeaders(), 'sec-fetch-site': 'cross-site' };
    expect(await statusesOf('HEAD', crossSite)).toEqual([200, 200]);
  });
});

describe('real console routes under the cross-site write guard (AC-41)', () => {
  beforeEach(() => {
    prepareTestEnv();
  });
  afterEach(() => vi.restoreAllMocks());

  it('does_not_delete_an_account_for_a_same_site_cookie_request', async () => {
    const member = createMemberUser('victim');
    const request = new Request(`http://gateway.test/api/admin/users/${member.id}`, {
      method: 'DELETE',
      headers: { ...adminHeaders(), 'sec-fetch-site': 'same-site' },
    });
    const response = await deleteUserRoute(request, routeContext({ id: member.id }));
    expect(response.status).toBe(401);
    expect(getUserById(member.id)).not.toBeNull();
  });

  it('deletes_the_account_when_the_request_is_same_origin', async () => {
    const member = createMemberUser('victim');
    const request = new Request(`http://gateway.test/api/admin/users/${member.id}`, {
      method: 'DELETE',
      headers: { ...adminHeaders(), 'sec-fetch-site': 'same-origin' },
    });
    const response = await deleteUserRoute(request, routeContext({ id: member.id }));
    expect(response.status).toBe(200);
    expect(getUserById(member.id)).toBeNull();
  });

  it('does_not_create_a_key_from_a_text_plain_cross_origin_post', async () => {
    const request = new Request('http://gateway.test/api/admin/keys', {
      method: 'POST',
      headers: { ...adminHeaders(), 'content-type': 'text/plain', 'content-length': '15' },
      body: '{"name":"evil"}',
    });
    const response = await createKeyRoute(request);
    expect(response.status).toBe(400);
    expect(queryOne('SELECT id FROM api_keys WHERE name = ?', ['evil'])).toBeUndefined();
  });
});

describe('POST /api/auth/logout under the cross-site write guard (AC-41, RX-14)', () => {
  beforeEach(() => {
    prepareTestEnv();
  });
  afterEach(() => vi.restoreAllMocks());

  function revokedAt(cookie: string): number | null {
    const sessionId = cookie.split('=')[1]?.split('.')[0] ?? '';
    return queryOne<{ revoked_at: number | null }>(
      'SELECT revoked_at FROM user_sessions WHERE id = ?',
      [sessionId],
    )?.revoked_at ?? null;
  }

  it('signs_out_a_same_origin_request_and_clears_the_cookie', async () => {
    const session = memberHeaders();
    const headers = { ...session, 'sec-fetch-site': 'same-origin' };
    const response = await logoutRoute(new Request('http://gateway.test/api/auth/logout', { method: 'POST', headers }));
    expect(response.status).toBe(200);
    expect(response.headers.get('set-cookie')).toMatch(/Max-Age=0/i);
    expect(revokedAt(session.cookie ?? '')).not.toBeNull();
  });

  it('keeps_answering_200_to_a_guest_without_any_cookie', async () => {
    const headers = { 'sec-fetch-site': 'same-site' };
    const response = await logoutRoute(new Request('http://gateway.test/api/auth/logout', { method: 'POST', headers }));
    expect(response.status).toBe(200);
  });

  it('refuses_a_same_site_cookie_logout_and_leaves_the_session_alive', async () => {
    const session = memberHeaders();
    const headers = { ...session, 'sec-fetch-site': 'same-site' };
    const response = await logoutRoute(new Request('http://gateway.test/api/auth/logout', { method: 'POST', headers }));
    expect(response.status).toBe(401);
    expect(response.headers.get('set-cookie')).toBeNull();
    expect(revokedAt(session.cookie ?? '')).toBeNull();
  });
});

describe('the media surface and a bearer session token (AC-41, RX-14)', () => {
  beforeEach(() => {
    prepareTestEnv();
  });
  afterEach(() => vi.restoreAllMocks());

  const MEDIA_WRITE = 'http://gateway.test/api/v1/media/search/images';

  it('refuses_a_same_site_write_carried_by_the_cookie', () => {
    const headers = { ...memberHeaders(), 'sec-fetch-site': 'same-site' };
    const result = authorizeMediaCaller(new Request(MEDIA_WRITE, { method: 'POST', headers }));
    expect(result.ok).toBe(false);
  });

  // IM-55: the spec (RX-14) expected a bearer session token to be a way in on this surface that
  // the guard no longer blocks. It never was one: a bearer header here is read as an api key.
  it.each(['same-origin', 'same-site', undefined])(
    'treats_a_bearer_session_token_as_an_unknown_api_key_whatever_the_site_is_%s',
    (site) => {
      const base = bearerOf(memberHeaders());
      const headers = site === undefined ? base : { ...base, 'sec-fetch-site': site };
      const result = authorizeMediaCaller(new Request(MEDIA_WRITE, { method: 'POST', headers }));
      expect(result.ok).toBe(false);
      if (!result.ok) expect(result.response.status).toBe(401);
    },
  );
});

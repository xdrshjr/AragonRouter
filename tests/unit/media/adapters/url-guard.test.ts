import { describe, expect, it, vi } from 'vitest';
import { DIRECT_ATTEMPT, EgressError } from '@/lib/egress';
import type { EgressPlan } from '@/lib/egress';
import * as guard from '@/lib/media/adapters/url-guard';
import * as rules from '@/lib/media/adapters/url-rules';
import { assertDownloadLocationAllowed, assertResolvesPublic, fetchWithGuard } from '@/lib/media/adapters/url-guard';
import type { DnsLookup } from '@/lib/media/adapters/url-guard';
import { MediaValidationError, RemoteUrlRejectedError } from '@/lib/media/errors';
import { catchError } from './helpers';

const PUBLIC_ADDRESS = '93.184.216.34';

function directPlan(): EgressPlan {
  return {
    mode: 'direct',
    allowDirectFallback: true,
    summary: { nodes: 0, excluded: {} },
    attemptAt: () => DIRECT_ATTEMPT,
  };
}

function lookupReturning(...answers: string[][]) {
  let call = 0;
  return vi.fn(async () => {
    const addresses = answers[Math.min(call, answers.length - 1)] ?? [];
    call += 1;
    return addresses.map((address) => ({ address, family: address.includes(':') ? 6 : 4 }));
  }) as unknown as DnsLookup & ReturnType<typeof vi.fn>;
}

function redirect(location: string | null, status = 302): Response {
  return new Response(null, { status, headers: location === null ? {} : { location } });
}

interface Harness {
  options: guard.GuardedFetchOptions;
  fetchImpl: ReturnType<typeof vi.fn>;
  lookup: ReturnType<typeof lookupReturning>;
}

function harness(
  responses: Response[],
  overrides: Partial<guard.GuardedFetchOptions> = {},
  lookup = lookupReturning([PUBLIC_ADDRESS]),
): Harness {
  let call = 0;
  const fetchImpl = vi.fn(async () => {
    const response = responses[Math.min(call, responses.length - 1)];
    call += 1;
    return response!.clone();
  });
  const options: guard.GuardedFetchOptions = {
    plan: directPlan(),
    allowPrivate: false,
    source: 'client',
    field: 'sourceUrl',
    timeoutMs: 1000,
    fetchImpl: fetchImpl as unknown as typeof fetch,
    lookup,
    ...overrides,
  };
  return { options, fetchImpl, lookup };
}

describe('url guard module surface', () => {
  it('re_exports_the_pure_rules_so_callers_have_one_import', () => {
    expect(guard.validateRemoteUrl).toBe(rules.validateRemoteUrl);
    expect(guard.validateBaseUrl).toBe(rules.validateBaseUrl);
    expect(guard.hostMatchesSuffixes).toBe(rules.hostMatchesSuffixes);
    expect(guard.assertDownloadLocationAllowed).toBe(rules.assertDownloadLocationAllowed);
  });
});

describe('assertResolvesPublic', () => {
  it('passes_when_every_address_is_public', async () => {
    const lookup = lookupReturning([PUBLIC_ADDRESS, '2606:2800:220:1:248:1893:25c8:1946']);
    await expect(assertResolvesPublic('example.com', { allowPrivate: false, lookup })).resolves.toBeUndefined();
    expect(lookup).toHaveBeenCalledWith('example.com', { all: true });
  });

  it('refuses_when_any_one_address_is_private', async () => {
    const lookup = lookupReturning([PUBLIC_ADDRESS, '10.0.0.7']);
    const error = await assertResolvesPublic('example.com', { allowPrivate: false, lookup, field: 'sourceUrl' }).catch(
      (caught: unknown) => caught,
    );
    expect(error).toBeInstanceOf(RemoteUrlRejectedError);
    expect((error as RemoteUrlRejectedError).field).toBe('sourceUrl');
  });

  it.each(['127.0.0.1', '169.254.169.254', '::1', '::ffff:10.0.0.1', 'fe80::1', '0.0.0.0'])(
    'refuses_a_host_that_resolves_to_%s',
    async (address) => {
      await expect(
        assertResolvesPublic('example.com', { allowPrivate: false, lookup: lookupReturning([address]) }),
      ).rejects.toBeInstanceOf(RemoteUrlRejectedError);
    },
  );

  it('refuses_an_empty_answer', async () => {
    await expect(
      assertResolvesPublic('example.com', { allowPrivate: false, lookup: lookupReturning([]) }),
    ).rejects.toBeInstanceOf(RemoteUrlRejectedError);
  });

  it('allows_loopback_only_with_the_operator_switch_and_never_link_local', async () => {
    await expect(
      assertResolvesPublic('stub.test', { allowPrivate: true, lookup: lookupReturning(['127.0.0.1']) }),
    ).resolves.toBeUndefined();
    await expect(
      assertResolvesPublic('stub.test', { allowPrivate: true, lookup: lookupReturning(['169.254.169.254']) }),
    ).rejects.toBeInstanceOf(RemoteUrlRejectedError);
  });

  it('strips_the_brackets_of_an_ipv6_literal_before_resolving', async () => {
    const lookup = lookupReturning(['2606:2800:220:1:248:1893:25c8:1946']);
    await assertResolvesPublic('[2606:2800:220:1:248:1893:25c8:1946]', { allowPrivate: false, lookup });
    expect(lookup).toHaveBeenCalledWith('2606:2800:220:1:248:1893:25c8:1946', { all: true });
  });

  it('lets_a_resolver_failure_propagate', async () => {
    const lookup = vi.fn(async () => {
      throw Object.assign(new Error('getaddrinfo ENOTFOUND'), { code: 'ENOTFOUND' });
    }) as unknown as DnsLookup;
    await expect(assertResolvesPublic('nope.invalid', { allowPrivate: false, lookup })).rejects.toMatchObject({
      code: 'ENOTFOUND',
    });
  });
});

describe('fetchWithGuard refuses before connecting (AC-23)', () => {
  const hostile = [
    'http://127.0.0.1/x',
    'http://169.254.169.254/latest/meta-data',
    'http://[::ffff:127.0.0.1]/x',
    'http://0x7f.1/x',
    'http://localhost/x',
    'http://10.0.0.1:8080/x',
    'ftp://example.com/x',
    'https://user:pw@example.com/x',
  ];

  it.each(hostile)('opens_no_connection_and_does_no_lookup_for_%s', async (url) => {
    const { options, fetchImpl, lookup } = harness([new Response('x')]);
    const error = await fetchWithGuard(url, options).catch((caught: unknown) => caught);
    expect(error).toBeInstanceOf(RemoteUrlRejectedError);
    expect(fetchImpl).not.toHaveBeenCalled();
    expect(lookup).not.toHaveBeenCalled();
  });

  it('refuses_a_public_looking_name_that_resolves_to_the_private_network', async () => {
    const { options, fetchImpl } = harness([new Response('x')], {}, lookupReturning(['10.1.1.1']));
    await expect(fetchWithGuard('https://rebind.example/x', options)).rejects.toBeInstanceOf(RemoteUrlRejectedError);
    expect(fetchImpl).not.toHaveBeenCalled();
  });

  it('classifies_the_rejection_by_who_supplied_the_url', async () => {
    const upstream = harness([new Response('x')], { source: 'upstream' });
    const error = await fetchWithGuard('http://127.0.0.1/x', upstream.options).catch((caught: unknown) => caught);
    expect((error as RemoteUrlRejectedError).status).toBe(502);
    const client = harness([new Response('x')]);
    const clientError = await fetchWithGuard('http://127.0.0.1/x', client.options).catch((caught: unknown) => caught);
    expect((clientError as RemoteUrlRejectedError).status).toBe(400);
  });

  it('allows_a_loopback_stub_only_when_the_caller_says_the_url_is_the_operators', async () => {
    const stub = harness([new Response('bytes')], { allowPrivate: true, source: 'upstream' }, lookupReturning(['127.0.0.1']));
    const { response } = await fetchWithGuard('http://127.0.0.1:9000/v.mp4', stub.options);
    expect(await response.text()).toBe('bytes');
    const client = harness([new Response('bytes')], { allowPrivate: false }, lookupReturning(['127.0.0.1']));
    await expect(fetchWithGuard('http://127.0.0.1:9000/v.mp4', client.options)).rejects.toBeInstanceOf(
      RemoteUrlRejectedError,
    );
  });

  it('does_not_fall_back_to_a_direct_connection_when_the_plan_has_nothing_to_offer', async () => {
    const plan: EgressPlan = {
      ...directPlan(),
      allowDirectFallback: false,
      attemptAt: () => {
        throw new EgressError('the airport pool is empty');
      },
    };
    const { options, fetchImpl } = harness([new Response('x')], { plan });
    await expect(fetchWithGuard('https://example.com/x', options)).rejects.toBeInstanceOf(EgressError);
    expect(fetchImpl).not.toHaveBeenCalled();
  });
});

describe('fetchWithGuard sends and returns', () => {
  it('sends_one_manual_redirect_get_with_the_given_headers_and_returns_the_result', async () => {
    const { options, fetchImpl } = harness([new Response('hello', { status: 200 })], {
      headers: { Authorization: 'Client-ID k' },
    });
    const result = await fetchWithGuard('https://images.unsplash.com/photo-1', options);
    expect(result.response.status).toBe(200);
    expect(await result.response.text()).toBe('hello');
    expect(result.attempt).toEqual({ kind: 'direct' });
    expect(result.nodeAttempts).toBe(1);
    expect(fetchImpl).toHaveBeenCalledTimes(1);
    const [calledUrl, init] = fetchImpl.mock.calls[0] as [string, RequestInit];
    expect(calledUrl).toBe('https://images.unsplash.com/photo-1');
    expect(init.method).toBe('GET');
    expect(init.redirect).toBe('manual');
    expect(init.headers).toEqual({ Authorization: 'Client-ID k' });
  });

  it('returns_a_non_redirect_error_status_untouched', async () => {
    const { options } = harness([new Response('nope', { status: 404 })]);
    const { response } = await fetchWithGuard('https://example.com/x', options);
    expect(response.status).toBe(404);
  });

  it('turns_a_slow_header_phase_into_a_timeout_and_honours_the_callers_abort', async () => {
    // Like the real fetch: reject at once on an already-aborted signal, else when it fires.
    const neverAnswers = vi.fn((_url: string, init: RequestInit) => {
      return new Promise<Response>((_resolve, reject) => {
        const signal = init.signal;
        if (signal?.aborted) reject(signal.reason);
        signal?.addEventListener('abort', () => reject(signal.reason));
      });
    });
    const slow = harness([new Response('x')], { timeoutMs: 20, fetchImpl: neverAnswers as unknown as typeof fetch });
    const error = await fetchWithGuard('https://example.com/x', slow.options).catch((caught: unknown) => caught);
    expect((error as Error).name).toBe('TimeoutError');

    const controller = new AbortController();
    const cancelled = harness([new Response('x')], {
      timeoutMs: 5000,
      signal: controller.signal,
      fetchImpl: neverAnswers as unknown as typeof fetch,
    });
    const pending = fetchWithGuard('https://example.com/x', cancelled.options).catch((caught: unknown) => caught);
    controller.abort(new DOMException('caller gave up', 'AbortError'));
    expect(((await pending) as Error).name).toBe('AbortError');
  });
});

describe('fetchWithGuard redirects', () => {
  it('fails_a_cross_host_redirect_without_ever_contacting_the_other_host', async () => {
    const { options, fetchImpl, lookup } = harness([redirect('https://evil.example/steal')]);
    const error = await fetchWithGuard('https://images.unsplash.com/a', { ...options, headers: { Authorization: 'x' } }).catch(
      (caught: unknown) => caught,
    );
    expect(error).toBeInstanceOf(RemoteUrlRejectedError);
    expect(fetchImpl).toHaveBeenCalledTimes(1);
    expect(lookup).toHaveBeenCalledTimes(1);
    expect(lookup).not.toHaveBeenCalledWith('evil.example', expect.anything());
  });

  it('follows_a_same_host_redirect_and_re_runs_every_check_on_the_new_hop', async () => {
    const { options, fetchImpl, lookup } = harness([redirect('/b?x=1'), new Response('final', { status: 200 })], {
      headers: { Authorization: 'Client-ID k' },
    });
    const { response } = await fetchWithGuard('https://example.com/a', options);
    expect(await response.text()).toBe('final');
    expect(fetchImpl).toHaveBeenCalledTimes(2);
    expect(lookup).toHaveBeenCalledTimes(2);
    expect((fetchImpl.mock.calls[1] as [string])[0]).toBe('https://example.com/b?x=1');
    expect((fetchImpl.mock.calls[1] as [string, RequestInit])[1].redirect).toBe('manual');
  });

  it('stops_a_same_host_redirect_when_the_host_now_resolves_to_a_private_address', async () => {
    const lookup = lookupReturning([PUBLIC_ADDRESS], ['169.254.169.254']);
    const { options, fetchImpl } = harness([redirect('/b'), new Response('final')], {}, lookup);
    await expect(fetchWithGuard('https://example.com/a', options)).rejects.toBeInstanceOf(RemoteUrlRejectedError);
    expect(fetchImpl).toHaveBeenCalledTimes(1);
  });

  it('refuses_a_redirect_that_downgrades_https_to_http_on_the_same_host', async () => {
    const { options, fetchImpl } = harness([redirect('http://example.com/a')]);
    await expect(fetchWithGuard('https://example.com/a', options)).rejects.toBeInstanceOf(RemoteUrlRejectedError);
    expect(fetchImpl).toHaveBeenCalledTimes(1);
  });

  it('refuses_a_redirect_to_a_different_port_of_the_same_host', async () => {
    const { options } = harness([redirect('https://example.com:8443/a')]);
    await expect(fetchWithGuard('https://example.com/a', options)).rejects.toBeInstanceOf(RemoteUrlRejectedError);
  });

  it.each([['a_missing_location', null], ['a_javascript_location', 'javascript:alert(1)'], ['a_private_literal', 'http://127.0.0.1/x']])(
    'refuses_a_redirect_with_%s',
    async (_name, location) => {
      const { options } = harness([redirect(location)]);
      await expect(fetchWithGuard('https://example.com/a', options)).rejects.toBeInstanceOf(RemoteUrlRejectedError);
    },
  );

  it('gives_up_after_three_hops_by_default', async () => {
    const { options, fetchImpl } = harness([redirect('/loop')]);
    const error = await fetchWithGuard('https://example.com/a', options).catch((caught: unknown) => caught);
    expect(error).toBeInstanceOf(RemoteUrlRejectedError);
    expect(fetchImpl).toHaveBeenCalledTimes(4);
  });

  it('honours_a_larger_hop_budget', async () => {
    const { options, fetchImpl } = harness([redirect('/1'), redirect('/2'), redirect('/3'), redirect('/4'), new Response('ok')], {
      maxRedirects: 4,
    });
    const { response } = await fetchWithGuard('https://example.com/a', options);
    expect(response.status).toBe(200);
    expect(fetchImpl).toHaveBeenCalledTimes(5);
  });

  it('never_follows_when_max_redirects_is_zero_and_returns_the_3xx_itself', async () => {
    const { options, fetchImpl, lookup } = harness([redirect('https://elsewhere.example/x', 301)], { maxRedirects: 0 });
    const { response } = await fetchWithGuard('https://api.unsplash.com/photos/a/download', options);
    expect(response.status).toBe(301);
    expect(fetchImpl).toHaveBeenCalledTimes(1);
    expect(lookup).toHaveBeenCalledTimes(1);
  });

  it.each([301, 302, 303, 307, 308])('treats_%s_as_a_redirect', async (status) => {
    const { options, fetchImpl } = harness([redirect('/b', status), new Response('ok')]);
    await fetchWithGuard('https://example.com/a', options);
    expect(fetchImpl).toHaveBeenCalledTimes(2);
  });

  it('does_not_treat_304_or_300_as_a_redirect', async () => {
    for (const status of [300, 304]) {
      const { options, fetchImpl } = harness([new Response(null, { status, headers: { location: '/b' } })]);
      const { response } = await fetchWithGuard('https://example.com/a', options);
      expect(response.status).toBe(status);
      expect(fetchImpl).toHaveBeenCalledTimes(1);
    }
  });
});

describe('ingest.downloadLocation canary (RV-1)', () => {
  it('sends_no_request_and_no_authorization_header_to_a_foreign_origin', () => {
    const { fetchImpl } = harness([new Response('x')]);
    const attempt = (raw: string) =>
      catchError(() =>
        assertDownloadLocationAllowed(raw, {
          baseUrl: 'https://api.unsplash.com',
          pathPattern: '^/photos/[A-Za-z0-9_-]{1,64}/download$',
        }),
      );
    for (const raw of [
      'https://canary.example/photos/abc/download',
      'https://api.unsplash.com.canary.example/photos/abc/download',
      'https://api.unsplash.com/photos/abc/download/../../x',
      `https://api.unsplash.com/photos/abc/download?${'q'.repeat(600)}`,
    ]) {
      expect(attempt(raw)).toBeInstanceOf(MediaValidationError);
    }
    expect(fetchImpl).not.toHaveBeenCalled();
  });

  it('passes_the_origin_check_and_is_then_sent_without_following_any_redirect', async () => {
    const url = assertDownloadLocationAllowed('https://api.unsplash.com/photos/abc/download', {
      baseUrl: 'https://api.unsplash.com',
      pathPattern: '^/photos/[A-Za-z0-9_-]{1,64}/download$',
    });
    const { options, fetchImpl } = harness([redirect('https://canary.example/leak')], {
      maxRedirects: 0,
      headers: { Authorization: 'Client-ID admin-key' },
    });
    const { response } = await fetchWithGuard(url.href, options);
    expect(response.status).toBe(302);
    expect(fetchImpl).toHaveBeenCalledTimes(1);
    const sentTo = (fetchImpl.mock.calls as Array<[string]>).map((call) => new URL(call[0]).host);
    expect(sentTo).toEqual(['api.unsplash.com']);
  });
});

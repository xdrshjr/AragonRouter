import { describe, expect, it } from 'vitest';
import {
  assertDownloadLocationAllowed,
  hostMatchesSuffixes,
  validateBaseUrl,
  validateRemoteUrl,
} from '@/lib/media/adapters/url-rules';
import {
  MediaValidationError,
  ProviderValidationError,
  RemoteUrlRejectedError,
} from '@/lib/media/errors';
import { getPreset } from '@/lib/media/presets';
import { catchError } from './helpers';

const CLIENT = { allowPrivate: false, source: 'client' as const };

describe('validateRemoteUrl accepts ordinary public URLs', () => {
  it.each([
    'https://images.unsplash.com/photo-1?w=1080&q=80',
    'http://example.com/a.png',
    'https://example.com:8443/path',
    'https://EXAMPLE.com/Upper',
    'https://93.184.216.34/x.png',
    'https://[2606:2800:220:1:248:1893:25c8:1946]/x',
  ])('accepts_%s', (url) => {
    expect(validateRemoteUrl(url, CLIENT)).toBeInstanceOf(URL);
  });

  it('normalises_an_idn_host_to_punycode', () => {
    expect(validateRemoteUrl('https://bücher.example/x', CLIENT).hostname).toBe('xn--bcher-kva.example');
  });
});

describe('validateRemoteUrl rejections (AC-23)', () => {
  const hostile: Array<[string, string]> = [
    ['loopback_ipv4', 'http://127.0.0.1/'],
    ['loopback_with_port', 'http://127.0.0.1:8080/admin'],
    ['link_local_metadata', 'http://169.254.169.254/latest/meta-data'],
    ['rfc1918_10', 'http://10.1.2.3/'],
    ['rfc1918_172', 'http://172.16.0.1/'],
    ['rfc1918_192', 'http://192.168.1.1/'],
    ['cgnat', 'http://100.64.0.1/'],
    ['unspecified', 'http://0.0.0.0/'],
    ['single_zero_host', 'http://0/'],
    ['multicast', 'http://224.0.0.1/'],
    ['ipv6_loopback', 'http://[::1]/'],
    ['ipv6_unique_local', 'http://[fc00::1]/'],
    ['ipv6_link_local', 'http://[fe80::1]/'],
    ['ipv4_mapped_loopback', 'http://[::ffff:127.0.0.1]/'],
    ['ipv4_mapped_metadata', 'http://[::ffff:169.254.169.254]/'],
    ['hex_host', 'http://0x7f.1/'],
    ['decimal_integer_host', 'http://2130706433/'],
    ['octal_host', 'http://017700000001/'],
    ['short_dotted_host', 'http://127.1/'],
    ['trailing_dot_ip', 'http://127.0.0.1./'],
    ['localhost', 'http://localhost/'],
    ['localhost_upper_with_port', 'http://LOCALHOST:3000/'],
    ['localhost_trailing_dot', 'http://localhost./'],
    ['localhost_subdomain', 'http://foo.localhost/'],
    ['file_scheme', 'file:///etc/passwd'],
    ['ftp_scheme', 'ftp://example.com/x'],
    ['javascript_scheme', 'javascript:alert(1)'],
    ['data_scheme', 'data:text/html,<script>1</script>'],
    ['scheme_relative', '//example.com/x'],
    ['userinfo', 'https://user:pass@example.com/'],
    ['username_only', 'https://user@example.com/'],
    ['port_zero', 'https://example.com:0/'],
    ['port_out_of_range', 'https://example.com:70000/'],
    ['space_in_host', 'https://exa mple.com/'],
    ['tab_in_path', 'https://example.com/a\tb'],
    ['newline', 'https://example.com/a\nb'],
    ['backslash', 'https://example.com\\@evil.com/'],
    ['null_byte', 'https://example.com/a\u0000'],
    ['empty', ''],
    ['too_long', `https://example.com/${'a'.repeat(2100)}`],
  ];

  it.each(hostile)('refuses_%s', (_name, url) => {
    const error = catchError(() => validateRemoteUrl(url, CLIENT));
    expect(error).toBeInstanceOf(RemoteUrlRejectedError);
    expect((error as RemoteUrlRejectedError).code).toBe('invalid_request');
    expect((error as RemoteUrlRejectedError).status).toBe(400);
  });

  it('refuses_a_non_string', () => {
    expect(() => validateRemoteUrl(undefined as unknown as string, CLIENT)).toThrow(RemoteUrlRejectedError);
  });

  it('blames_the_upstream_with_a_502_when_the_url_came_from_it', () => {
    const error = catchError(() => validateRemoteUrl('http://10.0.0.1/x', { allowPrivate: false, source: 'upstream' }));
    expect((error as RemoteUrlRejectedError).status).toBe(502);
    expect((error as RemoteUrlRejectedError).code).toBe('upstream_unavailable');
  });

  it('names_the_field_and_never_echoes_the_url', () => {
    const error = catchError(() =>
      validateRemoteUrl('http://127.0.0.1/secret-path?token=abc', { ...CLIENT, field: 'firstFrameUrl' }),
    );
    expect((error as RemoteUrlRejectedError).field).toBe('firstFrameUrl');
    expect((error as Error).message).toContain('firstFrameUrl');
    expect((error as Error).message).not.toContain('secret-path');
    expect((error as Error).message).not.toContain('token=abc');
  });
});

describe('validateRemoteUrl with allowPrivate (stubs only)', () => {
  const OPERATOR = { allowPrivate: true, source: 'upstream' as const };

  it.each(['http://127.0.0.1:9000/x.mp4', 'http://localhost:9000/x', 'http://10.0.0.5/x', 'http://[::1]:9000/x', 'https://dev.localhost/x'])(
    'allows_%s',
    (url) => {
      expect(validateRemoteUrl(url, OPERATOR)).toBeInstanceOf(URL);
    },
  );

  it.each([
    'http://169.254.169.254/latest',
    'http://0.0.0.0/',
    'http://[fe80::1]/',
    'http://0x7f.1/',
    'http://2130706433/',
    'file:///etc/passwd',
    'https://user:pw@127.0.0.1/',
  ])('still_refuses_%s', (url) => {
    expect(() => validateRemoteUrl(url, OPERATOR)).toThrow(RemoteUrlRejectedError);
  });
});

describe('validateBaseUrl', () => {
  it.each([
    ['https://api.example.com', 'https://api.example.com'],
    ['https://api.example.com/', 'https://api.example.com'],
    ['https://freesound.org/apiv2/', 'https://freesound.org/apiv2'],
    ['  https://api.example.com/v1//  ', 'https://api.example.com/v1'],
    ['https://API.Example.com:8443/x', 'https://api.example.com:8443/x'],
  ])('normalises_%s', (raw, expected) => {
    expect(validateBaseUrl(raw, { allowPrivate: false })).toBe(expected);
  });

  const rejected: Array<[string, string]> = [
    ['plain_http', 'http://api.example.com'],
    ['userinfo', 'https://user:pw@api.example.com'],
    ['a_query', 'https://api.example.com/?key=1'],
    ['an_empty_query_marker', 'https://api.example.com/?'],
    ['a_fragment', 'https://api.example.com/#x'],
    ['a_private_ip', 'https://10.0.0.5'],
    ['loopback', 'https://127.0.0.1'],
    ['metadata', 'https://169.254.169.254'],
    ['localhost', 'https://localhost'],
    ['not_a_url', 'api.example.com'],
    ['empty', ''],
    ['a_non_http_scheme', 'ftp://api.example.com'],
  ];

  it.each(rejected)('rejects_%s_naming_the_baseUrl_field', (_name, raw) => {
    const error = catchError(() => validateBaseUrl(raw, { allowPrivate: false }));
    expect(error).toBeInstanceOf(ProviderValidationError);
    expect((error as ProviderValidationError).field).toBe('baseUrl');
    expect((error as ProviderValidationError).code).toBe('invalid_request');
  });

  it('relaxes_http_and_private_hosts_only_with_the_operator_switch', () => {
    expect(validateBaseUrl('http://127.0.0.1:9000/', { allowPrivate: true })).toBe('http://127.0.0.1:9000');
    expect(validateBaseUrl('http://localhost:9000', { allowPrivate: true })).toBe('http://localhost:9000');
    expect(() => validateBaseUrl('http://169.254.169.254', { allowPrivate: true })).toThrow(ProviderValidationError);
    expect(() => validateBaseUrl('https://api.example.com/?x=1', { allowPrivate: true })).toThrow(ProviderValidationError);
  });

  it('accepts_every_preset_default_base_url', () => {
    for (const id of ['ark-seedream', 'ark-seedance', 'volcano-tts', 'unsplash', 'pexels', 'freesound']) {
      const preset = getPreset(id)!;
      expect(validateBaseUrl(preset.defaultBaseUrl, { allowPrivate: false })).toBe(preset.defaultBaseUrl);
    }
  });
});

describe('hostMatchesSuffixes (RV-22)', () => {
  const unsplash = ['images.unsplash.com', 'plus.unsplash.com'];

  it.each(['images.unsplash.com', 'plus.unsplash.com', 'IMAGES.Unsplash.COM', 'cdn.images.unsplash.com', 'images.unsplash.com.'])(
    'matches_%s',
    (host) => {
      expect(hostMatchesSuffixes(host, unsplash)).toBe(true);
    },
  );

  it.each([
    'evilimages.unsplash.com',
    'images.unsplash.com.attacker.net',
    'unsplash.com',
    'attacker.net/images.unsplash.com',
    'images.unsplash.com@evil.com',
    'evil.com#images.unsplash.com',
    'images.unsplash.com:443',
    'xunsplash.com',
    '',
    'images.unsplash.com\\.evil.com',
    ' images.unsplash.com',
  ])('does_not_match_%j', (host) => {
    expect(hostMatchesSuffixes(host, unsplash)).toBe(false);
  });

  it('compares_after_idna_normalisation', () => {
    expect(hostMatchesSuffixes('Bücher.example', ['xn--bcher-kva.example'])).toBe(true);
    expect(hostMatchesSuffixes('shop.bücher.example', ['bücher.example'])).toBe(true);
  });

  it('never_matches_an_empty_suffix_list_or_an_empty_suffix', () => {
    expect(hostMatchesSuffixes('images.unsplash.com', [])).toBe(false);
    expect(hostMatchesSuffixes('images.unsplash.com', [''])).toBe(false);
  });

  it('agrees_with_the_asset_host_suffixes_of_the_three_search_presets', () => {
    const suffixes = (id: string) => getPreset(id)!.assetHostSuffixes;
    expect(hostMatchesSuffixes('images.unsplash.com', suffixes('unsplash'))).toBe(true);
    expect(hostMatchesSuffixes('videos.pexels.com', suffixes('pexels'))).toBe(true);
    expect(hostMatchesSuffixes('cdn.freesound.org', suffixes('freesound'))).toBe(true);
    expect(hostMatchesSuffixes('api.unsplash.com', suffixes('unsplash'))).toBe(false);
    expect(hostMatchesSuffixes('videos.pexels.com', suffixes('unsplash'))).toBe(false);
    expect(hostMatchesSuffixes('freesound.org.attacker.net', suffixes('freesound'))).toBe(false);
  });
});

describe('assertDownloadLocationAllowed (RV-1, P0)', () => {
  const unsplash = getPreset('unsplash')!;
  const options = {
    baseUrl: 'https://api.unsplash.com',
    pathPattern: unsplash.downloadLocationPath!,
  };
  const reject = (raw: string) => catchError(() => assertDownloadLocationAllowed(raw, options));

  it('declares_the_download_path_only_on_the_unsplash_preset', () => {
    expect(unsplash.downloadLocationPath).toBe('^/photos/[A-Za-z0-9_-]{1,64}/download$');
    for (const id of ['ark-seedream', 'ark-seedance', 'volcano-tts', 'pexels', 'freesound']) {
      expect(getPreset(id)!.downloadLocationPath).toBeUndefined();
    }
  });

  it.each([
    'https://api.unsplash.com/photos/Dwu85P9SOIk/download',
    'https://api.unsplash.com/photos/abc_DEF-1/download?ixid=MnwxMjA3fDB8MXxzZWFyY2g',
    'https://API.UNSPLASH.COM/photos/abc/download',
    `https://api.unsplash.com/photos/${'a'.repeat(64)}/download`,
  ])('accepts_%s', (raw) => {
    expect(assertDownloadLocationAllowed(raw, options)).toBeInstanceOf(URL);
  });

  it('accepts_a_query_of_exactly_512_characters_and_rejects_513', () => {
    const base = 'https://api.unsplash.com/photos/abc/download?';
    expect(() => assertDownloadLocationAllowed(`${base}${'q'.repeat(512)}`, options)).not.toThrow();
    expect(reject(`${base}${'q'.repeat(513)}`)).toBeInstanceOf(MediaValidationError);
  });

  const rejected: Array<[string, string]> = [
    ['a_foreign_origin', 'https://attacker.example/photos/abc/download'],
    ['a_foreign_origin_with_the_expected_path_in_the_query', 'https://attacker.example/x?u=https://api.unsplash.com/photos/a/download'],
    ['userinfo_that_makes_the_real_host_foreign', 'https://api.unsplash.com@attacker.example/photos/abc/download'],
    ['userinfo_on_the_right_origin', 'https://x:y@api.unsplash.com/photos/abc/download'],
    ['a_different_scheme', 'http://api.unsplash.com/photos/abc/download'],
    ['a_different_port', 'https://api.unsplash.com:8443/photos/abc/download'],
    ['a_sibling_subdomain', 'https://evil.api.unsplash.com/photos/abc/download'],
    ['a_parent_domain', 'https://unsplash.com/photos/abc/download'],
    ['a_different_endpoint', 'https://api.unsplash.com/photos/abc/likes'],
    ['an_empty_id', 'https://api.unsplash.com/photos//download'],
    ['a_nested_path', 'https://api.unsplash.com/photos/a/b/download'],
    ['a_traversal_that_normalises_away', 'https://api.unsplash.com/photos/../admin/download'],
    ['an_over_long_id', `https://api.unsplash.com/photos/${'a'.repeat(65)}/download`],
    ['an_encoded_slash_in_the_id', 'https://api.unsplash.com/photos/a%2Fb/download'],
    ['a_trailing_path', 'https://api.unsplash.com/photos/abc/download/extra'],
    ['whitespace', 'https://api.unsplash.com/photos/abc/download '],
    ['a_backslash', 'https://api.unsplash.com\\@attacker.example/photos/abc/download'],
    ['not_a_url', 'photos/abc/download'],
    ['empty', ''],
  ];

  it.each(rejected)('rejects_%s', (_name, raw) => {
    const error = reject(raw);
    expect(error).toBeInstanceOf(MediaValidationError);
    expect((error as MediaValidationError).code).toBe('invalid_request');
    expect((error as MediaValidationError).field).toBe('downloadLocation');
    expect((error as MediaValidationError).status).toBe(400);
  });

  it('rejects_a_non_string_and_an_unparseable_base_url', () => {
    expect(() => assertDownloadLocationAllowed(undefined as unknown as string, options)).toThrow(MediaValidationError);
    expect(() =>
      assertDownloadLocationAllowed('https://api.unsplash.com/photos/a/download', { ...options, baseUrl: 'nope' }),
    ).toThrow(MediaValidationError);
  });

  it('follows_the_base_url_of_the_instance_not_the_preset_default', () => {
    const stub = { baseUrl: 'http://127.0.0.1:9100', pathPattern: unsplash.downloadLocationPath! };
    expect(assertDownloadLocationAllowed('http://127.0.0.1:9100/photos/abc/download', stub)).toBeInstanceOf(URL);
    expect(() => assertDownloadLocationAllowed('https://api.unsplash.com/photos/abc/download', stub)).toThrow(
      MediaValidationError,
    );
  });

  it('does_not_echo_the_submitted_url', () => {
    const error = reject('https://attacker.example/photos/abc/download?token=hunter2');
    expect((error as Error).message).not.toContain('hunter2');
    expect((error as Error).message).not.toContain('attacker');
  });
});

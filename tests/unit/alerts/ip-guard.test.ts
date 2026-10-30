import { describe, expect, it } from 'vitest';
import { isBlockedAddress } from '@/lib/alerts/ip-guard';
import { WebhookConfigError, validateWebhookUrl } from '@/lib/alerts/webhook-config';

const PRIVATE = [
  '127.0.0.1',
  '127.1.2.3',
  '10.0.0.1',
  '172.16.0.1',
  '172.31.255.255',
  '192.168.1.1',
  '100.64.0.1',
  '100.127.255.254',
  '::1',
  'fc00::1',
  'fd12:3456::1',
  '::ffff:127.0.0.1',
  '::ffff:7f00:1',
  '::ffff:10.1.2.3',
  '64:ff9b::7f00:1',
  '0:0:0:0:0:0:0:1',
];

const ALWAYS_BLOCKED = [
  '169.254.169.254',
  '169.254.0.1',
  '0.0.0.0',
  '0.1.2.3',
  '224.0.0.1',
  '255.255.255.255',
  'fe80::1',
  'febf::1',
  '::',
  '::ffff:169.254.169.254',
  '::ffff:a9fe:a9fe',
  'ff02::1',
  'not-an-ip',
  '',
  '999.1.1.1',
];

const PUBLIC = [
  '93.184.216.34',
  '8.8.8.8',
  '172.15.255.255',
  '172.32.0.1',
  '100.63.255.255',
  '100.128.0.1',
  '2606:4700:4700::1111',
  '::ffff:93.184.216.34',
  '2001:4860:4860::8888',
];

describe('isBlockedAddress', () => {
  it.each(PRIVATE)('blocks %s by default and allows it when private targets are enabled', (ip) => {
    expect(isBlockedAddress(ip)).toBe(true);
    expect(isBlockedAddress(ip, { allowPrivate: true })).toBe(false);
  });

  it.each(ALWAYS_BLOCKED)('blocks %j whatever the policy says', (ip) => {
    expect(isBlockedAddress(ip)).toBe(true);
    expect(isBlockedAddress(ip, { allowPrivate: true })).toBe(true);
  });

  it.each(PUBLIC)('lets public address %s through', (ip) => {
    expect(isBlockedAddress(ip)).toBe(false);
  });

  it('accepts a bracketed IPv6 host as URL.hostname spells it', () => {
    expect(isBlockedAddress('[::1]')).toBe(true);
    expect(isBlockedAddress('[2606:4700:4700::1111]')).toBe(false);
  });
});

describe('validateWebhookUrl', () => {
  it('accepts a public https URL and normalises it', () => {
    expect(validateWebhookUrl('https://hooks.example.com/a?b=1', false)).toBe(
      'https://hooks.example.com/a?b=1',
    );
  });

  it.each([
    ['plain http', 'http://hooks.example.com/'],
    ['ftp', 'ftp://hooks.example.com/'],
    ['embedded credentials', 'https://user:pass@hooks.example.com/'],
    ['not a url', 'hooks.example.com'],
    ['empty', '   '],
    ['too long', `https://a.example.com/${'x'.repeat(2100)}`],
  ])('rejects %s', (_name, url) => {
    expect(() => validateWebhookUrl(url, false)).toThrow(WebhookConfigError);
  });

  it.each([
    'https://127.0.0.1/',
    'https://[::1]/',
    'https://0x7f.1/',
    'https://2130706433/',
    'https://017700000001/',
    'https://169.254.169.254/latest/meta-data',
    'https://[::ffff:127.0.0.1]/',
    'https://10.0.0.5/',
  ])('rejects the IP literal %s without any DNS lookup', (url) => {
    expect(() => validateWebhookUrl(url, false)).toThrow(WebhookConfigError);
  });

  it('allows private targets and http only when explicitly enabled, but never metadata', () => {
    expect(validateWebhookUrl('http://10.0.0.5:8080/hook', true)).toBe('http://10.0.0.5:8080/hook');
    expect(validateWebhookUrl('https://127.0.0.1/', true)).toBe('https://127.0.0.1/');
    expect(() => validateWebhookUrl('http://169.254.169.254/', true)).toThrow(WebhookConfigError);
    expect(() => validateWebhookUrl('https://[fe80::1]/', true)).toThrow(WebhookConfigError);
  });

  it('never echoes the rejected URL back in the error message', () => {
    try {
      validateWebhookUrl('https://user:topsecret@hooks.example.com/?token=abc', false);
      throw new Error('should have thrown');
    } catch (error) {
      expect((error as Error).message).not.toContain('topsecret');
      expect((error as Error).message).not.toContain('token=abc');
    }
  });
});

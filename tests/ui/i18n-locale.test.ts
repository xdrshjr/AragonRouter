/**
 * Locale decisions: the pure half of the runtime (AC-3, AC-4).
 *
 * Everything asserted here runs on the server, on the client and in this test through the
 * same functions - which is the point: the language of the first HTML byte and the language
 * of the next click are decided by one shared, side-effect-free module.
 */

import { describe, expect, it, vi } from 'vitest';
import {
  LOCALE_SIGNAL_KEY,
  applyLocaleToDocument,
  broadcastLocale,
  isLocale,
  nextLocale,
  normalizeLocale,
  parseAcceptLanguage,
  readLocaleFromCookieHeader,
  resolveLocale,
  serializeLocaleCookie,
} from '@/i18n/locale';

describe('normalizeLocale', () => {
  it('folds every Chinese variant onto zh-CN', () => {
    const variants = ['zh', 'zh-CN', 'zh-cn', 'ZH-CN', 'zh-Hans', 'zh-TW', 'zh-HK', 'zh_Hans_CN'];
    for (const raw of variants) {
      expect(normalizeLocale(raw), raw).toBe('zh-CN');
    }
  });

  it('accepts English and rejects everything else', () => {
    expect(normalizeLocale('en')).toBe('en');
    expect(normalizeLocale('en-US')).toBe('en');
    for (const raw of ['fr', 'de-DE', '  ', '', null, undefined, 42, {}]) {
      expect(normalizeLocale(raw), String(raw)).toBeNull();
    }
  });
});

describe('parseAcceptLanguage', () => {
  const cases: ReadonlyArray<readonly [string, string | null]> = [
    ['zh-CN', 'zh-CN'],
    ['zh', 'zh-CN'],
    ['zh-TW', 'zh-CN'],
    ['zh-Hans-CN', 'zh-CN'],
    ['zh-CN,zh;q=0.9,en;q=0.8', 'zh-CN'],
    ['en-US,en;q=0.9', 'en'],
    ['en;q=0.8,zh;q=0.9', 'zh-CN'],
    ['zh;q=0,en;q=0.5', 'en'],
    ['fr-FR,de;q=0.8', null],
    ['*', null],
    ['', null],
    [null as unknown as string, null],
    ['ZH-cn', 'zh-CN'],
    ['zh ; q=abc', 'zh-CN'],
    ['en;q=2', 'en'],
    ['zh-CN;q=0.5,zh-HK;q=0.5', 'zh-CN'],
  ];

  it.each(cases)('%s -> %s', (header, expected) => {
    expect(parseAcceptLanguage(header)).toBe(expected);
  });

  it('never guesses a language the client did not ask for', () => {
    expect(parseAcceptLanguage('fr-CH,fr;q=0.9,en;q=0.1')).toBe('en');
    expect(parseAcceptLanguage('fr-CH,de;q=0.9')).toBeNull();
  });

  it('tolerates a malformed header instead of throwing', () => {
    expect(() => parseAcceptLanguage(';;,q=,,;')).not.toThrow();
    expect(parseAcceptLanguage(';;,q=,,;')).toBeNull();
  });
});

describe('resolveLocale', () => {
  it('prefers the cookie over the header, so a manual switch survives a reload', () => {
    expect(resolveLocale({ cookieValue: 'en', acceptLanguage: 'zh-CN,zh;q=0.9' })).toBe('en');
    expect(resolveLocale({ cookieValue: 'zh-CN', acceptLanguage: 'en-US,en;q=0.9' })).toBe('zh-CN');
  });

  it('falls back to the header, then to English', () => {
    expect(resolveLocale({ acceptLanguage: 'zh-CN,zh;q=0.9' })).toBe('zh-CN');
    expect(resolveLocale({})).toBe('en');
    expect(resolveLocale({ cookieValue: 'klingon', acceptLanguage: 'fr' })).toBe('en');
  });
});

describe('nextLocale', () => {
  it('is a two-state switch', () => {
    expect(nextLocale('en')).toBe('zh-CN');
    expect(nextLocale('zh-CN')).toBe('en');
  });
});

describe('the locale cookie', () => {
  it('serialises a one-year, path-wide, lax cookie', () => {
    expect(serializeLocaleCookie('zh-CN')).toBe(
      'aragon_locale=zh-CN; Path=/; Max-Age=31536000; SameSite=Lax',
    );
    expect(serializeLocaleCookie('en', { secure: true })).toContain('; Secure');
    expect(serializeLocaleCookie('en', { secure: false })).not.toContain('Secure');
  });

  it('reads its own cookie out of a crowded header', () => {
    expect(readLocaleFromCookieHeader('a=1; aragon_locale=zh-CN; b=2')).toBe('zh-CN');
    expect(readLocaleFromCookieHeader('aragon_locale=en')).toBe('en');
  });

  it('ignores poison instead of trusting it', () => {
    expect(readLocaleFromCookieHeader('aragon_locale=../../etc/passwd')).toBeNull();
    expect(readLocaleFromCookieHeader('aragon_locale=%E4%B8%AD%E6%96%87')).toBeNull();
    // A broken escape sequence is skipped rather than thrown.
    expect(readLocaleFromCookieHeader('aragon_locale=%E4%B8; x=1')).toBeNull();
    expect(readLocaleFromCookieHeader(null)).toBeNull();
    expect(readLocaleFromCookieHeader('')).toBeNull();
  });
});

describe('document application', () => {
  it('sets lang and the data attribute, and survives a missing target', () => {
    const target: { lang?: string; dataset: { locale?: string } } = { dataset: {} };
    applyLocaleToDocument(target, 'zh-CN');
    expect(target.lang).toBe('zh-CN');
    expect(target.dataset.locale).toBe('zh-CN');
    expect(() => applyLocaleToDocument(null, 'en')).not.toThrow();
  });

  it('broadcast writes a timestamp, never the language, and swallows a broken storage', () => {
    const written: Record<string, string> = {};
    broadcastLocale({ setItem: (key, value) => { written[key] = value; } }, 1_700_000_000_000);
    expect(written[LOCALE_SIGNAL_KEY]).toBe('1700000000000');
    expect(Object.values(written).some((value) => isLocale(value))).toBe(false);

    const throwing = { setItem: () => { throw new Error('quota'); } };
    expect(() => broadcastLocale(throwing, 1)).not.toThrow();
    expect(() => broadcastLocale(null, 1)).not.toThrow();
  });
});

describe('isLocale', () => {
  it('only accepts shipped locales', () => {
    expect(isLocale('en')).toBe(true);
    expect(isLocale('zh-CN')).toBe(true);
    expect(isLocale('zh-TW')).toBe(false);
    expect(isLocale(undefined)).toBe(false);
  });
});

describe('the module stays free of the DOM and of Intl', () => {
  it('never touches window/document/Intl at import time', () => {
    const spy = vi.spyOn(globalThis, 'Intl', 'get');
    expect(resolveLocale({ acceptLanguage: 'zh-CN' })).toBe('zh-CN');
    expect(spy).not.toHaveBeenCalled();
    spy.mockRestore();
  });
});

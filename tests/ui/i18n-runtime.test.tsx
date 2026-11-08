/**
 * The runtime behaviour of the translator (AC-5, AC-6, AC-8, AC-10).
 *
 * Three properties matter here, and none of them is a dictionary question:
 *  - a component can render with no provider (the 150 static renders in this suite);
 *  - the fallback chain never returns `undefined` and never throws;
 *  - every transport message the console can show has a display translation.
 */

import type { ReactNode } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { formatMessage, createTranslator, getMessage, pluralSuffix } from '@/i18n/translate';
import { useI18n } from '@/i18n/LocaleProvider';
import * as api from '@/components/console/api';
import {
  TRANSLATABLE_TRANSPORT_MESSAGES,
  localizeApiError,
} from '@/components/console/api-error-copy';
import { formatRelativeIn } from '@/components/console/time-copy';
import { describeRelativeTime } from '@/components/console/format';
import { en, zh } from './support/i18n';

describe('formatMessage', () => {
  it('replaces a known placeholder', () => {
    expect(formatMessage('{count} min ago', { count: 4 })).toBe('4 min ago');
    expect(formatMessage('Taking you back to {path}.', { path: '/console/logs' })).toBe(
      'Taking you back to /console/logs.',
    );
  });

  it('leaves an unknown placeholder visible instead of blanking it', () => {
    expect(formatMessage('{count} of {total}', { count: 3 })).toBe('3 of {total}');
    expect(formatMessage('no params here', undefined)).toBe('no params here');
  });

  it('handles several placeholders and repeated names', () => {
    expect(formatMessage('{a}-{b}-{a}', { a: 'x', b: 'y' })).toBe('x-y-x');
  });

  it('does not interpolate inherited prototype properties', () => {
    expect(formatMessage('{constructor}', {})).toBe('{constructor}');
  });
});

describe('getMessage', () => {
  it('returns the localised copy, then English, then the key itself', () => {
    expect(getMessage('zh-CN', 'shell.signOut')).toBe('退出登录');
    expect(getMessage('en', 'shell.signOut')).toBe('Sign out');
    // The third tier is only reachable with a synthetic gap; it must not throw.
    const unknown = 'shell.notAKey' as unknown as Parameters<typeof getMessage>[1];
    expect(getMessage('zh-CN', unknown)).toBe('shell.notAKey');
  });
});

describe('pluralSuffix', () => {
  it('inflects English but not Chinese', () => {
    expect(pluralSuffix('en', 1)).toBe('one');
    expect(pluralSuffix('en', 0)).toBe('other');
    expect(pluralSuffix('en', 2)).toBe('other');
    expect(pluralSuffix('zh-CN', 1)).toBe('other');
    expect(pluralSuffix('zh-CN', 2)).toBe('other');
  });
});

describe('createTranslator', () => {
  it('is pure: two translators of the same locale agree', () => {
    const first = createTranslator('zh-CN');
    const second = createTranslator('zh-CN');
    expect(first.t('shell.signOut')).toBe(second.t('shell.signOut'));
    expect(first.locale).toBe('zh-CN');
  });

  it('falls back to the base key when a plural has no variants', () => {
    const translator = createTranslator('en');
    // No `.one`/`.other` variants exist for this key yet; the base copy is the answer.
    expect(translator.plural('common.time' as never, 2)).toBe('common.time');
  });
});

/*
 * `PluralBaseOf` must stay generic (see its docstring in `src/i18n/types.ts`): written
 * without the type parameter it collapses to `never` and every `plural(...)` call becomes a
 * compile error.
 *
 * A useful probe needs a key family that actually has `.one` / `.other` variants, and no
 * namespace ships one yet - so `PluralBaseOf` is `never` today and the `plural` calls below
 * pass a cast. The test right under the fallback case fails the day the first plural family
 * lands without its probe, instead of letting a tautology claim the type is guarded.
 */
describe('the plural type has no members yet', () => {
  it('has no `.one` family, so the generic probe still has nothing to distribute over', () => {
    const families = Object.keys(en).filter((key) => key.endsWith('.one'));
    expect(families, 'add the distributivity probe when the first plural family lands').toEqual(
      [],
    );
  });
});

function Probe(): ReactNode {
  const { locale, t } = useI18n();
  return (
    <span>
      {locale}:{t('shell.signOut')}
    </span>
  );
}

describe('useI18n outside a provider (AC-5)', () => {
  it('returns a working English translator, so a panel needs no wrapper', () => {
    const markup = renderToStaticMarkup(<Probe />);
    expect(markup).toContain('en:');
    expect(markup).toContain('Sign out');
  });
});

describe('transport messages (AC-8)', () => {
  /** Every `*_MESSAGE` the transport exports, discovered from the barrel itself. */
  const EXPORTED = Object.entries(api)
    .filter(([name, value]) => name.endsWith('_MESSAGE') && typeof value === 'string')
    .map(([, value]) => value as string);

  it('sees the transport constants a user can be shown', () => {
    expect(EXPORTED.length).toBeGreaterThanOrEqual(2);
    expect([...TRANSLATABLE_TRANSPORT_MESSAGES].sort()).toEqual([...EXPORTED].sort());
  });

  it('translates every exported transport message', () => {
    for (const message of EXPORTED) {
      // A constant without a mapping would reach a Chinese screen as English.
      expect(localizeApiError(zh, message), message).not.toBe(message);
      expect(localizeApiError(zh, message)).toMatch(/[\u4e00-\u9fff]/);
    }
  });

  it('leaves an unknown server sentence alone', () => {
    const upstream = 'upstream exploded while streaming';
    expect(localizeApiError(zh, upstream)).toBe(upstream);
    // Exact match only: a message that merely contains ours is not rewritten.
    expect(localizeApiError(zh, `${'Your session has expired. Sign in again.'} Extra`)).toContain(
      'Extra',
    );
  });
});

describe('relative time (AC-10)', () => {
  const NOW = new Date('2025-06-01T12:00:00.000Z').getTime();
  const ago = (ms: number): string => new Date(NOW - ms).toISOString();

  it('classifies into buckets without producing words', () => {
    expect(describeRelativeTime(null, NOW)).toEqual({ kind: 'never' });
    expect(describeRelativeTime(ago(5_000), NOW)).toEqual({ kind: 'now' });
    expect(describeRelativeTime(ago(4 * 60_000), NOW)).toEqual({ kind: 'minutes', value: 4 });
    expect(describeRelativeTime(ago(3 * 3_600_000), NOW)).toEqual({ kind: 'hours', value: 3 });
    expect(describeRelativeTime(ago(2 * 86_400_000), NOW)).toEqual({ kind: 'days', value: 2 });
    expect(describeRelativeTime(ago(40 * 86_400_000), NOW).kind).toBe('absolute');
  });

  it('says it in the operator language, and English is unchanged', () => {
    expect(formatRelativeIn(en, ago(5_000), NOW)).toBe('just now');
    expect(formatRelativeIn(en, ago(4 * 60_000), NOW)).toBe('4 min ago');
    expect(formatRelativeIn(en, ago(3 * 3_600_000), NOW)).toBe('3 h ago');
    expect(formatRelativeIn(en, ago(2 * 86_400_000), NOW)).toBe('2 d ago');
    expect(formatRelativeIn(en, null, NOW)).toBe('never');

    expect(formatRelativeIn(zh, ago(5_000), NOW)).toBe('刚刚');
    expect(formatRelativeIn(zh, ago(4 * 60_000), NOW)).toBe('4 分钟前');
    expect(formatRelativeIn(zh, ago(3 * 3_600_000), NOW)).toBe('3 小时前');
    expect(formatRelativeIn(zh, null, NOW)).toBe('从未');
  });
});

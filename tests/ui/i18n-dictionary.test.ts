/**
 * The dictionaries agree with each other (AC-2).
 *
 * The compile-time guarantee is `Record<MessageKey, string>` on the Chinese tree; what a
 * type cannot see is *semantics*: a translated key whose value is still the English
 * sentence, an empty string, a stray placeholder brace, or a button label long enough to
 * break the header. Those are the failures pinned here.
 */

import { describe, expect, it } from 'vitest';
import { en } from '@/i18n/messages/en';
import { zhCN } from '@/i18n/messages/zh-CN';

const EN_KEYS = Object.keys(en).sort();
const ZH_KEYS = Object.keys(zhCN).sort();

/**
 * Keys whose value is intentionally identical in both languages.
 *
 * `shell.locale.toZh` / `toEn` show a language in its own script (`中文`, `EN`), and
 * `meta.site.titleTemplate` is the brand suffix - translating either would be wrong.
 */
const NON_TRANSLATED_KEYS = new Set<string>([
  'shell.locale.toZh',
  'shell.locale.toEn',
  'meta.site.titleTemplate',
  // C-TRACE: technical abbreviations, identical in both languages by design. A Chinese
  // console saying "实时" where the protocol is named SSE would be worse, not better.
  'trace.list.badge',
  'trace.overview.streamYes',
  'trace.overview.tokens',
]);

const CJK = /[\u4e00-\u9fff]/;

describe('key sets', () => {
  it('defines exactly the same keys in both languages', () => {
    expect(ZH_KEYS).toEqual(EN_KEYS);
  });

  it('has no empty value in either language', () => {
    for (const key of EN_KEYS) {
      expect(en[key as keyof typeof en].length, key).toBeGreaterThan(0);
      expect(zhCN[key as keyof typeof zhCN].length, key).toBeGreaterThan(0);
    }
  });

  it('never puts Han characters into the English dictionary, except the language labels', () => {
    const offenders = EN_KEYS
      // `shell.locale.*` names the other language in its own script on purpose.
      .filter((key) => !key.startsWith('shell.locale.'))
      .filter((key) => CJK.test(en[key as keyof typeof en]));
    expect(offenders).toEqual([]);
  });
});

describe('translation coverage', () => {
  it.each([
    [en, 'AI Routing and Co-Evolution Platform'],
    [zhCN, 'AI 协同进化路由平台'],
  ] as const)('页面摘要包含当前语言的完整产品定义', (messages, definition) => {
    expect(messages['shell.product.definition']).toBe(definition);
    expect(messages['meta.site.description']).toContain(definition);
  });

  it('translates every key it is supposed to translate', () => {
    const untranslated = EN_KEYS.filter((key) => {
      if (NON_TRANSLATED_KEYS.has(key)) return false;
      const english = en[key as keyof typeof en];
      const chinese = zhCN[key as keyof typeof zhCN];
      if (english === chinese) return true;
      // A translated sentence may legitimately keep a brand word or a placeholder; what it
      // must not do is stay pure ASCII English prose.
      return !CJK.test(chinese);
    });
    expect(untranslated, untranslated.join(', ')).toEqual([]);
  });

  it('keeps the placeholders of the English template', () => {
    for (const key of EN_KEYS) {
      const english = en[key as keyof typeof en];
      const chinese = zhCN[key as keyof typeof zhCN];
      const expected = [...english.matchAll(/\{([A-Za-z0-9_]+)\}/g)].map((m) => m[1]).sort();
      const actual = [...chinese.matchAll(/\{([A-Za-z0-9_]+)\}/g)].map((m) => m[1]).sort();
      expect(actual, key).toEqual(expected);
    }
  });

  it('never leaves a placeholder brace unpaired', () => {
    for (const key of EN_KEYS) {
      for (const value of [en[key as keyof typeof en], zhCN[key as keyof typeof zhCN]]) {
        const opens = (value.match(/\{/g) ?? []).length;
        const closes = (value.match(/\}/g) ?? []).length;
        expect(opens, `${key}: ${value}`).toBe(closes);
      }
    }
  });
});

describe('namespace hygiene', () => {
  it('keeps every key inside the namespace its file is named after', () => {
    // The dotted prefix *is* the namespace; a key that starts elsewhere would mean copy
    // drifted into the wrong file and the per-namespace typing no longer means anything.
    for (const key of EN_KEYS) {
      expect(key).toMatch(/^[a-z]+(\.[A-Za-z0-9]+)+$/);
    }
  });

  it('covers the six shell-side namespaces this round ships', () => {
    const prefixes = new Set(EN_KEYS.map((key) => key.split('.')[0] ?? ''));
    for (const prefix of ['common', 'nav', 'shell', 'auth', 'api', 'meta']) {
      expect(prefixes.has(prefix), prefix).toBe(true);
    }
  });
});

describe('length budgets (the header must not wrap)', () => {
  /** Chinese labels are wider per character than Latin ones: 6 Han is already a wide chip. */
  const HAN = /\p{Script=Han}/gu;
  const hanCount = (value: string): number => (value.match(HAN) ?? []).length;

  /** Keys that end up on a button or a badge, where width is layout. */
  const ACTION_LABEL = /\.(toLight|toDark|signIn|signOut|action|admin|member|adminOnly)$/;

  it('keeps every button and badge label within six Han characters', () => {
    const offenders = EN_KEYS
      .filter((key) => ACTION_LABEL.test(key))
      .filter((key) => hanCount(zhCN[key as keyof typeof zhCN]) > 6);
    expect(offenders).toEqual([]);
  });

  it('keeps navigation labels within five Han characters', () => {
    const offenders = EN_KEYS.filter((key) => key.startsWith('nav.') && key.endsWith('.label'))
      .filter((key) => hanCount(zhCN[key as keyof typeof zhCN]) > 5);
    expect(offenders).toEqual([]);
  });
});

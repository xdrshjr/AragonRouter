/**
 * i18n helpers for the UI test suite.
 *
 * The console renders with `renderToStaticMarkup` and no provider (no jsdom in this
 * project), so the tests need two things: a translator to turn the keys the sources now
 * hold back into copy, and a way to render a component in an explicit language.
 *
 * `en` is the authority for the English copy - asserting `en(KEY)` rather than pasting the
 * sentence keeps a test honest about *which key* it is checking, and the dictionary test
 * makes sure that sentence has not changed.
 *
 * The provider is built with `createElement` instead of JSX so this helper can stay a
 * `.ts` module the way the design names it.
 */

import { createElement, type ReactNode } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { LocaleProvider } from '@/i18n/LocaleProvider';
import { createTranslator } from '@/i18n/translate';
import type { Locale, Translator } from '@/i18n/types';

/** English translator: `en('shell.signOut')` -> `'Sign out'`. */
export const en = createTranslator('en').t;

/** Chinese translator: `zh('shell.signOut')` -> `'退出登录'`. */
export const zh = createTranslator('zh-CN').t;

export const enTranslator: Translator = createTranslator('en');
export const zhTranslator: Translator = createTranslator('zh-CN');

/**
 * Render `node` inside a `LocaleProvider` pinned to `locale`.
 *
 * Use this whenever the assertion is about *translated* output: a bare
 * `renderToStaticMarkup` renders English by design (the detached default), which is what
 * the historical tests rely on.
 */
export function renderWithLocale(node: ReactNode, locale: Locale): string {
  return renderToStaticMarkup(
    createElement(LocaleProvider, { initialLocale: locale, children: node }),
  );
}

/** Convenience wrapper: Chinese markup for one node. */
export function renderZh(node: ReactNode): string {
  return renderWithLocale(node, 'zh-CN');
}

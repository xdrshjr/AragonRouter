/**
 * The static dictionaries, one entry per shipped language.
 *
 * Both trees are plain objects bundled with the client: ~900 keys each, ~30 KB gzipped
 * together. They are *not* code-split per route on purpose - every panel can be opened
 * from the shell, and a lazy chunk would reintroduce exactly the "English for a moment"
 * flash that putting the language on the server was meant to remove.
 */
import type { MessageKey } from '@/i18n/messages/en';
import { en } from '@/i18n/messages/en';
import { zhCN } from '@/i18n/messages/zh-CN';
import type { Locale } from '@/i18n/types';

/** One language's complete key map. */
export type MessageDict = Record<MessageKey, string>;

/** `en` is the shape authority; `zh-CN` is checked against it at compile time. */
export const MESSAGES: Record<Locale, MessageDict> = {
  en,
  'zh-CN': zhCN,
};

export type { MessageKey } from '@/i18n/messages/en';

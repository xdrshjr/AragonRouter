/**
 * The words around the example code: which dictionary key each label comes from, and the one
 * sentence that has a link and a variable inside it. The code itself is never copy; it lives in
 * `snippet-builders.ts` and is the same in every language.
 */

import type { ToastInput } from '@/components/ui/Toast';
import {
  SNIPPET_KEY_REFERENCE,
  type SnippetLanguage,
} from '@/components/console/media/snippets/snippet-builders';
import type { Translate } from '@/i18n/types';

/** Product names, not sentences: they read the same in every language. */
export const SNIPPET_LANGUAGE_LABELS: Readonly<Record<SnippetLanguage, string>> = {
  curl: 'curl',
  python: 'Python',
  node: 'Node.js',
};

/** The two steps of the video example. */
export type SnippetStep = 'submit' | 'poll';

export function snippetStepTitle(t: Translate, step: SnippetStep): string {
  return t(step === 'submit' ? 'media.snippet.stepSubmit' : 'media.snippet.stepPoll');
}

/** The toast after a copy; a failure says what to do instead of just that it failed. */
export function snippetCopyToast(t: Translate, isCopied: boolean): ToastInput {
  return isCopied
    ? { title: t('media.snippet.toastCopied'), tone: 'success' }
    : { title: t('media.snippet.toastCopyFailed'), tone: 'warning' };
}

/** One run of the key sentence: plain words, the variable name, or the link to "my keys". */
export interface KeyNotePart {
  kind: 'text' | 'variable' | 'link';
  text: string;
}

const KEY_NOTE_TOKEN = /(\{variable\}|\{link\})/;

/**
 * The sentence "replace the variable with a key you created in ..." as runs the panel can dress
 * (the variable in code type, the page name as a link). The placeholders stay in the dictionary
 * text, so each language puts them where its own word order wants them.
 */
export function describeKeyNote(t: Translate): KeyNotePart[] {
  return t('media.snippet.keyNote')
    .split(KEY_NOTE_TOKEN)
    .filter((run) => run.length > 0)
    .map((run): KeyNotePart => {
      if (run === '{variable}') return { kind: 'variable', text: SNIPPET_KEY_REFERENCE };
      if (run === '{link}') return { kind: 'link', text: t('nav.myKeys.label') };
      return { kind: 'text', text: run };
    });
}

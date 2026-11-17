'use client';

import { useState, useSyncExternalStore, type ReactNode } from 'react';
import Link from 'next/link';
import { ChevronRight, Terminal } from 'lucide-react';
import { cn } from '@/components/ui/cn';
import { CopyButton } from '@/components/ui/CopyButton';
import { Tabs } from '@/components/ui/Tabs';
import { useToast } from '@/components/ui/Toast';
import { CONSOLE_BASE_PATH } from '@/components/console/nav';
import {
  SNIPPET_LANGUAGES,
  SNIPPET_PLACEHOLDER_ORIGIN,
  buildSnippet,
  buildVideoPollSnippet,
  countOmittedValues,
  resolveSnippetOrigin,
  type SnippetLanguage,
  type SnippetRequest,
} from '@/components/console/media/snippets/snippet-builders';
import {
  SNIPPET_LANGUAGE_LABELS,
  describeKeyNote,
  snippetCopyToast,
  snippetStepTitle,
  type KeyNotePart,
} from '@/components/console/media/snippets/snippet-copy';
import { useI18n } from '@/i18n/LocaleProvider';

const MY_KEYS_PATH = `${CONSOLE_BASE_PATH}/my-keys`;

const SUMMARY_CLASS = cn(
  'flex cursor-pointer list-none select-none items-center gap-2 rounded-md px-3 py-2',
  'text-xs font-medium text-text [&::-webkit-details-marker]:hidden',
  'focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2',
  'focus-visible:outline-brand',
);

const CODE_CLASS = cn(
  'mono max-h-72 overflow-auto rounded-md border border-border-strong bg-surface-2 p-3',
  'text-[11px] leading-4 text-text',
  'focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2',
  'focus-visible:outline-brand',
);

const LINK_CLASS = cn(
  'rounded-sm text-brand underline underline-offset-2 hover:no-underline',
  'focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2',
  'focus-visible:outline-brand',
);

const CHEVRON_CLASS = cn(
  'shrink-0 text-muted transition-transform duration-150 group-open:rotate-90',
  'motion-reduce:transition-none',
);

const NOTE_CLASS = 'text-[11px] leading-4 text-muted';

function subscribeNever(): () => void {
  return () => undefined;
}

/** `window.location.origin`, or the placeholder when it is not a plain `http(s)` origin. */
export function readBrowserOrigin(): string {
  return resolveSnippetOrigin(window.location.origin);
}

function readServerOrigin(): string {
  return SNIPPET_PLACEHOLDER_ORIGIN;
}

/**
 * The origin the examples print. The server render and the hydrating first client render both
 * use the placeholder, so the markup matches; the page's own origin replaces it afterwards (the
 * same hydration-safe rule as `useCardLayout`, through a store that never changes).
 */
export function useSnippetOrigin(): string {
  return useSyncExternalStore(subscribeNever, readBrowserOrigin, readServerOrigin);
}

interface SnippetBlockProps {
  code: string;
  language: SnippetLanguage;
  /** Names the step when there are two; `null` for a single example. */
  caption: string | null;
  onCopied: (isCopied: boolean) => void;
}

/** One example: its caption, a copy button, and the code in a keyboard-reachable region. */
function SnippetBlock({ code, language, caption, onCopied }: SnippetBlockProps): ReactNode {
  const { t } = useI18n();
  const languageName = SNIPPET_LANGUAGE_LABELS[language];
  const copyName = t('media.snippet.copyExample', { language: languageName });
  const rowClass = caption === null ? 'justify-end' : 'justify-between';
  return (
    <div className="space-y-1.5">
      <div className={cn('flex items-center gap-2', rowClass)}>
        {caption === null ? null : <p className="label-caps">{caption}</p>}
        <CopyButton
          value={code}
          label={t('media.snippet.copy')}
          ariaLabel={caption === null ? copyName : `${caption} - ${copyName}`}
          onResult={onCopied}
        />
      </div>
      <pre
        tabIndex={0}
        role="region"
        aria-label={caption ?? t('media.snippet.codeLabel', { language: languageName })}
        className={CODE_CLASS}
      >
        <code>{code}</code>
      </pre>
    </div>
  );
}

function KeyNoteRun({ part }: { part: KeyNotePart }): ReactNode {
  if (part.kind === 'variable') return <code className="mono text-text">{part.text}</code>;
  if (part.kind === 'link') {
    return (
      <Link href={MY_KEYS_PATH} className={LINK_CLASS}>
        {part.text}
      </Link>
    );
  }
  return part.text;
}

/** "Replace $ARAGON_API_KEY with a key you created in My credentials." */
function KeyNote(): ReactNode {
  const { t } = useI18n();
  return (
    <p className={NOTE_CLASS}>
      {describeKeyNote(t).map((part, index) => (
        <KeyNoteRun key={`${part.kind}-${index}`} part={part} />
      ))}
    </p>
  );
}

export interface SnippetViewProps {
  request: SnippetRequest;
  /** A video is a job: the example adds the step that reads it. */
  hasJobPoll: boolean;
  origin: string;
  language: SnippetLanguage;
  onLanguageChange: (language: SnippetLanguage) => void;
}

/**
 * The panel with every state passed in, so each can be rendered on its own. It is a native
 * disclosure: closed until opened, operable with Enter and Space, announced by the browser.
 */
export function SnippetView({
  request,
  hasJobPoll,
  origin,
  language,
  onLanguageChange,
}: SnippetViewProps): ReactNode {
  const { t } = useI18n();
  const toast = useToast();
  const poll = hasJobPoll ? buildVideoPollSnippet(language, origin) : null;
  const onCopied = (isCopied: boolean): void => {
    toast.push(snippetCopyToast(t, isCopied));
  };
  return (
    <details className="group rounded-md border border-border">
      <summary className={SUMMARY_CLASS}>
        <ChevronRight size={14} aria-hidden="true" className={CHEVRON_CLASS} />
        <Terminal size={14} aria-hidden="true" className="shrink-0 text-muted" />
        <span>{t('media.snippet.title')}</span>
      </summary>
      <div className="space-y-3 border-t border-border p-3">
        <p className={NOTE_CLASS}>{t('media.snippet.description')}</p>
        <Tabs
          items={SNIPPET_LANGUAGES.map((value) => ({
            value,
            label: SNIPPET_LANGUAGE_LABELS[value],
          }))}
          value={language}
          onChange={onLanguageChange}
          label={t('media.snippet.languageLabel')}
        />
        <div role="tabpanel" aria-label={SNIPPET_LANGUAGE_LABELS[language]} className="space-y-3">
          <SnippetBlock
            code={buildSnippet(request, language, origin)}
            language={language}
            caption={poll === null ? null : snippetStepTitle(t, 'submit')}
            onCopied={onCopied}
          />
          {poll === null ? null : (
            <SnippetBlock
              code={poll}
              language={language}
              caption={snippetStepTitle(t, 'poll')}
              onCopied={onCopied}
            />
          )}
        </div>
        {countOmittedValues(request.body) > 0 ? (
          <p className={NOTE_CLASS}>{t('media.snippet.omittedNote')}</p>
        ) : null}
        <KeyNote />
      </div>
    </details>
  );
}

export interface SnippetPanelProps {
  request: SnippetRequest;
  hasJobPoll?: boolean;
}

/**
 * "Code examples" under a Studio form: the request the form would send right now, in curl,
 * Python and Node.js, with a copy button. It is the step from the Studio to the API, so it says
 * where the key comes from instead of printing one.
 */
export function SnippetPanel({ request, hasJobPoll = false }: SnippetPanelProps): ReactNode {
  const origin = useSnippetOrigin();
  const [language, setLanguage] = useState<SnippetLanguage>('curl');
  return (
    <SnippetView
      request={request}
      hasJobPoll={hasJobPoll}
      origin={origin}
      language={language}
      onLanguageChange={setLanguage}
    />
  );
}

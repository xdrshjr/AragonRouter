'use client';

import { useMemo, useState, type ReactNode } from 'react';
import { Download, Maximize2 } from 'lucide-react';
import { Button } from '@/components/ui/Button';
import { CopyButton } from '@/components/ui/CopyButton';
import { cn } from '@/components/ui/cn';
import { useI18n } from '@/i18n/LocaleProvider';

/**
 * C-TRACE: the body viewer (spec §8.3).
 *
 * Two modes, because the two things an administrator does with stored text are different:
 * read JSON structurally (a request body, a fast-model prompt) and read prose (an answer, an
 * injected envelope). `<pre>` with soft wrap serves the second; a pretty-printed tree serves
 * the first.
 *
 * Virtual scrolling is *not* implemented as a windowing library: the text arrives already
 * bounded by `TRACE_BODY_MAX_BYTES`, and a 64 KiB `<pre>` renders in one frame. What is
 * implemented is the honest part - a hard cap on what is rendered at once, with a "show
 * everything" switch, so a pathological body cannot lock the main thread.
 */

/** Thousands separators, computed rather than looked up.
 *
 * The locale-aware separator helpers render differently per machine, so the server and the
 * client would disagree on the first paint. This is the deterministic equivalent.
 */
function groupDigits(value: number): string {
  const digits = String(Math.trunc(Math.abs(value)));
  let out = '';
  for (let index = 0; index < digits.length; index += 1) {
    const fromEnd = digits.length - index;
    out += digits[index];
    if (fromEnd > 1 && fromEnd % 3 === 1) out += ',';
  }
  return out;
}

/**
 * Characters rendered before the "show all" control appears. */
const RENDER_CAP = 120_000;

export interface TraceBodyViewerProps {
  /** The text to show; `undefined` while it is still loading. */
  text: string | null;
  /** Mime hint: `application/json` gets the tree view by default. */
  mime: string;
  /** Show the download/copy toolbar. */
  actions?: boolean;
  /** File name used by the download action. */
  downloadName?: string;
  className?: string;
  /** Rendered above the text (a truncation banner, a reveal notice). */
  banner?: ReactNode;
  /**
   * Character range to highlight, e.g. the injected entry a row was clicked on (AC-5).
   *
   * The range comes from the server, which computed it against this very text, so the highlight
   * cannot drift from what the model received. Ignored when it falls outside the text.
   */
  highlight?: { start: number; end: number } | null;
}

/**
 * The text with one slice wrapped in `<mark>`.
 *
 * Split into three string children rather than a per-character map: a 64 KiB body would
 * otherwise become 64 000 React nodes and lock the main thread on the one screen an
 * administrator opens to investigate a slow request.
 */
function Highlighted({
  text,
  highlight,
}: {
  text: string;
  highlight: { start: number; end: number } | null;
}): ReactNode {
  if (!highlight || highlight.end <= highlight.start) return <>{text}</>;
  const start = Math.max(0, Math.min(highlight.start, text.length));
  const end = Math.max(start, Math.min(highlight.end, text.length));
  if (start === end) return <>{text}</>;
  return (
    <>
      {text.slice(0, start)}
      <mark className="rounded-sm bg-[color:var(--brand-soft)] text-brand">
        {text.slice(start, end)}
      </mark>
      {text.slice(end)}
    </>
  );
}

/** Try to parse JSON once per text; returns `null` for prose. */
function parseJson(text: string): unknown | null {
  const trimmed = text.trim();
  if (!trimmed.startsWith('{') && !trimmed.startsWith('[')) return null;
  try {
    return JSON.parse(trimmed) as unknown;
  } catch {
    return null;
  }
}

/** Indented JSON with stable key order, which is what makes two bodies comparable by eye. */
function prettyJson(value: unknown): string {
  try {
    return JSON.stringify(value, null, 2);
  } catch {
    return String(value);
  }
}

/**
 * The stored text, with the two affordances the design asks for and nothing else.
 *
 * `role="region"` + `tabIndex` makes the block keyboard-scrollable, which a bare `<pre>`
 * is not: an administrator reviewing a long prompt with `j`/`k` must still be able to reach
 * the scroll container.
 */
export function TraceBodyViewer({
  text,
  mime,
  actions = true,
  downloadName,
  className,
  banner,
  highlight = null,
}: TraceBodyViewerProps): ReactNode {
  const { t } = useI18n();
  const [wrap, setWrap] = useState(true);
  const [showAll, setShowAll] = useState(false);
  const [jsonView, setJsonView] = useState(mime.includes('json'));

  const parsed = useMemo(() => (text ? parseJson(text) : null), [text]);
  const rendered = useMemo(() => {
    if (text === null) return '';
    const body = jsonView && parsed !== null ? prettyJson(parsed) : text;
    return showAll || body.length <= RENDER_CAP ? body : body.slice(0, RENDER_CAP);
  }, [jsonView, parsed, showAll, text]);

  const clipped = text !== null && rendered.length < (jsonView && parsed !== null ? prettyJson(parsed).length : text.length);

  const onDownload = (): void => {
    if (text === null) return;
    const blob = new Blob([text], { type: mime });
    const url = URL.createObjectURL(blob);
    const anchor = document.createElement('a');
    anchor.href = url;
    anchor.download = downloadName ?? 'trace-body.json';
    anchor.click();
    URL.revokeObjectURL(url);
  };

  return (
    <div className={cn('flex min-w-0 flex-col gap-2', className)}>
      {banner}
      {actions ? (
        <div className="flex flex-wrap items-center gap-1.5">
          <CopyButton value={text ?? ''} label={t('trace.copy')} />
          <Button variant="ghost" size="sm" onClick={onDownload} disabled={text === null}>
            <Download size={13} aria-hidden="true" />
            {t('trace.download')}
          </Button>
          <Button
            variant={wrap ? 'secondary' : 'ghost'}
            size="sm"
            aria-pressed={wrap}
            onClick={() => {
              setWrap((value) => !value);
            }}
          >
            {t('trace.wrap')}
          </Button>
          {parsed !== null ? (
            <Button
              variant={jsonView ? 'secondary' : 'ghost'}
              size="sm"
              aria-pressed={jsonView}
              onClick={() => {
                setJsonView((value) => !value);
              }}
            >
              <Maximize2 size={13} aria-hidden="true" />
              {jsonView ? 'JSON' : 'Raw'}
            </Button>
          ) : null}
        </div>
      ) : null}
      <pre
        role="region"
        tabIndex={0}
        aria-label={t('trace.title')}
        className={cn(
          // Monospace, tabular, 12px: the density the design asks for (spec §8.3).
          'mono max-h-[28rem] min-w-0 overflow-auto rounded-md border border-border bg-surface-2 p-3 text-[12px] leading-5 text-text',
          'focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand',
          wrap ? 'whitespace-pre-wrap break-words' : 'whitespace-pre',
        )}
      >
        {text === null ? (
          '…'
        ) : rendered.length === 0 ? (
          '\u00a0'
        ) : (
          <Highlighted text={rendered} highlight={highlight} />
        )}
      </pre>
      {clipped && !showAll ? (
        <Button
          variant="ghost"
          size="sm"
          onClick={() => {
            setShowAll(true);
          }}
        >
          {t('trace.expand')} ({groupDigits(RENDER_CAP)} / {groupDigits(text?.length ?? 0)})
        </Button>
      ) : null}
    </div>
  );
}

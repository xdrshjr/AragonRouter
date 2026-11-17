/**
 * AC-49 (RT-12 / W3-7), the panel half: the collapsible "code examples" under each Studio form.
 *
 * The suite has no DOM, so what a member does is covered in two halves that meet in the middle:
 * every state (language, origin, video) is rendered to static markup through `SnippetView`, and
 * the handlers are read off the real children (`Tabs`, `CopyButton`, the toast) that the view
 * hands them to. The text of the examples themselves is pinned in `snippet-builders.test.ts`.
 */

import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { renderToStaticMarkup } from 'react-dom/server';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { ImageTab } from '@/components/console/media/ImageTab';
import { SearchTab } from '@/components/console/media/SearchTab';
import { VideoTab } from '@/components/console/media/VideoTab';
import { VoiceTab } from '@/components/console/media/VoiceTab';
import {
  SnippetPanel,
  SnippetView,
  readBrowserOrigin,
} from '@/components/console/media/snippets/SnippetPanel';
import {
  SNIPPET_LANGUAGES,
  SNIPPET_PLACEHOLDER_ORIGIN,
  buildSnippet,
  buildVideoPollSnippet,
  type SnippetLanguage,
  type SnippetRequest,
} from '@/components/console/media/snippets/snippet-builders';
import {
  buildImageRequest,
  buildSearchRequest,
  buildSpeechRequest,
  buildVideoRequest,
  initialImageForm,
  initialSpeechForm,
  initialVideoForm,
} from '@/components/console/media/studio-forms';
import {
  readImageLimits,
  readSearchLimits,
  readSpeechLimits,
  readVideoLimits,
} from '@/components/console/media/studio-limits';
import { en as enDictionary } from '@/i18n/messages/en';
import { zhCN } from '@/i18n/messages/zh-CN';
import { en, renderWithLocale, renderZh, zh } from '../support/i18n';
import { attrOf, openTags, textOf } from './support/html';
import { allCapabilities, capabilityFixture } from './support/fixtures';

interface Captured {
  tabs: Array<{ value: string; onChange: (value: string) => void; items: unknown[] }>;
  copies: Array<{ value: string; ariaLabel?: string; onResult?: (isCopied: boolean) => void }>;
  toasts: Array<{ title: string; tone?: string }>;
}

const captured = vi.hoisted((): Captured => ({ tabs: [], copies: [], toasts: [] }));

// The real components still render; the wrappers only record what they were handed.
vi.mock('@/components/ui/Tabs', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/components/ui/Tabs')>();
  return {
    ...actual,
    Tabs: (props: Parameters<typeof actual.Tabs>[0]) => {
      captured.tabs.push(props as unknown as Captured['tabs'][number]);
      return actual.Tabs(props);
    },
  };
});
vi.mock('@/components/ui/CopyButton', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/components/ui/CopyButton')>();
  return {
    ...actual,
    CopyButton: (props: Parameters<typeof actual.CopyButton>[0]) => {
      captured.copies.push(props);
      return actual.CopyButton(props);
    },
  };
});
vi.mock('@/components/ui/Toast', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/components/ui/Toast')>();
  return {
    ...actual,
    useToast: () => ({
      push: (toast: Captured['toasts'][number]) => {
        captured.toasts.push(toast);
        return 1;
      },
      dismiss: () => undefined,
    }),
  };
});

beforeEach(() => {
  captured.tabs.length = 0;
  captured.copies.length = 0;
  captured.toasts.length = 0;
});

const SRC = fileURLToPath(new URL('../../../src/', import.meta.url));
const SNIPPET_DIR = 'components/console/media/snippets';
const SNIPPET_FILES = ['SnippetPanel.tsx', 'snippet-builders.ts', 'snippet-copy.ts'];

function source(relative: string): string {
  return readFileSync(join(SRC, relative), 'utf8');
}

const ORIGIN = 'https://studio.example.test';

const SNIPPET_KEYS = Object.keys(enDictionary).filter((key) => key.startsWith('media.snippet.'));

const REQUEST: SnippetRequest = {
  method: 'POST',
  path: '/api/v1/media/images/generations',
  body: { prompt: "it's a $(echo pwned) lake", count: 1, watermark: true },
};

const VIDEO_REQUEST: SnippetRequest = {
  method: 'POST',
  path: '/api/v1/media/videos/generations',
  body: { prompt: 'A fox runs through snow', mode: 'description' },
};

function unescape(html: string): string {
  return html
    .replace(/&quot;/g, '"')
    .replace(/&#x27;/g, "'")
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&amp;/g, '&');
}

/** The text of every `<pre><code>` of `html`, as the browser would show it. */
function codeBlocks(html: string): string[] {
  return [...html.matchAll(/<pre\b[^>]*><code>([\s\S]*?)<\/code><\/pre>/g)].map((match) =>
    unescape(match[1] ?? ''),
  );
}

function view(
  language: SnippetLanguage,
  request: SnippetRequest = REQUEST,
  options: { hasJobPoll?: boolean; origin?: string; onLanguageChange?: () => void } = {},
): string {
  return renderToStaticMarkup(
    <SnippetView
      request={request}
      hasJobPoll={options.hasJobPoll ?? false}
      origin={options.origin ?? ORIGIN}
      language={language}
      onLanguageChange={options.onLanguageChange ?? (() => undefined)}
    />,
  );
}

/* ------------------------------------------------------------------ the panel */

describe('the collapsible panel', () => {
  it('is a closed native disclosure whose summary names it', () => {
    const html = view('curl');
    const details = openTags(html, 'details');
    expect(details).toHaveLength(1);
    expect(attrOf(details[0] ?? '', 'open')).toBeNull();
    expect(html).toMatch(/<summary\b[^>]*>[\s\S]*?<\/summary>/);
    expect(textOf(html.match(/<summary\b[\s\S]*?<\/summary>/)?.[0] ?? '')).toContain(
      en('media.snippet.title'),
    );
  });

  it('shows the three languages as tabs, the first one selected', () => {
    const html = view('curl');
    const tabs = openTags(html, 'button').filter((tag) => attrOf(tag, 'role') === 'tab');
    expect(tabs).toHaveLength(3);
    expect(tabs.map((tag) => attrOf(tag, 'aria-selected'))).toEqual(['true', 'false', 'false']);
    const labels = [...html.matchAll(/role="tab"[^>]*>([^<]*)</g)].map((match) => match[1]);
    expect(labels).toEqual(['curl', 'Python', 'Node.js']);
    expect(html).toContain(`aria-label="${en('media.snippet.languageLabel')}"`);
  });

  it('prints the example in a focusable, named code region', () => {
    const html = view('curl');
    const pre = openTags(html, 'pre');
    expect(pre).toHaveLength(1);
    expect(attrOf(pre[0] ?? '', 'tabindex')).toBe('0');
    expect(attrOf(pre[0] ?? '', 'aria-label')).toBe(
      en('media.snippet.codeLabel', { language: 'curl' }),
    );
    expect(codeBlocks(html)).toEqual([buildSnippet(REQUEST, 'curl', ORIGIN)]);
  });

  it('copies exactly what is printed, with a button named for its language', () => {
    view('python');
    expect(captured.copies).toHaveLength(1);
    expect(captured.copies[0]?.value).toBe(buildSnippet(REQUEST, 'python', ORIGIN));
    expect(captured.copies[0]?.ariaLabel).toBe(
      en('media.snippet.copyExample', { language: 'Python' }),
    );
  });

  it('says where the key comes from, with a link to the page that creates one', () => {
    const html = view('curl');
    expect(html).toMatch(/<code[^>]*>\$ARAGON_API_KEY<\/code>/);
    const link = openTags(html, 'a').find((tag) => attrOf(tag, 'href') === '/console/my-keys');
    expect(link).toBeDefined();
    const text = textOf(html);
    const [before, after] = en('media.snippet.keyNote').split('{variable}');
    expect(text).toContain(before?.trim());
    expect(text).toContain(en('nav.myKeys.label'));
    expect(after).toContain('{link}');
  });

  it('keeps the same sentence in Chinese, in the Chinese word order', () => {
    const html = renderZh(
      <SnippetView
        request={REQUEST}
        hasJobPoll={false}
        origin={ORIGIN}
        language="curl"
        onLanguageChange={() => undefined}
      />,
    );
    expect(textOf(html)).toContain(zh('media.snippet.title'));
    // Tags become spaces in `textOf`; the sentence has none around its code and its link.
    expect(textOf(html).replace(/\s+/g, '')).toContain(
      '把$ARAGON_API_KEY换成你在「我的凭证」里创建的Key。',
    );
    expect(html).toContain(`aria-label="${zh('media.snippet.languageLabel')}"`);
  });

  it('warns only when a long value was left out', () => {
    expect(unescape(textOf(view('curl')))).not.toContain(en('media.snippet.omittedNote'));
    const long: SnippetRequest = {
      method: 'POST',
      path: REQUEST.path,
      body: { prompt: 'x', referenceImage: `data:image/png;base64,${'A'.repeat(400)}` },
    };
    const html = view('curl', long);
    expect(unescape(textOf(html))).toContain(en('media.snippet.omittedNote'));
    expect(codeBlocks(html)[0]).toContain('"<omitted 422 chars>"');
  });
});

describe('the video example has two steps', () => {
  it('prints the submit and then the poll, each with its own copy button', () => {
    const html = view('node', VIDEO_REQUEST, { hasJobPoll: true });
    expect(codeBlocks(html)).toEqual([
      buildSnippet(VIDEO_REQUEST, 'node', ORIGIN),
      buildVideoPollSnippet('node', ORIGIN),
    ]);
    expect(textOf(html)).toContain(en('media.snippet.stepSubmit'));
    expect(textOf(html)).toContain(en('media.snippet.stepPoll'));
    expect(captured.copies.map((copy) => copy.value)).toEqual(codeBlocks(html));
    expect(openTags(html, 'pre').map((tag) => attrOf(tag, 'aria-label'))).toEqual([
      en('media.snippet.stepSubmit'),
      en('media.snippet.stepPoll'),
    ]);
  });

  it('has no step titles and no poll for the other tabs', () => {
    const html = view('node');
    expect(codeBlocks(html)).toHaveLength(1);
    expect(textOf(html)).not.toContain(en('media.snippet.stepSubmit'));
    expect(html).not.toContain('/api/v1/media/jobs/');
  });
});

/* ------------------------------------------------------------------ language and origin */

describe('switching the language', () => {
  for (const language of SNIPPET_LANGUAGES) {
    it(`shows the ${language} example and marks its tab`, () => {
      const html = view(language, REQUEST, { hasJobPoll: true });
      const tabs = openTags(html, 'button').filter((tag) => attrOf(tag, 'role') === 'tab');
      const selected = tabs.map((tag) => attrOf(tag, 'aria-selected') === 'true');
      expect(selected).toEqual(SNIPPET_LANGUAGES.map((entry) => entry === language));
      expect(codeBlocks(html)).toEqual([
        buildSnippet(REQUEST, language, ORIGIN),
        buildVideoPollSnippet(language, ORIGIN),
      ]);
    });
  }

  it('hands the tab list a handler that selects the language it was asked for', () => {
    const select = vi.fn();
    view('curl', REQUEST, { onLanguageChange: select });
    const tabs = captured.tabs[0];
    expect(tabs?.items).toEqual([
      { value: 'curl', label: 'curl' },
      { value: 'python', label: 'Python' },
      { value: 'node', label: 'Node.js' },
    ]);
    tabs?.onChange('node');
    expect(select).toHaveBeenCalledWith('node');
  });

  it('keeps the language state in the panel and feeds it to the view', () => {
    const panel = source(`${SNIPPET_DIR}/SnippetPanel.tsx`);
    expect(panel).toContain("useState<SnippetLanguage>('curl')");
    expect(panel).toContain('onLanguageChange={setLanguage}');
  });
});

describe('the origin', () => {
  it('is the placeholder on the first frame and on the server', () => {
    const html = renderToStaticMarkup(<SnippetPanel request={REQUEST} />);
    expect(codeBlocks(html)[0]).toContain(`'${SNIPPET_PLACEHOLDER_ORIGIN}/api/v1/media/`);
    expect(html).not.toContain('localhost');
  });

  it('is the page origin once the browser answers, and the view prints it', () => {
    vi.stubGlobal('window', { location: { origin: 'http://localhost:3000' } });
    try {
      expect(readBrowserOrigin()).toBe('http://localhost:3000');
    } finally {
      vi.unstubAllGlobals();
    }
    expect(codeBlocks(view('curl', REQUEST, { origin: 'http://localhost:3000' }))[0]).toContain(
      "'http://localhost:3000/api/v1/media/images/generations'",
    );
  });

  it('falls back to the placeholder for an origin that cannot be printed safely', () => {
    vi.stubGlobal('window', { location: { origin: "https://x.test'; id; '" } });
    try {
      expect(readBrowserOrigin()).toBe(SNIPPET_PLACEHOLDER_ORIGIN);
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it('is read through a store that has a server snapshot, so hydration cannot mismatch', () => {
    const panel = source(`${SNIPPET_DIR}/SnippetPanel.tsx`);
    expect(panel).toContain('useSyncExternalStore(');
    expect(panel).toMatch(/useSyncExternalStore\(\s*subscribeNever,\s*readBrowserOrigin,/);
    expect(panel).toContain('SNIPPET_PLACEHOLDER_ORIGIN');
  });
});

/* ------------------------------------------------------------------ copy */

describe('the copy button', () => {
  it('says "Example copied" through the toast when the clipboard took it', () => {
    view('curl');
    captured.copies[0]?.onResult?.(true);
    expect(captured.toasts).toEqual([{ title: en('media.snippet.toastCopied'), tone: 'success' }]);
  });

  it('tells the member to copy by hand when the clipboard refused', () => {
    view('curl');
    captured.copies[0]?.onResult?.(false);
    expect(captured.toasts).toEqual([
      { title: en('media.snippet.toastCopyFailed'), tone: 'warning' },
    ]);
  });

  it('speaks Chinese in the toast too', () => {
    renderWithLocale(
      <SnippetView
        request={REQUEST}
        hasJobPoll={false}
        origin={ORIGIN}
        language="curl"
        onLanguageChange={() => undefined}
      />,
      'zh-CN',
    );
    captured.copies[0]?.onResult?.(true);
    expect(captured.toasts[0]?.title).toBe(zh('media.snippet.toastCopied'));
  });

  it('uses the shared copy button and the shared toast, not a clipboard call of its own', () => {
    const panel = source(`${SNIPPET_DIR}/SnippetPanel.tsx`);
    expect(panel).toContain("from '@/components/ui/CopyButton'");
    expect(panel).toContain("from '@/components/ui/Toast'");
    expect(panel).not.toContain('navigator.clipboard');
  });
});

/* ------------------------------------------------------------------ files and copy */

describe('the files of the feature', () => {
  it('hold no Han character: every word goes through the dictionary', () => {
    for (const file of SNIPPET_FILES) {
      expect(source(`${SNIPPET_DIR}/${file}`), file).not.toMatch(/[一-鿿]/);
    }
  });

  it('use only the console tokens: no colour literal, no palette class', () => {
    const colours = [
      'white', 'black', 'gray', 'slate', 'zinc', 'neutral', 'stone', 'red', 'orange', 'amber',
      'yellow', 'lime', 'green', 'emerald', 'teal', 'cyan', 'sky', 'blue', 'indigo', 'violet',
      'purple', 'fuchsia', 'pink', 'rose',
    ];
    const utilities = 'bg|text|border|ring|outline|fill|stroke';
    const palette = new RegExp(`\\b(?:${utilities})-(?:${colours.join('|')})\\b`);
    for (const file of ['SnippetPanel.tsx', 'snippet-copy.ts']) {
      const text = source(`${SNIPPET_DIR}/${file}`);
      expect(text, file).not.toMatch(/#[0-9a-fA-F]{3,8}\b/);
      expect(text, file).not.toMatch(/\brgba?\(|\bhsla?\(/);
      expect(text, file).not.toMatch(palette);
    }
  });

  it('give every interactive element a visible focus ring', () => {
    const panel = source(`${SNIPPET_DIR}/SnippetPanel.tsx`);
    const rings = panel.match(/focus-visible:outline-brand/g) ?? [];
    // the summary, the code region and the link; the tabs and the copy button bring their own
    expect(rings.length).toBeGreaterThanOrEqual(3);
  });

  it('define the same sentences in both languages, with the same placeholders', () => {
    const keys = (dictionary: Record<string, string>): string[] =>
      Object.keys(dictionary)
        .filter((key) => key.startsWith('media.snippet.'))
        .sort();
    const enKeys = keys(enDictionary);
    expect(enKeys.length).toBeGreaterThanOrEqual(10);
    expect(keys(zhCN)).toEqual(enKeys);
    for (const key of enKeys) {
      const holes = (text: string): string[] =>
        [...text.matchAll(/\{([A-Za-z0-9_]+)\}/g)].map((match) => match[1] ?? '').sort();
      expect(holes((zhCN as Record<string, string>)[key] ?? ''), key).toEqual(
        holes((enDictionary as Record<string, string>)[key] ?? ''),
      );
      expect((zhCN as Record<string, string>)[key], key).toMatch(/[一-鿿]/);
    }
  });

  it('use every key they define', () => {
    const text = SNIPPET_FILES.map((file) => source(`${SNIPPET_DIR}/${file}`)).join('\n');
    for (const key of SNIPPET_KEYS) {
      expect(text, key).toContain(`'${key}'`);
    }
  });

  it('never put a word of the examples into the dictionary', () => {
    for (const key of SNIPPET_KEYS) {
      const value = (enDictionary as Record<string, string>)[key] ?? '';
      expect(value, key).not.toMatch(/curl|import |await |requests\./);
    }
  });
});

/* ------------------------------------------------------------------ under each tab */

describe('mounted under each Studio form', () => {
  const imageCapability = capabilityFixture('ai_image');
  const videoCapability = capabilityFixture('ai_video');
  const voiceCapability = capabilityFixture('tts');
  const tab = {
    capability: undefined as unknown,
    onSpent: () => undefined,
    handoff: null,
    onHandoff: () => undefined,
  };

  it('shows, on the image tab, the request the Generate button sends', () => {
    const limits = readImageLimits(imageCapability.limits);
    const html = renderToStaticMarkup(<ImageTab {...tab} capability={imageCapability} />);
    const request = {
      method: 'POST' as const,
      path: '/api/v1/media/images/generations',
      body: buildImageRequest(initialImageForm(limits), limits),
    };
    expect(codeBlocks(html)).toEqual([buildSnippet(request, 'curl', SNIPPET_PLACEHOLDER_ORIGIN)]);
  });

  it('shows, on the video tab, the submit the form sends and the poll that follows', () => {
    const limits = readVideoLimits(videoCapability.limits);
    const html = renderToStaticMarkup(<VideoTab {...tab} capability={videoCapability} />);
    const request = {
      method: 'POST' as const,
      path: '/api/v1/media/videos/generations',
      body: buildVideoRequest(initialVideoForm(limits), limits),
    };
    expect(codeBlocks(html)).toEqual([
      buildSnippet(request, 'curl', SNIPPET_PLACEHOLDER_ORIGIN),
      buildVideoPollSnippet('curl', SNIPPET_PLACEHOLDER_ORIGIN),
    ]);
  });

  it('shows, on the voice tab, the request with the voice the form would use', () => {
    const limits = readSpeechLimits(voiceCapability.limits);
    const html = renderToStaticMarkup(<VoiceTab {...tab} capability={voiceCapability} />);
    const form = initialSpeechForm(limits);
    const request = {
      method: 'POST' as const,
      path: '/api/v1/media/audio/speech',
      body: buildSpeechRequest({ ...form, voice: form.voice || limits.defaultVoice || '' }, limits),
    };
    expect(codeBlocks(html)).toEqual([buildSnippet(request, 'curl', SNIPPET_PLACEHOLDER_ORIGIN)]);
  });

  it('shows, on the search tab, the first page of the selected kind', () => {
    const capabilities = allCapabilities();
    const search = capabilities.find((entry) => entry.id === 'image_search');
    const limits = readSearchLimits(search?.limits ?? {});
    const html = renderToStaticMarkup(
      <SearchTab capabilities={capabilities} onSpent={() => undefined} onSaved={() => undefined} />,
    );
    const request = {
      method: 'POST' as const,
      path: '/api/v1/media/search/images',
      body: buildSearchRequest({ kind: 'images', query: '', filters: {}, cursor: null, limits }),
    };
    expect(codeBlocks(html)).toEqual([buildSnippet(request, 'curl', SNIPPET_PLACEHOLDER_ORIGIN)]);
  });

  it('leaves the panel out while a capability cannot be used', () => {
    const off = (id: 'ai_image' | 'ai_video' | 'tts') =>
      capabilityFixture(id, { available: false, unavailableReason: 'capability_disabled' });
    const pages = [
      renderToStaticMarkup(<ImageTab {...tab} capability={off('ai_image')} />),
      renderToStaticMarkup(<VideoTab {...tab} capability={off('ai_video')} />),
      renderToStaticMarkup(<VoiceTab {...tab} capability={off('tts')} />),
      renderToStaticMarkup(<ImageTab {...tab} capability={undefined} />),
      renderToStaticMarkup(
        <SearchTab
          capabilities={allCapabilities().map((entry) =>
            entry.id === 'image_search'
              ? capabilityFixture('image_search', { available: false })
              : entry,
          )}
          onSpent={() => undefined}
          onSaved={() => undefined}
        />,
      ),
    ];
    for (const html of pages) {
      expect(html).not.toContain('<details');
      expect(textOf(html)).not.toContain(en('media.snippet.title'));
    }
  });

  it('builds every request from the Studio helpers and writes no body of its own', () => {
    const expected: Array<[string, string]> = [
      ['ImageTab.tsx', 'imageSnippetRequest('],
      ['VideoTab.tsx', 'videoSnippetRequest('],
      ['VoiceTab.tsx', 'speechSnippetRequest('],
      ['SearchTab.tsx', 'searchSnippetRequest('],
    ];
    for (const [file, call] of expected) {
      const text = source(`components/console/media/${file}`);
      expect(text, file).toContain(call);
      expect(text, file).toContain('<SnippetPanel');
      expect(text, file).not.toMatch(/\bbody:\s*\{/);
    }
    expect(source('components/console/media/VideoTab.tsx')).toContain('hasJobPoll');
  });
});

/**
 * Static-render and source assertions for the gateway base-URL feature (spec §6.1).
 *
 * No DOM and no new dependency: components are rendered with `react-dom/server`, which is
 * already a dependency, so what is asserted is the markup the browser receives on first
 * paint. Interaction-only behaviour (clipboard, toast) is covered by the components that
 * already own it (`DocCopyAction`), so it is not re-tested here.
 */

import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';
import { OverviewLanding } from '@/components/console/gateway/OverviewLanding';
import { GatewayBaseUrlCard } from '@/components/console/gateway/GatewayBaseUrlCard';
import { DocsWorkbench } from '@/components/console/docs/DocsWorkbench';
import { getApiDocSections } from '@/shared/api-docs/catalog';
import { LocaleProvider } from '@/i18n/LocaleProvider';

const ORIGIN = 'https://r.test';

function read(relative: string): string {
  return readFileSync(`src/${relative}`, 'utf8');
}

/** Source with comments stripped, so a word mentioned in prose is not mistaken for usage. */
function readCode(relative: string): string {
  return read(relative)
    .replace(/\/\*[\s\S]*?\*\//g, '')
    .replace(/(^|[^:])\/\/.*$/gm, '$1');
}

function landing(initialOrigin?: string | null): string {
  return renderToStaticMarkup(<OverviewLanding initialOrigin={initialOrigin} />);
}

function docs(initialOrigin?: string | null, configuredOrigin?: string | null): string {
  return renderToStaticMarkup(<DocsWorkbench initialSections={getApiDocSections()}
    initialOrigin={initialOrigin} configuredOrigin={configuredOrigin} />);
}

describe('the overview page shows both base URLs (AC-7)', () => {
  it('splices /api and /api/v1 onto the address it was given', () => {
    const markup = landing(ORIGIN);
    expect(markup).toContain('https://r.test/api');
    expect(markup).toContain('https://r.test/api/v1');
  });

  it('still renders the overview it wraps', () => {
    const markup = landing(ORIGIN);
    // `OverviewPanel` markup survives: the wrapper added the card, it did not replace it.
    expect(markup).toContain('Loading usage');
    expect(markup).toContain('class="skeleton');
  });

  it('keeps exactly the eight skeleton placeholders the panel always had (AC-22)', () => {
    // Four KPI cards, two shimmer bars each. A card rendered *inside* the panel, or a
    // placeholder reusing the `skeleton` class, would change this count.
    expect((landing(ORIGIN).match(/class="skeleton/g) ?? []).length).toBe(8);
    expect(readCode('components/console/gateway/GatewayBaseUrlCard.tsx')).not.toContain('skeleton');
    expect(readCode('components/console/gateway/BaseUrlRow.tsx')).not.toContain('skeleton');
    expect(readCode('components/console/gateway/OverviewLanding.tsx')).not.toContain('skeleton');
  });
});

describe('the reference page shows both base URLs and the full endpoints (AC-8)', () => {
  it('renders the two SDK values plus the three complete endpoints', () => {
    const markup = docs(ORIGIN);
    for (const value of [
      'https://r.test/api',
      'https://r.test/api/v1',
      'https://r.test/api/v1/messages',
      'https://r.test/api/v1/chat/completions',
      'https://r.test/api/v1/models',
    ]) expect(markup).toContain(value);
  });

  it('names where each value belongs, which is the whole point of the docs table', () => {
    const markup = docs(ORIGIN);
    expect(markup).toContain('ANTHROPIC_BASE_URL');
    expect(markup).toContain('base_url');
  });

  it('repeats the agent base URL inside the agent card', () => {
    expect((docs(ORIGIN).match(/https:\/\/r\.test\/api</g) ?? []).length).toBeGreaterThan(1);
  });
});

describe('no address means a pending line and no junk (AC-9)', () => {
  it('renders only the resolving placeholder in both places', () => {
    for (const markup of [landing(), landing(null), docs(), docs(null)]) {
      expect(markup).toContain('Resolving this gateway address');
      expect(markup).not.toContain('undefined');
      expect(markup).not.toContain('NaN');
      expect(markup).not.toMatch(/>\s*null\s*</);
    }
  });

  it('marks the placeholder as busy rather than as content', () => {
    expect(landing()).toContain('aria-busy="true"');
  });

  it('never fabricates a base URL out of nothing', () => {
    // The card section alone: `OverviewPanel` legitimately mentions `/api/v1` in its own
    // copy, so the whole page is the wrong scope for this assertion.
    const card = renderToStaticMarkup(<GatewayBaseUrlCard />);
    expect(card).not.toContain('/api');
  });
});

describe('the first frame already carries the real address (AC-10)', () => {
  it('does not show the pending line when the server derived an origin', () => {
    expect(landing(ORIGIN)).not.toContain('Resolving this gateway address');
    expect(docs(ORIGIN)).not.toContain('Resolving this gateway address');
  });

  it('shows the port when the deployment is not on a default one', () => {
    expect(landing('http://10.0.0.5:3100')).toContain('http://10.0.0.5:3100/api');
  });
});

describe('existing call sites keep working (AC-11)', () => {
  it('renders with no props at all', () => {
    expect(() => landing()).not.toThrow();
    expect(() => docs()).not.toThrow();
  });

  it('renders the card on its own, in both variants', () => {
    expect(() => renderToStaticMarkup(<GatewayBaseUrlCard initialOrigin={ORIGIN} />)).not.toThrow();
    expect(() => renderToStaticMarkup(
      <GatewayBaseUrlCard initialOrigin={ORIGIN} variant="docs" />,
    )).not.toThrow();
  });

  it('leaves the OverviewPanel role branch untouched', () => {
    // The card is mounted by a page-level wrapper precisely so this line - pinned verbatim
    // by tests/ui/member-panels.test.tsx - never has to change.
    expect(read('components/console/OverviewPanel.tsx'))
      .toContain('if (auth.user !== null && !auth.isAdmin) return <MeUsagePanel />;');
  });
});

describe('source-level guarantees (AC-12 / AC-13)', () => {
  const FILES = [
    'components/console/gateway/BaseUrlRow.tsx',
    'components/console/gateway/GatewayBaseUrlCard.tsx',
    'components/console/gateway/OverviewLanding.tsx',
    'components/console/gateway/use-gateway-origin.ts',
  ];

  it('keeps every new component free of Han characters and of its own fetch', () => {
    for (const file of FILES) {
      expect(read(file), file).not.toMatch(/[\u4e00-\u9fff]/);
      expect(read(file), file).not.toMatch(/\bfetch\(/);
    }
  });

  it('adds no import beyond the project aliases', () => {
    for (const file of FILES) {
      for (const match of read(file).matchAll(/from '([^']+)'/g)) {
        const specifier = match[1] ?? '';
        expect(specifier.startsWith('.') || specifier.startsWith('@/')
          || ['react', 'next/link', 'lucide-react'].includes(specifier), `${file}: ${specifier}`)
          .toBe(true);
      }
    }
  });

  it('never truncates an address and always allows wrapping', () => {
    const row = readCode('components/console/gateway/BaseUrlRow.tsx');
    expect(row).not.toContain('truncate');
    expect(row).toContain('break-all');
    expect(row).toContain('select-all');
  });

  it('gives each copy button the 40px touch target the caller must supply', () => {
    expect(read('components/console/gateway/BaseUrlRow.tsx')).toContain('min-h-10');
  });

  it('binds each copy value to its own base URL', () => {
    expect(read('components/console/gateway/BaseUrlRow.tsx')).toContain('value={value}');
    const card = read('components/console/gateway/GatewayBaseUrlCard.tsx');
    expect(card).toContain('value={urls.anthropic}');
    expect(card).toContain('value={urls.openai}');
  });

  it('sends the real server origin into the hook rather than a constant null', () => {
    const workbench = read('components/console/docs/DocsWorkbench.tsx');
    expect(workbench).toContain('useGatewayOrigin(initialOrigin)');
    expect(workbench).not.toContain('useGatewayOrigin(null)');
  });

  it('leaves the install page and its hook exactly as they were', () => {
    expect(read('components/console/docs/use-doc-origin.ts'))
      .toContain('export function useDocOrigin(): string | null');
    expect(read('components/console/install/InstallWorkbench.tsx'))
      .toContain("from '@/components/console/docs/use-doc-origin'");
  });
});

describe('a configured PUBLIC_BASE_URL that disagrees is visible (AC-23)', () => {
  it('shows both values on the reference page', () => {
    const markup = docs('https://inside.test', 'https://router.example.com');
    expect(markup).toContain('https://inside.test/api');
    expect(markup).toContain('https://router.example.com');
    expect(markup).toContain('PUBLIC_BASE_URL');
  });

  it('stays quiet when the two agree or nothing was configured', () => {
    expect(docs(ORIGIN, ORIGIN)).not.toContain('PUBLIC_BASE_URL');
    expect(docs(ORIGIN)).not.toContain('PUBLIC_BASE_URL');
  });

  it('keeps the note off the overview page, which stays uncluttered', () => {
    const markup = renderToStaticMarkup(<GatewayBaseUrlCard initialOrigin="https://inside.test"
      configuredOrigin="https://router.example.com" />);
    expect(markup).not.toContain('router.example.com');
  });
});

describe('an internal address is flagged on the reference page', () => {
  it('adds the private-network hint', () => {
    expect(docs('http://192.168.1.20:3100')).toContain('private network address');
  });

  it('stays quiet for a public domain', () => {
    expect(docs(ORIGIN)).not.toContain('private network address');
  });
});

describe('both locales render without leaking the dictionary key', () => {
  it.each(['en', 'zh-CN'] as const)('renders the card in %s', (locale) => {
    const markup = renderToStaticMarkup(<LocaleProvider initialLocale={locale}>
      <GatewayBaseUrlCard initialOrigin={ORIGIN} variant="docs" />
    </LocaleProvider>);
    expect(markup).toContain('https://r.test/api');
    expect(markup).not.toMatch(/common\.baseUrl/);
  });
});

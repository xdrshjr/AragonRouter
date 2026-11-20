/**
 * The gene pack dialog (spec P2-13): the pure preview that runs before anything is sent, and the
 * static render of the toolbar buttons. No DOM here, so interaction is covered by the preview
 * helper and the client wire test.
 */

import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';
import { ToastProvider } from '@/components/ui/Toast';
import {
  GENE_PACK_MAX_BYTES,
  GENE_PACK_MAX_GENES,
  GeneTransfer,
  previewGenePack,
} from '@/components/console/agent/GeneTransfer';
import { exportAgentGenes, importAgentGenes } from '@/components/console/api';
import { en, renderZh } from '../support/i18n';

const pack = (genes: unknown[]): string => JSON.stringify({ format: 'aragon-genes', version: 1, genes });

describe('previewGenePack', () => {
  it('shows the count and the first three names before anything is sent', () => {
    const genes = ['One', 'Two', 'Three', 'Four'].map((name) => ({ name }));
    const preview = previewGenePack(pack(genes));
    expect(preview).toMatchObject({ ok: true, count: 4, names: ['One', 'Two', 'Three'] });
  });

  it('names every way a pack can be wrong', () => {
    expect(previewGenePack('   ')).toEqual({ ok: false, problem: 'empty' });
    expect(previewGenePack('{nope')).toEqual({ ok: false, problem: 'not_json' });
    expect(previewGenePack('{"format":"other","genes":[]}')).toEqual({ ok: false, problem: 'not_pack' });
    expect(previewGenePack('[]')).toEqual({ ok: false, problem: 'not_pack' });
    const many = Array.from({ length: GENE_PACK_MAX_GENES + 1 }, (_, i) => ({ name: `g${i}` }));
    expect(previewGenePack(pack(many))).toEqual({ ok: false, problem: 'too_many' });
    expect(previewGenePack('x'.repeat(GENE_PACK_MAX_BYTES + 1))).toEqual({ ok: false, problem: 'too_large' });
  });

  it('tolerates entries without a usable name', () => {
    const preview = previewGenePack(pack([{ name: 5 }, null, { name: '  ' }]));
    expect(preview).toMatchObject({ ok: true, count: 3, names: ['?', '?', '?'] });
  });
});

describe('the toolbar buttons', () => {
  const noop = (): void => undefined;

  it('renders import and export in English', () => {
    const html = renderToStaticMarkup(
      <ToastProvider>
        <GeneTransfer onImported={noop} onOpenInbox={noop} />
      </ToastProvider>,
    );
    expect(html).toContain(en('agent.genes.import'));
    expect(html).toContain(en('agent.genes.export'));
  });

  it('renders them in Chinese', () => {
    const html = renderZh(
      <ToastProvider>
        <GeneTransfer onImported={noop} onOpenInbox={noop} />
      </ToastProvider>,
    );
    expect(html).toContain('导入基因');
    expect(html).toContain('导出基因');
  });
});

describe('the client wire', () => {
  it('posts the parsed pack and reads the per-gene verdicts', async () => {
    const calls: { url: string; body: string | null }[] = [];
    vi.stubGlobal('fetch', async (url: string, init?: RequestInit) => {
      calls.push({ url: String(url), body: typeof init?.body === 'string' ? init.body : null });
      return new Response(
        JSON.stringify({ data: { created: 1, duplicate: 2, rejected: [{ index: 3, reason: 'secret' }] } }),
        { status: 200, headers: { 'content-type': 'application/json' } },
      );
    });
    try {
      const outcome = await importAgentGenes({ format: 'aragon-genes', version: 1, genes: [] });
      expect(outcome).toEqual({ created: 1, duplicate: 2, rejected: [{ index: 3, reason: 'secret' }] });
      expect(calls[0]?.url).toBe('/api/me/agent/genes/import');
      expect(JSON.parse(calls[0]?.body ?? '{}').format).toBe('aragon-genes');
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it('exports through the download endpoint', async () => {
    const calls: string[] = [];
    vi.stubGlobal('fetch', async (url: string) => {
      calls.push(String(url));
      return new Response('{}', {
        status: 200,
        headers: { 'content-disposition': 'attachment; filename="aragon-genes-20260101.json"' },
      });
    });
    try {
      const file = await exportAgentGenes();
      expect(calls).toEqual(['/api/me/agent/genes/export']);
      expect(file.filename).toBe('aragon-genes-20260101.json');
    } finally {
      vi.unstubAllGlobals();
    }
  });
});

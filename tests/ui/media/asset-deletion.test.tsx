/**
 * W3-6 e item 2 (D-36): deleting an asset in one place removes it from every other place that
 * shows it - the job card, the Library's "my assets" and its job list, the image and voice
 * tabs - without asking the server again.
 *
 * The hook under test is the REAL `useAssetActions` (confirmation, the real console client for
 * the DELETE, the toast path) on the real React runtime; only the network edge is stubbed, since
 * what matters here is who hears about a delete the server confirmed. Two `useAssetActions`
 * stand in for two tabs.
 */

import { createElement, type ReactElement, type ReactNode } from 'react';
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import type { AssetDto } from '@/components/console/capability-types';
import {
  AssetEventsProvider,
  createAssetEvents,
} from '@/components/console/media/asset-events';
import { detachAssetFromJobs } from '@/components/console/media/studio-state';
import {
  useAssetActions,
  type UseAssetActions,
} from '@/components/console/media/use-asset-actions';
import { installHeadlessDom, renderHeadless, until, type HookHost } from './support/hook-host';
import { assetFixture, jobFixture } from './support/fixtures';

const inStudio = (children: ReactElement): ReactElement =>
  createElement(AssetEventsProvider, null, children);

describe('the asset event channel', () => {
  it('tells every listener, and stops telling one that unsubscribed', () => {
    const events = createAssetEvents();
    const heard: string[] = [];
    const stopFirst = events.subscribeDeleted((asset) => heard.push(`first:${asset.id}`));
    events.subscribeDeleted((asset) => heard.push(`second:${asset.id}`));

    events.publishDeleted(assetFixture({ id: 'a1' }));
    stopFirst();
    events.publishDeleted(assetFixture({ id: 'a2' }));

    expect(heard).toEqual(['first:a1', 'second:a1', 'second:a2']);
  });

  it('is one channel per Studio: another channel never hears it', () => {
    const studio = createAssetEvents();
    const other = createAssetEvents();
    const heard: string[] = [];
    other.subscribeDeleted((asset) => heard.push(asset.id));

    studio.publishDeleted(assetFixture({ id: 'a1' }));

    expect(heard).toEqual([]);
  });
});

describe('a job whose video was deleted', () => {
  it('loses its video but keeps its row, and only for the deleted asset', () => {
    const jobs = [
      jobFixture({ id: 'j1', status: 'succeeded', asset: assetFixture({ id: 'v1' }) }),
      jobFixture({ id: 'j2', status: 'succeeded', asset: assetFixture({ id: 'v2' }) }),
      jobFixture({ id: 'j3', status: 'running', asset: null }),
    ];

    const next = detachAssetFromJobs(jobs, 'v1');

    expect(next.map((job) => job.id)).toEqual(['j1', 'j2', 'j3']);
    expect(next.map((job) => job.asset?.id ?? null)).toEqual([null, 'v2', null]);
    expect(jobs[0]?.asset?.id).toBe('v1');
  });
});

interface DialogProps {
  open: boolean;
  busy: boolean;
  error: string | null;
  onConfirm: () => void;
}

const dialogOf = (node: ReactNode): DialogProps => (node as ReactElement<DialogProps>).props;

interface Tabs {
  library: UseAssetActions;
  video: UseAssetActions;
}

describe('deleting through the asset actions', () => {
  let restoreDom: () => Promise<void>;
  let host: HookHost<Tabs> | null = null;
  let heard: { library: string[]; video: string[] };
  let deleteCalls: string[];

  beforeAll(() => {
    restoreDom = installHeadlessDom();
  });
  afterAll(() => restoreDom());
  afterEach(() => {
    host?.unmount();
    host = null;
    vi.unstubAllGlobals();
  });

  /** The server answers every DELETE with `status`; the calls are kept in `deleteCalls`. */
  function stubServer(status: number): void {
    deleteCalls = [];
    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
        if (init?.method === 'DELETE') deleteCalls.push(String(input));
        return new Response(null, { status });
      }),
    );
  }

  function mountTabs(wrap?: (children: ReactElement) => ReactElement): HookHost<Tabs> {
    heard = { library: [], video: [] };
    host = renderHeadless(
      () => ({
        library: useAssetActions({ onDeleted: (asset) => heard.library.push(asset.id) }),
        video: useAssetActions({ onDeleted: (asset) => heard.video.push(asset.id) }),
      }),
      wrap,
    );
    return host;
  }

  /** Click delete on `asset` in `tab`, then confirm the dialog the way the member would. */
  function deleteIn(tabs: HookHost<Tabs>, tab: keyof Tabs, asset: AssetDto): void {
    tabs.act(() => tabs.current[tab].actions.onDelete?.(asset));
    dialogOf(tabs.current[tab].deleteDialog).onConfirm();
  }

  it('lets the other tab drop an asset the first one deleted', async () => {
    stubServer(204);
    const tabs = mountTabs(inStudio);

    deleteIn(tabs, 'video', assetFixture({ id: 'v1' }));
    await until(() => heard.library.length > 0, 'the library to hear about the delete');

    expect(deleteCalls).toEqual(['/api/v1/media/assets/v1']);
    expect(heard).toEqual({ library: ['v1'], video: ['v1'] });
  });

  it('still lets the tab that deleted drop it when it stands alone', async () => {
    stubServer(204);
    const tabs = mountTabs();

    deleteIn(tabs, 'library', assetFixture({ id: 'a7' }));
    await until(() => heard.library.length > 0, 'the tab to hear its own delete');

    expect(heard).toEqual({ library: ['a7'], video: [] });
  });

  it('tells nobody when the server refused the delete', async () => {
    stubServer(500);
    const tabs = mountTabs(inStudio);

    deleteIn(tabs, 'video', assetFixture({ id: 'v1' }));
    await until(() => dialogOf(tabs.current.video.deleteDialog).error !== null, 'the refusal');

    expect(heard).toEqual({ library: [], video: [] });
  });
});

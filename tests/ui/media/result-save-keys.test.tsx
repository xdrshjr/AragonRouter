/**
 * W3-6 e item 3 (D-36): the "Saved" badge of a catalogue result is keyed by the catalogue and
 * the result together, and goes back to "Save" when the asset it created is deleted.
 *
 * A catalogue numbers its own results, so image 123, video 123 and sound 123 are three
 * different entries; the key used to be the bare number, which made a saved photo mark an
 * unrelated clip as saved. The hook under test is the REAL `useResultSave` beside the real
 * `useAssetActions`, talking through the real console client to the real route handlers; a
 * delete the member confirms in one reaches the other through the Studio's event channel.
 */

import { createElement, useState, type ReactElement } from 'react';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { listMyMediaAssets, type SearchItemDto } from '@/components/console/api';
import type { AssetDto, CapabilityId } from '@/components/console/capability-types';
import { AssetEventsProvider } from '@/components/console/media/asset-events';
import {
  forgetDeletedAsset,
  markSave,
  saveKeyOf,
  type SaveEntries,
} from '@/components/console/media/save-states';
import {
  useAssetActions,
  type UseAssetActions,
} from '@/components/console/media/use-asset-actions';
import { useResultSave, type ResultSave } from '@/components/console/media/use-result-save';
import { closeDb } from '@/lib/db';
import {
  STUB_HOSTS,
  beginMediaApiTest,
  makeMember,
  provisionCapability,
  type Account,
  type MediaApiWorld,
} from '../../unit/media/api/fixtures';
import { installHeadlessDom, renderHeadless, until, type HookHost } from './support/hook-host';
import { createMediaHarness } from './support/media-harness';

describe('the key of a saved result', () => {
  it('tells apart results of different catalogues that carry the same number', () => {
    expect(saveKeyOf('image_search', '123')).not.toBe(saveKeyOf('video_search', '123'));
    expect(saveKeyOf('image_search', '123')).not.toBe(saveKeyOf('audio_search', '123'));
  });

  it('is the same key every time for the same catalogue and result', () => {
    expect(saveKeyOf('image_search', 'r1')).toBe(saveKeyOf('image_search', 'r1'));
  });

  it('cannot be forged by a result id that looks like another entry', () => {
    expect(saveKeyOf('image_search', 'video_search:1')).not.toBe(saveKeyOf('video_search', '1'));
  });
});

describe('forgetting the entries of a deleted asset', () => {
  const entries: SaveEntries = {
    ...markSave({}, 'image_search:a', 'saved', 'asset-1'),
    ...markSave({}, 'video_search:a', 'saved', 'asset-1'),
    ...markSave({}, 'image_search:b', 'saved', 'asset-2'),
    ...markSave({}, 'image_search:c', 'saving'),
    ...markSave({}, 'image_search:d', 'failed'),
  };

  it('drops every entry that points at the asset and nothing else', () => {
    const next = forgetDeletedAsset(entries, 'asset-1');

    expect(Object.keys(next).sort()).toEqual([
      'image_search:b',
      'image_search:c',
      'image_search:d',
    ]);
  });

  it('answers the very same object when no entry points at the asset', () => {
    expect(forgetDeletedAsset(entries, 'asset-9')).toBe(entries);
  });
});

function resultItem(n: number): SearchItemDto {
  return {
    id: `r${n}`,
    title: null,
    description: `photo ${n}`,
    width: 640,
    height: 480,
    durationMs: null,
    color: null,
    thumbUrl: `https://${STUB_HOSTS.unsplashCdn}/photo-${n}-t`,
    previewUrl: null,
    downloadUrl: `https://${STUB_HOSTS.unsplashCdn}/photo-${n}-f`,
    authorName: 'Ada',
    authorUrl: null,
    pageUrl: `https://unsplash.com/photos/photo-${n}`,
    downloadLocation: null,
    tags: [],
    license: null,
    waveformUrl: null,
  };
}

interface DialogProps {
  open: boolean;
  onConfirm: () => void;
}

interface Rig {
  setCapabilityId: (id: CapabilityId) => void;
  saver: ResultSave;
  assets: UseAssetActions;
}

const inStudio = (children: ReactElement): ReactElement =>
  createElement(AssetEventsProvider, null, children);

const noop = (): void => undefined;

describe('saving results of different catalogues and deleting what was saved', () => {
  let world: MediaApiWorld;
  let member: Account;
  let restoreDom: () => Promise<void>;
  let host: HookHost<Rig> | null = null;

  beforeAll(() => {
    restoreDom = installHeadlessDom();
    world = beginMediaApiTest();
    provisionCapability('image_search');
    member = makeMember('save-keys-alice');
  });

  afterAll(async () => {
    world.dispose();
    closeDb();
    await restoreDom();
  });

  beforeEach(() => {
    world.resetTraffic();
    vi.stubGlobal('fetch', createMediaHarness(world, member.cookie.cookie ?? null).fetch);
  });

  afterEach(() => {
    host?.unmount();
    host = null;
    vi.unstubAllGlobals();
  });

  function mountRig(): HookHost<Rig> {
    host = renderHeadless(() => {
      const [capabilityId, setCapabilityId] = useState<CapabilityId>('image_search');
      return {
        setCapabilityId,
        saver: useResultSave({ capabilityId, creditUrl: null, onSpent: noop, onSaved: noop }),
        assets: useAssetActions({ onDeleted: noop }),
      };
    }, inStudio);
    return host;
  }

  const stateOf = (capabilityId: CapabilityId, n: number): string | undefined =>
    host?.current.saver.saveStates[saveKeyOf(capabilityId, `r${n}`)];

  /** Save result `n` of the catalogue the rig currently points at, and wait for it to be saved. */
  async function saveAndWait(
    rig: HookHost<Rig>,
    capabilityId: CapabilityId,
    n: number,
  ): Promise<void> {
    await rig.act(() => rig.current.saver.save(resultItem(n)));
    await until(() => stateOf(capabilityId, n) === 'saved', `result ${n} to read as saved`);
  }

  /** The asset the server made from result `n`, found by the credit link the save stored. */
  async function assetOfResult(n: number): Promise<AssetDto> {
    const page = await listMyMediaAssets({ kind: 'image', limit: 100 });
    const link = `https://unsplash.com/photos/photo-${n}`;
    const found = page.data.find((asset) => asset.attribution?.url === link);
    if (found === undefined) throw new Error(`no saved asset carries the credit link ${link}`);
    return found;
  }

  const dialogOf = (rig: HookHost<Rig>): DialogProps =>
    (rig.current.assets.deleteDialog as ReactElement<DialogProps>).props;

  /** Confirm the delete of `asset` the way the member would, and wait for the server. */
  async function confirmDelete(rig: HookHost<Rig>, asset: AssetDto): Promise<void> {
    rig.act(() => rig.current.assets.actions.onDelete?.(asset));
    dialogOf(rig).onConfirm();
    await until(() => !dialogOf(rig).open, 'the delete dialog to close');
  }

  it('keeps the entry of a catalogue apart from one of another that has the same id', async () => {
    const rig = mountRig();

    await saveAndWait(rig, 'image_search', 41);
    rig.act(() => rig.current.setCapabilityId('video_search'));

    expect(stateOf('video_search', 41)).toBeUndefined();
    await saveAndWait(rig, 'video_search', 41);
    expect(Object.keys(rig.current.saver.saveStates).sort()).toEqual([
      saveKeyOf('image_search', 'r41'),
      saveKeyOf('video_search', 'r41'),
    ]);
  });

  it('reads as not saved again once the asset it created is deleted', async () => {
    const rig = mountRig();
    await saveAndWait(rig, 'image_search', 51);
    await saveAndWait(rig, 'image_search', 52);
    const saved = await assetOfResult(51);

    await confirmDelete(rig, saved);
    await until(() => stateOf('image_search', 51) === undefined, 'the entry to be forgotten');

    expect(stateOf('image_search', 52)).toBe('saved');
  });
});

'use client';

import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type MutableRefObject,
} from 'react';
import { useToast } from '@/components/ui/Toast';
import {
  ingestMediaAsset,
  type IngestRequest,
  type SearchItemDto,
} from '@/components/console/api';
import type { CapabilityId } from '@/components/console/capability-types';
import { useAssetDeletions } from '@/components/console/media/asset-events';
import { describeMediaFailure } from '@/components/console/media/media-error-copy';
import {
  forgetDeletedAsset,
  markSave,
  saveKeyOf,
  saveStatesOf,
  type SaveEntries,
  type SaveState,
} from '@/components/console/media/save-states';
import { ingestRequestFor } from '@/components/console/media/studio-state';
import { useI18n } from '@/i18n/LocaleProvider';

export interface ResultSaveOptions {
  /** The catalogue the results come from; it is part of every entry's key. */
  capabilityId: CapabilityId;
  /** The catalogue's page-level credit link, used when an entry has none of its own. */
  creditUrl: string | null;
  onSpent: () => void;
  onSaved: () => void;
}

export interface ResultSave {
  /** The state of each result, by `saveKeyOf(capabilityId, result id)`. */
  saveStates: Readonly<Record<string, SaveState>>;
  save: (item: SearchItemDto) => Promise<void>;
}

/** Whether the component is still mounted, for work that is pointless once nobody can see it. */
function useIsMountedRef(): MutableRefObject<boolean> {
  const isMountedRef = useRef(true);
  useEffect(() => {
    // Set again on mount: a development remount runs the cleanup first.
    isMountedRef.current = true;
    return () => {
      isMountedRef.current = false;
    };
  }, []);
  return isMountedRef;
}

interface SaveRunnerOptions {
  mark: (key: string, state: SaveState, assetId?: string | null) => void;
  onSaved: () => void;
  onSpent: () => void;
  isMountedRef: MutableRefObject<boolean>;
}

/**
 * One queued save: download the entry into the member's assets and report how it went.
 *
 * Only the ingest call decides between `saved` and `failed`. The reporting after a success sits
 * outside its `try`, so a failing toast or refresh callback cannot turn a stored asset into a
 * `failed` entry whose retry would store it twice.
 */
function useSaveRunner({
  mark,
  onSaved,
  onSpent,
  isMountedRef,
}: SaveRunnerOptions): (key: string, request: IngestRequest) => Promise<void> {
  const { t } = useI18n();
  const toast = useToast();
  return useCallback(
    async (key, request) => {
      // A save that has not started when the Studio goes away is not worth a download.
      if (!isMountedRef.current) return;
      let assetId: string;
      try {
        assetId = (await ingestMediaAsset(request)).id;
      } catch (error) {
        mark(key, 'failed');
        toast.push({
          title: t('media.search.toastSaveFailed'),
          description: describeMediaFailure(t, error),
          tone: 'danger',
        });
        onSpent();
        return;
      }
      mark(key, 'saved', assetId);
      toast.push({
        title: t('media.search.toastSaved'),
        description: t('media.search.savedHint'),
        tone: 'success',
      });
      onSaved();
      onSpent();
    },
    [isMountedRef, mark, onSaved, onSpent, t, toast],
  );
}

/**
 * "Save to my assets" for catalogue entries, one state per entry.
 *
 * Saves run one at a time. The server counts a save against the member's concurrency budget
 * (two slots, shared with generation), so firing every click at once would be refused from the
 * third on and would also lock image and speech generation out while the saves ran. An entry
 * that is waiting for its turn already reads as `saving`; one that fails ends only itself and
 * the queue moves on, and the button stays usable for another try. A refusal that still comes
 * (another tab or a script holding the slots) is reported like any other failure.
 *
 * A saved entry remembers the asset it created: when that asset is deleted anywhere in the
 * Studio the entry is forgotten, so its badge goes back to "Save".
 */
export function useResultSave({
  capabilityId,
  creditUrl,
  onSpent,
  onSaved,
}: ResultSaveOptions): ResultSave {
  const { t } = useI18n();
  const toast = useToast();
  const [entries, setEntries] = useState<SaveEntries>({});
  const saveStates = useMemo(() => saveStatesOf(entries), [entries]);
  // The tail of the queue; a rejection of one entry is caught on it so the next still runs.
  const queueTailRef = useRef<Promise<void>>(Promise.resolve());
  const isMountedRef = useIsMountedRef();

  useAssetDeletions((asset) => {
    setEntries((current) => forgetDeletedAsset(current, asset.id));
  });

  const mark = useCallback((key: string, state: SaveState, assetId: string | null = null) => {
    setEntries((current) => markSave(current, key, state, assetId));
  }, []);
  const saveNow = useSaveRunner({ mark, onSaved, onSpent, isMountedRef });

  const save = useCallback(
    (item: SearchItemDto): Promise<void> => {
      const request = ingestRequestFor(item, creditUrl);
      if (request === null) {
        toast.push({ title: t('media.search.toastSaveFailed'), tone: 'danger' });
        return Promise.resolve();
      }
      // The key is taken now: the member may switch catalogue while this one waits its turn.
      const key = saveKeyOf(capabilityId, item.id);
      mark(key, 'saving');
      const turn = queueTailRef.current.then(() => saveNow(key, request));
      queueTailRef.current = turn.catch(() => undefined);
      return turn;
    },
    [capabilityId, creditUrl, mark, saveNow, t, toast],
  );

  return { saveStates, save };
}

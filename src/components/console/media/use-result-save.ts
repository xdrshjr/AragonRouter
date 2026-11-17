'use client';

import { useCallback, useState } from 'react';
import { useToast } from '@/components/ui/Toast';
import { ingestMediaAsset, type SearchItemDto } from '@/components/console/api';
import { describeMediaFailure } from '@/components/console/media/media-error-copy';
import type { SaveState } from '@/components/console/media/SearchResultGrid';
import { ingestRequestFor } from '@/components/console/media/studio-state';
import { useI18n } from '@/i18n/LocaleProvider';

export interface ResultSaveOptions {
  /** The catalogue's page-level credit link, used when an entry has none of its own. */
  creditUrl: string | null;
  onSpent: () => void;
  onSaved: () => void;
}

export interface ResultSave {
  saveStates: Readonly<Record<string, SaveState>>;
  save: (item: SearchItemDto) => Promise<void>;
}

/**
 * "Save to my assets" for catalogue entries, one state per entry so several can be in flight.
 * A failure names its cause in the toast and leaves the button usable for another try.
 */
export function useResultSave({ creditUrl, onSpent, onSaved }: ResultSaveOptions): ResultSave {
  const { t } = useI18n();
  const toast = useToast();
  const [saveStates, setSaveStates] = useState<Record<string, SaveState>>({});

  const mark = useCallback((id: string, state: SaveState) => {
    setSaveStates((current) => ({ ...current, [id]: state }));
  }, []);

  const save = useCallback(
    async (item: SearchItemDto) => {
      const request = ingestRequestFor(item, creditUrl);
      if (request === null) {
        toast.push({ title: t('media.search.toastSaveFailed'), tone: 'danger' });
        return;
      }
      mark(item.id, 'saving');
      try {
        await ingestMediaAsset(request);
        mark(item.id, 'saved');
        toast.push({
          title: t('media.search.toastSaved'),
          description: t('media.search.savedHint'),
          tone: 'success',
        });
        onSaved();
      } catch (error) {
        mark(item.id, 'failed');
        toast.push({
          title: t('media.search.toastSaveFailed'),
          description: describeMediaFailure(t, error),
          tone: 'danger',
        });
      }
      onSpent();
    },
    [creditUrl, mark, onSaved, onSpent, t, toast],
  );

  return { saveStates, save };
}

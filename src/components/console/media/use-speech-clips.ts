'use client';

import { useCallback, useState } from 'react';
import { useToast } from '@/components/ui/Toast';
import {
  synthesizeMediaSpeech,
  type SpeechRequest,
  type SpeechResult,
} from '@/components/console/api';
import type { AssetDto } from '@/components/console/capability-types';
import { describeMediaFailure } from '@/components/console/media/media-error-copy';
import { useAsyncAction } from '@/components/console/use-admin-query';
import { useI18n } from '@/i18n/LocaleProvider';

/** Clips kept on screen; every clip is also in My assets. */
const MAX_CLIPS = 8;

export interface Clip {
  key: string;
  text: string;
  result: SpeechResult;
}

export interface SpeechClips {
  clips: Clip[];
  isPending: boolean;
  failure: string | null;
  /** Synthesize `text`; the finished clip is added to the top of the list. */
  send: (request: SpeechRequest, text: string) => Promise<void>;
  dropAsset: (asset: AssetDto) => void;
}

/** Synthesizing speech and keeping the session's finished clips. */
export function useSpeechClips(onSpent: () => void): SpeechClips {
  const { t } = useI18n();
  const toast = useToast();
  const synthesize = useAsyncAction();
  const [clips, setClips] = useState<Clip[]>([]);

  const send = useCallback(
    async (request: SpeechRequest, text: string) => {
      const result = await synthesize.run(() => synthesizeMediaSpeech(request));
      onSpent();
      if (result === null) {
        toast.push({ title: t('media.voice.toastFailed'), tone: 'danger' });
        return;
      }
      const clip: Clip = { key: result.asset.id, text, result };
      setClips((current) =>
        [clip, ...current.filter((entry) => entry.key !== clip.key)].slice(0, MAX_CLIPS),
      );
      toast.push({ title: t('media.voice.toastDone'), tone: 'success' });
    },
    [onSpent, synthesize, t, toast],
  );

  const dropAsset = useCallback((asset: AssetDto) => {
    setClips((current) => current.filter((clip) => clip.result.asset.id !== asset.id));
  }, []);

  const failure = synthesize.error ? describeMediaFailure(t, synthesize.error) : null;
  return { clips, isPending: synthesize.pending, failure, send, dropAsset };
}

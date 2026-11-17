'use client';

import type { ReactNode } from 'react';
import { Button } from '@/components/ui/Button';
import { useI18n } from '@/i18n/LocaleProvider';

export interface LoadMoreButtonProps {
  /** Whether another page exists; the button is absent when it does not. */
  isAvailable: boolean;
  isLoading: boolean;
  onLoad: () => void;
}

/** The "load more" button of a cursor-paged list. */
export function LoadMoreButton({ isAvailable, isLoading, onLoad }: LoadMoreButtonProps): ReactNode {
  const { t } = useI18n();
  if (!isAvailable) return null;
  return (
    <Button
      size="sm"
      variant="secondary"
      loading={isLoading}
      loadingLabel={t('common.state.loading')}
      onClick={onLoad}
    >
      {t('capability.jobs.loadMore')}
    </Button>
  );
}

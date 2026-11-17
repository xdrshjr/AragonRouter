'use client';

import type { ReactNode } from 'react';
import { Languages } from 'lucide-react';
import { Button } from '@/components/ui/Button';
import { cn } from '@/components/ui/cn';
import {
  HEADER_ACTION_COMPACT_CLASS,
  HEADER_ACTION_ICON_SIZE,
  HEADER_ACTION_LABEL_CLASS,
  HEADER_ACTION_SIZE,
  HEADER_ACTION_VARIANT,
} from '@/components/console/header-actions';
import { useI18n } from '@/i18n/LocaleProvider';
import { nextLocale } from '@/i18n/locale';

export interface LocaleToggleProps {
  className?: string;
}

/**
 * Header language switch.
 *
 * It shows the language you would get by clicking, not the one you are in: an English
 * screen shows the Chinese label, a Chinese screen shows `EN`. That is the only reading
 * the accessible name ("switch to Chinese"), and it keeps the visible word and the
 * `aria-label` describing the same action - the opposite of the `aria-pressed` pattern
 * where a control announces a state while the label announces a change.
 *
 * The label keeps the *target* language on the span via `lang`, so a screen reader
 * pronounces the Chinese word in Chinese and `EN` in English instead of reading both
 * with the surrounding voice. Switching is synchronous: state, cookie and
 * `<html lang>` change in one commit, with no reload and therefore no flash.
 */
export function LocaleToggle({ className }: LocaleToggleProps): ReactNode {
  const { locale, t, setLocale } = useI18n();
  const target = nextLocale(locale);
  const label = target === 'zh-CN' ? t('shell.locale.toZh') : t('shell.locale.toEn');
  const action = target === 'zh-CN' ? t('shell.locale.toZhAria') : t('shell.locale.toEnAria');

  return (
    <Button
      variant={HEADER_ACTION_VARIANT}
      size={HEADER_ACTION_SIZE}
      className={cn(HEADER_ACTION_COMPACT_CLASS, className)}
      aria-label={action}
      title={action}
      leftIcon={<Languages size={HEADER_ACTION_ICON_SIZE} aria-hidden="true" />}
      onClick={() => {
        setLocale(target);
      }}
    >
      <span lang={target} className={HEADER_ACTION_LABEL_CLASS}>
        {label}
      </span>
    </Button>
  );
}

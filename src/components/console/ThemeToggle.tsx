'use client';

import { useCallback, useEffect, useState, type ReactNode } from 'react';
import { Moon, Sun } from 'lucide-react';
import { Button } from '@/components/ui/Button';
import { cn } from '@/components/ui/cn';
import {
  HEADER_ACTION_COMPACT_CLASS,
  HEADER_ACTION_ICON_SIZE,
  HEADER_ACTION_LABEL_CLASS,
  HEADER_ACTION_SIZE,
  HEADER_ACTION_VARIANT,
} from '@/components/console/header-actions';
import {
  DEFAULT_THEME,
  THEME_STORAGE_KEY,
  applyTheme,
  nextTheme,
  persistTheme,
  readStoredTheme,
} from '@/components/console/theme';
import type { ThemeName } from '@/components/console/types';
import { useI18n } from '@/i18n/LocaleProvider';

/**
 * Dark/light switch (C10: dark is the default).
 *
 * The initial state is `dark`, which matches the class the server renders and the boot
 * script in `src/app/layout.tsx`. Reading `localStorage` happens in an effect so the first
 * client render equals the server HTML and hydration stays silent.
 *
 * The button now wears the same geometry as Sign out (`header-actions.ts`) instead of its
 * own 36px bordered square, and it shows the theme you would *get*: a dark console says
 * `Light` next to a sun. That mirrors the language switch beside it and removes the
 * `aria-pressed` anti-pattern, where a press-state announcement argued with the label.
 *
 * `mounted` used to exist only to fill the `sr-only` "current theme" sentence. With a
 * visible target label and an action-shaped `aria-label` that sentence is redundant (a
 * screen reader would hear the state twice), so both are gone rather than left dead.
 */
export function ThemeToggle({ className }: { className?: string }): ReactNode {
  const { t } = useI18n();
  const [theme, setTheme] = useState<ThemeName>(DEFAULT_THEME);

  useEffect(() => {
    const stored = readStoredTheme(typeof window === 'undefined' ? null : window.localStorage);
    setTheme(stored);
    applyTheme(document.documentElement, stored);
  }, []);

  // Another tab changed the theme: follow it.
  useEffect(() => {
    function onStorage(event: StorageEvent): void {
      if (event.key !== null && event.key !== THEME_STORAGE_KEY) return;
      const stored = readStoredTheme(window.localStorage);
      setTheme(stored);
      applyTheme(document.documentElement, stored);
    }
    window.addEventListener('storage', onStorage);
    return () => {
      window.removeEventListener('storage', onStorage);
    };
  }, []);

  const toggle = useCallback(() => {
    setTheme((current) => {
      const target = nextTheme(current);
      applyTheme(document.documentElement, target);
      persistTheme(window.localStorage, target);
      return target;
    });
  }, []);

  const isDark = theme === 'dark';
  const label = isDark ? t('shell.theme.toLight') : t('shell.theme.toDark');
  const action = isDark ? t('shell.theme.toLightAria') : t('shell.theme.toDarkAria');

  return (
    <Button
      variant={HEADER_ACTION_VARIANT}
      size={HEADER_ACTION_SIZE}
      className={cn(HEADER_ACTION_COMPACT_CLASS, className)}
      aria-label={action}
      title={action}
      onClick={toggle}
      leftIcon={
        isDark ? (
          <Sun size={HEADER_ACTION_ICON_SIZE} aria-hidden="true" />
        ) : (
          <Moon size={HEADER_ACTION_ICON_SIZE} aria-hidden="true" />
        )
      }
    >
      <span className={HEADER_ACTION_LABEL_CLASS}>{label}</span>
    </Button>
  );
}

'use client';

import type { ReactNode } from 'react';
import { LoadingBlock } from '@/components/ui/Spinner';
import { useAuth } from '@/components/auth/auth-context';
import { SkillsAdminPanel } from '@/components/console/skills/SkillsAdminPanel';
import { SkillsWorkbench } from '@/components/console/skills/SkillsWorkbench';
import { useI18n } from '@/i18n/LocaleProvider';

/**
 * `/console/skills`: one page, two surfaces.
 *
 * Identity comes from `useAuth()` and is resolved before either surface mounts, so a member
 * never issues a request to `/api/admin/skills/**` and an administrator is never shown the
 * member workbench (which would only list their own rows) - the role decides, once.
 */
export function SkillsPanel(): ReactNode {
  const auth = useAuth();
  const { t } = useI18n();
  if (auth.status === 'loading') {
    return <LoadingBlock label={t('skill.page.checkingAccess')} />;
  }
  return auth.isAdmin ? <SkillsAdminPanel /> : <SkillsWorkbench />;
}

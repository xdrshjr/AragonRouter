'use client';

import { useEffect, useState, type ReactNode } from 'react';
import { Select } from '@/components/ui/Select';
import { LoadingBlock } from '@/components/ui/Spinner';
import { ErrorState } from '@/components/ui/EmptyState';
import { Button } from '@/components/ui/Button';
import { Tabs } from '@/components/ui/Tabs';
import {
  getSkillSettings,
  isAbortError,
  putSkillSettings,
  type SkillSettingsView,
} from '@/components/console/api';
import { useSkillQuery } from '@/components/console/skills/use-skill-query';
import { ActivationBanner } from '@/components/console/skills/ActivationBanner';
import { LibraryTab } from '@/components/console/skills/LibraryTab';
import { OffersTab } from '@/components/console/skills/OffersTab';
import { SkillsDryRunCard } from '@/components/console/skills/SkillsDryRunCard';
import { SkillsSettingsTab } from '@/components/console/skills/SkillsSettingsTab';
import { SkillsStatsTab } from '@/components/console/skills/SkillsStatsTab';
import { SkillsEfficacyTab } from '@/components/console/skills/SkillsEfficacyTab';
import { SKILL_ADMIN_TABS, describeSkillFailure } from '@/components/console/skills/skills-copy';
import type { SkillAdminTabId, SkillTabId } from '@/components/console/skills/skills-view';
import { useI18n } from '@/i18n/LocaleProvider';

/**
 * "Open this skill's drawer from another tab": the efficacy table cannot own a drawer of its
 * own, so it asks the library (which already owns one) and names the section it wants (§8.2).
 */
export interface SkillOpenRequest {
  skillId: string;
  tab: SkillTabId;
  /** Changes on every request, so opening the same skill twice still re-focuses the drawer. */
  nonce: number;
}

/**
 * `/console/skills` for an administrator: five tabs over the same domain the member workbench
 * uses.
 *
 * The settings query is loaded here rather than in the settings tab because three places read
 * it: the activation banner (`enabled`), the library (`retrieveTopK`, which the pinned hint
 * quotes) and the capacity board.
 */
export function SkillsAdminPanel(): ReactNode {
  const { t } = useI18n();
  const [tab, setTab] = useState<SkillAdminTabId>('library');
  const [nonce, setNonce] = useState(0);
  const [enabling, setEnabling] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const [view, setView] = useState<SkillSettingsView | null>(null);
  const [openRequest, setOpenRequest] = useState<SkillOpenRequest | null>(null);

  const settings = useSkillQuery((signal) => getSkillSettings(signal), [nonce]);
  useEffect(() => {
    if (settings.data !== null) setView(settings.data);
  }, [settings.data]);

  const topK = view?.config.retrieveTopK ?? 2;

  async function enable(): Promise<void> {
    setEnabling(true);
    setProblem(null);
    try {
      const next = await putSkillSettings({ enabled: true });
      setView(next);
      setNonce((value) => value + 1);
    } catch (error) {
      if (!isAbortError(error)) setProblem(describeSkillFailure(t, error));
    } finally {
      setEnabling(false);
    }
  }

  const items = SKILL_ADMIN_TABS.map((entry) => ({ value: entry.value, label: t(entry.labelKey) }));

  return (
    <div className="space-y-4">
      <div>
        <p className="label-caps">{t('skill.page.eyebrow')}</p>
        <h2 className="mt-1 text-xl font-semibold leading-7 text-text">{t('skill.admin.title')}</h2>
        <p className="mt-1 max-w-2xl text-xs leading-5 text-muted">{t('skill.admin.description')}</p>
      </div>

      {settings.loading && view === null ? (
        <div role="status">
          <LoadingBlock label={t('skill.page.loading')} />
        </div>
      ) : null}

      {!settings.loading && settings.error !== null && view === null ? (
        <ErrorState
          title={t('skill.settings.loadFailed')}
          message={describeSkillFailure(t, settings.error)}
          action={
            <Button size="sm" variant="secondary" onClick={settings.refresh}>
              {t('skill.action.retry')}
            </Button>
          }
        />
      ) : null}

      <ActivationBanner
        layerOn={view === null ? null : view.config.enabled}
        isAdmin
        enabling={enabling}
        isEmpty={(view?.caps.platform ?? 0) === 0}
        onEnable={() => {
          void enable();
        }}
      />

      {problem !== null ? (
        <p role="alert" className="text-xs leading-5 text-danger">
          {problem}
        </p>
      ) : null}

      <div className="hidden sm:block">
        <Tabs
          variant="underline"
          size="md"
          label={t('skill.admin.tabLabel')}
          value={tab}
          onChange={setTab}
          items={items}
        />
      </div>
      <div className="sm:hidden">
        <Select
          aria-label={t('skill.admin.tabLabel')}
          value={tab}
          options={items}
          onChange={(event) => {
            setTab(event.target.value as SkillAdminTabId);
          }}
        />
      </div>

      <div role="tabpanel" data-tab={tab}>
        {tab === 'library' ? (
          <LibraryTab
            topK={topK}
            openRequest={openRequest}
            onRequestHandled={() => {
              setOpenRequest(null);
            }}
          />
        ) : null}
        {tab === 'offers' ? <OffersTab /> : null}
        {tab === 'settings' ? (
          <SkillsSettingsTab
            onSaved={(next) => {
              setView(next);
              setNonce((value) => value + 1);
            }}
          />
        ) : null}
        {tab === 'dryRun' ? <SkillsDryRunCard /> : null}
        {tab === 'stats' ? <SkillsStatsTab /> : null}
        {tab === 'efficacy' ? (
          <SkillsEfficacyTab
            onOpenSkill={(skillId) => {
              // The drawer lives in the library tab, so the request travels there with the
              // section it should land on (spec E §8.2: a row click opens the efficacy page).
              setOpenRequest({ skillId, tab: 'efficacy', nonce: Date.now() });
              setTab('library');
            }}
          />
        ) : null}
      </div>
    </div>
  );
}

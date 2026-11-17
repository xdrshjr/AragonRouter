'use client';

import { useCallback, useRef, useState, type ReactNode } from 'react';
import { Button } from '@/components/ui/Button';
import { ErrorState } from '@/components/ui/EmptyState';
import { Select } from '@/components/ui/Select';
import { LoadingBlock } from '@/components/ui/Spinner';
import { Tabs } from '@/components/ui/Tabs';
import { isUnauthorized, listMediaCapabilities } from '@/components/console/api';
import type { AssetDto, CapabilityClientDto } from '@/components/console/capability-types';
import { useSessionExpiryRedirect } from '@/components/console/AuthGuard';
import { AssetEventsProvider } from '@/components/console/media/asset-events';
import { ImageTab } from '@/components/console/media/ImageTab';
import { LibraryTab } from '@/components/console/media/LibraryTab';
import { describeMediaFailure } from '@/components/console/media/media-error-copy';
import { QuotaMeter } from '@/components/console/media/QuotaMeter';
import { SearchTab } from '@/components/console/media/SearchTab';
import {
  HANDOFF_TAB,
  STUDIO_TABS,
  TAB_CAPABILITY,
  findCapability,
  type Handoff,
  type HandoffTarget,
  type StudioTab,
} from '@/components/console/media/studio-state';
import { VideoTab } from '@/components/console/media/VideoTab';
import { VoiceTab } from '@/components/console/media/VoiceTab';
import { useAdminQuery } from '@/components/console/use-admin-query';
import { useI18n } from '@/i18n/LocaleProvider';
import type { MessageKey } from '@/i18n/types';

const TAB_KEYS: Readonly<Record<StudioTab, MessageKey>> = {
  image: 'media.tabs.image',
  video: 'media.tabs.video',
  voice: 'media.tabs.voice',
  search: 'media.tabs.search',
  library: 'media.tabs.library',
};

interface PanelsProps {
  tab: StudioTab;
  visited: ReadonlySet<StudioTab>;
  capabilities: readonly CapabilityClientDto[];
  handoff: Handoff | null;
  libraryKey: number;
  onSpent: () => void;
  onSaved: () => void;
  onHandoff: (target: HandoffTarget, asset: AssetDto) => void;
}

/**
 * The five panels. A tab is mounted the first time it is opened and then only hidden: its
 * form keeps what was typed, an image can be handed to the video form without losing either,
 * and a video job keeps polling while the member looks at something else.
 */
function StudioPanels(props: PanelsProps): ReactNode {
  const { tab, visited, capabilities, libraryKey, onSpent, onSaved, onHandoff } = props;
  const generation = (id: keyof typeof TAB_CAPABILITY) => ({
    capability: findCapability(capabilities, TAB_CAPABILITY[id] ?? 'ai_image'),
    onSpent,
    handoff: props.handoff,
    onHandoff,
  });
  const panels: Readonly<Record<StudioTab, () => ReactNode>> = {
    image: () => <ImageTab {...generation('image')} />,
    video: () => <VideoTab {...generation('video')} />,
    voice: () => <VoiceTab {...generation('voice')} />,
    search: () => <SearchTab capabilities={capabilities} onSpent={onSpent} onSaved={onSaved} />,
    library: () => <LibraryTab refreshKey={libraryKey} onHandoff={onHandoff} />,
  };
  return (
    <>
      {STUDIO_TABS.filter((id) => visited.has(id)).map((id) => (
        <div key={id} role="tabpanel" hidden={tab !== id} data-tab={id}>
          {panels[id]()}
        </div>
      ))}
    </>
  );
}

interface TabBarProps {
  tab: StudioTab;
  onChange: (tab: StudioTab) => void;
}

/** The five sections: tabs from 640 px up, a select below it ("more" on a phone). */
function StudioTabBar({ tab, onChange }: TabBarProps): ReactNode {
  const { t } = useI18n();
  const items = STUDIO_TABS.map((value) => ({ value, label: t(TAB_KEYS[value]) }));
  return (
    <>
      <div className="hidden sm:block">
        <Tabs
          variant="underline"
          size="md"
          items={items}
          value={tab}
          onChange={onChange}
          label={t('media.tabs.label')}
        />
      </div>
      <div className="sm:hidden">
        <Select
          aria-label={t('media.tabs.choose')}
          value={tab}
          options={items}
          onChange={(event) => onChange(event.target.value as StudioTab)}
        />
      </div>
    </>
  );
}

interface Navigation {
  tab: StudioTab;
  visited: ReadonlySet<StudioTab>;
  handoff: Handoff | null;
  libraryKey: number;
  openTab: (tab: StudioTab) => void;
  onSaved: () => void;
  onHandoff: (target: HandoffTarget, asset: AssetDto) => void;
}

/** Which tab is open, which have ever been opened, the pending hand-off and the list refresh. */
function useStudioNavigation(): Navigation {
  const [tab, setTab] = useState<StudioTab>('image');
  const [visited, setVisited] = useState<ReadonlySet<StudioTab>>(() => new Set(['image']));
  const [handoff, setHandoff] = useState<Handoff | null>(null);
  const [libraryKey, setLibraryKey] = useState(0);
  const handoffCount = useRef(0);

  const openTab = useCallback((next: StudioTab) => {
    setTab(next);
    setVisited((current) => (current.has(next) ? current : new Set([...current, next])));
  }, []);
  const onSaved = useCallback(() => {
    setLibraryKey((current) => current + 1);
  }, []);
  const onHandoff = useCallback(
    (target: HandoffTarget, asset: AssetDto) => {
      handoffCount.current += 1;
      setHandoff({ nonce: handoffCount.current, target, url: asset.url });
      openTab(HANDOFF_TAB[target]);
    },
    [openTab],
  );
  return { tab, visited, handoff, libraryKey, openTab, onSaved, onHandoff };
}

function StudioContent(): ReactNode {
  const { t } = useI18n();
  const capabilities = useAdminQuery(listMediaCapabilities, []);
  const navigation = useStudioNavigation();
  const { refresh } = capabilities;
  const { onSaved } = navigation;
  useSessionExpiryRedirect(capabilities.error);

  const onSpent = useCallback(() => {
    refresh();
    onSaved();
  }, [onSaved, refresh]);

  const failure = capabilities.error !== null && !isUnauthorized(capabilities.error);
  return (
    <div className="space-y-4">
      <div className="space-y-3">
        <div>
          <p className="label-caps">{t('media.page.eyebrow')}</p>
          <h2 className="mt-1 text-xl font-semibold leading-7 text-text">
            {t('media.page.title')}
          </h2>
          <p className="mt-1 max-w-2xl text-xs leading-5 text-muted">
            {t('media.page.description')}
          </p>
        </div>
        {capabilities.data ? <QuotaMeter capabilities={capabilities.data} /> : null}
      </div>
      <StudioTabBar tab={navigation.tab} onChange={navigation.openTab} />
      {capabilities.loading ? (
        <div role="status">
          <LoadingBlock label={t('media.page.loading')} />
        </div>
      ) : null}
      {failure && capabilities.error ? (
        <ErrorState
          title={t('media.page.loadFailedTitle')}
          message={describeMediaFailure(t, capabilities.error)}
          action={
            <Button size="sm" variant="secondary" onClick={refresh}>
              {t('media.page.retry')}
            </Button>
          }
        />
      ) : null}
      {capabilities.data ? (
        <StudioPanels {...navigation} capabilities={capabilities.data} onSpent={onSpent} />
      ) : null}
    </div>
  );
}

/**
 * `/console/media`: where members make things. Image, video, voice, search and "my assets" in
 * one page, with today's quota in the header. Every form option comes from
 * `GET /api/v1/capabilities`; a capability that is off, not in the member's tier or not set up
 * shows a plain notice instead of a working form. The tabs share one channel for asset
 * deletions, so a file deleted in one is gone from all of them.
 */
export function MediaStudio(): ReactNode {
  return (
    <AssetEventsProvider>
      <StudioContent />
    </AssetEventsProvider>
  );
}

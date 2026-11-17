'use client';

import type { ReactNode } from 'react';
import { Search } from 'lucide-react';
import { Button } from '@/components/ui/Button';
import { Card } from '@/components/ui/Card';
import { EmptyState } from '@/components/ui/EmptyState';
import { Field, Input } from '@/components/ui/Input';
import { Tabs } from '@/components/ui/Tabs';
import type { SearchItemDto, SearchKind } from '@/components/console/api';
import type { CapabilityClientDto } from '@/components/console/capability-types';
import { QuotaNote } from '@/components/console/media/QuotaMeter';
import { SearchFilterBar } from '@/components/console/media/SearchFilters';
import { SnippetPanel } from '@/components/console/media/snippets/SnippetPanel';
import { searchSnippetRequest } from '@/components/console/media/snippets/snippet-builders';
import {
  SearchResultGrid,
  SearchingLine,
  type SaveState,
} from '@/components/console/media/SearchResultGrid';
import { FailureAlert } from '@/components/console/media/StudioLayout';
import type { FormIssue } from '@/components/console/media/studio-forms';
import { SEARCH_KINDS } from '@/components/console/media/studio-state';
import { UnavailableNotice } from '@/components/console/media/UnavailableNotice';
import type { SearchState } from '@/components/console/media/use-search-run';
import { useSearchTab, type SearchTabController } from '@/components/console/media/use-search-tab';
import { useI18n } from '@/i18n/LocaleProvider';
import type { MessageKey, Translate } from '@/i18n/types';

const KIND_KEYS: Readonly<Record<SearchKind, MessageKey>> = {
  images: 'media.search.kindImages',
  videos: 'media.search.kindVideos',
  sounds: 'media.search.kindSounds',
};

/** The sentence for a query problem. */
export function queryIssueText(t: Translate, issue: FormIssue, max: number): string {
  return issue === 'queryTooLong'
    ? t('media.issue.queryTooLong', { max })
    : t('media.issue.queryRequired');
}

interface QueryFieldProps {
  query: string;
  issue: FormIssue | null;
  onChange: (query: string) => void;
}

function QueryField({ query, issue, onChange }: QueryFieldProps): ReactNode {
  const { t } = useI18n();
  return (
    <Field
      label={t('media.search.queryLabel')}
      error={issue ? queryIssueText(t, issue, 200) : null}
    >
      {({ id, describedBy }) => (
        <Input
          id={id}
          type="search"
          value={query}
          onChange={(event) => onChange(event.target.value)}
          placeholder={t('media.search.queryPlaceholder')}
          autoComplete="off"
          invalid={issue !== null}
          aria-describedby={describedBy}
          leading={<Search size={13} aria-hidden="true" />}
        />
      )}
    </Field>
  );
}

/** Kind switch, query box and filter chips; the whole form greys out with its capability. */
function SearchForm({ search }: { search: SearchTabController }): ReactNode {
  const { t } = useI18n();
  const { state, capability } = search;
  return (
    <Card className="space-y-3">
      <Tabs
        items={SEARCH_KINDS.map((value) => ({ value, label: t(KIND_KEYS[value]) }))}
        value={search.kind}
        onChange={search.changeKind}
        label={t('media.search.kindLabel')}
      />
      <fieldset disabled={search.isUnavailable} className="min-w-0 space-y-3 border-0 p-0">
        <form
          onSubmit={(event) => {
            event.preventDefault();
            search.submit();
          }}
          noValidate
          className="flex flex-wrap items-start gap-2"
        >
          <div className="min-w-[12rem] flex-1">
            <QueryField
              query={state.query}
              issue={search.queryIssue}
              onChange={search.changeQuery}
            />
          </div>
          <Button
            type="submit"
            variant="primary"
            className="mt-[22px]"
            loading={state.isSearching}
            loadingLabel={t('media.search.searching')}
            disabled={search.isUnavailable || search.isBlocked}
          >
            {t('media.search.submit')}
          </Button>
        </form>
        <SearchFilterBar
          kind={search.kind}
          limits={search.limits}
          filters={state.filters}
          onChange={search.changeFilter}
        />
        {capability ? <QuotaNote quota={capability.quota} cost={1} /> : null}
      </fieldset>
    </Card>
  );
}

/** The example of the first page the form would ask for; absent while the kind is unusable. */
function SearchSnippet({ search }: { search: SearchTabController }): ReactNode {
  if (search.isUnavailable) return null;
  const { kind, state, limits } = search;
  const { query, filters } = state;
  return <SnippetPanel request={searchSnippetRequest({ kind, query, filters, limits })} />;
}

export interface SearchTabProps {
  capabilities: readonly CapabilityClientDto[];
  /** Quota changed (a search or a save counts one unit). */
  onSpent: () => void;
  /** A result was saved: the asset list is out of date. */
  onSaved: () => void;
}

/**
 * The search tab: images, videos or sounds from the free catalogue. The filter chips follow the
 * selected kind's `limits`, every result page ends with the catalogue's credit line, "load more"
 * follows `nextCursor`, and "save to my assets" copies a result into the library.
 */
export function SearchTab(props: SearchTabProps): ReactNode {
  const search = useSearchTab(props);
  return (
    <div className="space-y-4">
      <SearchForm search={search} />
      <SearchSnippet search={search} />
      {search.isUnavailable ? (
        <UnavailableNotice reason={search.capability?.unavailableReason ?? null} />
      ) : (
        <SearchCanvas
          kind={search.kind}
          state={search.state}
          saveStates={search.saveStates}
          onSave={search.save}
          onLoadMore={search.loadMore}
        />
      )}
    </div>
  );
}

interface SearchCanvasProps {
  kind: SearchKind;
  state: SearchState;
  saveStates: Readonly<Record<string, SaveState>>;
  onSave: (item: SearchItemDto) => void;
  onLoadMore: () => void;
}

/** What sits under the form: the spinner, a failure, the empty states, or the results. */
function SearchCanvas(props: SearchCanvasProps): ReactNode {
  const { state } = props;
  return (
    <div className="space-y-3">
      {state.failure !== null ? <FailureAlert message={state.failure} /> : null}
      <SearchBody {...props} />
    </div>
  );
}

function SearchBody({
  kind,
  state,
  saveStates,
  onSave,
  onLoadMore,
}: SearchCanvasProps): ReactNode {
  const { t } = useI18n();
  const { results } = state;
  if (state.isSearching) return <SearchingLine label={t('media.search.searching')} />;
  if (results === null || results.items.length === 0) {
    const isEmptyResult = results !== null;
    return (
      <EmptyState
        icon={<Search size={18} aria-hidden="true" />}
        title={t(isEmptyResult ? 'media.search.noResultsTitle' : 'media.search.emptyTitle')}
        description={t(isEmptyResult ? 'media.search.noResultsBody' : 'media.search.emptyBody')}
      />
    );
  }
  return (
    <div className="space-y-2">
      <p aria-live="polite" className="text-xs text-muted">
        {t('media.search.resultCount', { count: results.total })}
      </p>
      <SearchResultGrid
        kind={kind}
        items={results.items}
        attribution={results.attribution}
        saveStates={saveStates}
        onSave={onSave}
        hasMore={results.nextCursor !== null}
        isLoadingMore={state.isLoadingMore}
        onLoadMore={onLoadMore}
      />
    </div>
  );
}

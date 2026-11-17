'use client';

import {
  useMemo,
  useRef,
  useState,
  type Dispatch,
  type MutableRefObject,
  type SetStateAction,
} from 'react';
import type { SearchItemDto, SearchKind } from '@/components/console/api';
import type { CapabilityClientDto } from '@/components/console/capability-types';
import type { SaveState } from '@/components/console/media/SearchResultGrid';
import {
  validateSearchQuery,
  type FilterGroup,
  type FormIssue,
  type SearchFilters,
} from '@/components/console/media/studio-forms';
import { readSearchLimits, type SearchLimits } from '@/components/console/media/studio-limits';
import {
  SEARCH_CAPABILITY,
  findCapability,
  quotaBlock,
} from '@/components/console/media/studio-state';
import { useResultSave } from '@/components/console/media/use-result-save';
import {
  EMPTY_SEARCH_STATE,
  useSearchRun,
  type SearchState,
} from '@/components/console/media/use-search-run';

export interface SearchTabOptions {
  capabilities: readonly CapabilityClientDto[];
  onSpent: () => void;
  onSaved: () => void;
}

export interface SearchTabController {
  kind: SearchKind;
  state: SearchState;
  queryIssue: FormIssue | null;
  limits: SearchLimits;
  capability: CapabilityClientDto | undefined;
  isUnavailable: boolean;
  isBlocked: boolean;
  saveStates: Readonly<Record<string, SaveState>>;
  changeKind: (kind: SearchKind) => void;
  changeQuery: (query: string) => void;
  submit: () => void;
  changeFilter: (group: FilterGroup, value: string | undefined) => void;
  loadMore: () => void;
  save: (item: SearchItemDto) => void;
}

interface HandlerContext {
  state: SearchState;
  setState: Dispatch<SetStateAction<SearchState>>;
  setKind: (kind: SearchKind) => void;
  setQueryIssue: (issue: FormIssue | null) => void;
  kindRef: MutableRefObject<SearchKind>;
  cancelPending: () => void;
  search: (filters: SearchFilters, cursor: string | null) => void;
}

type Handlers = Pick<
  SearchTabController,
  'changeKind' | 'changeQuery' | 'submit' | 'changeFilter' | 'loadMore'
>;

/** The member's actions on the search form, bound to the current state. */
function makeHandlers(context: HandlerContext): Handlers {
  const { state, setState, search } = context;
  return {
    changeKind: (next) => {
      // Switching away and back before an answer arrives would otherwise let that answer in:
      // the kind matches again, but the filters it was asked with are gone.
      context.cancelPending();
      context.kindRef.current = next;
      context.setKind(next);
      setState((current) => ({ ...EMPTY_SEARCH_STATE, query: current.query }));
      context.setQueryIssue(null);
    },
    changeQuery: (query) => {
      context.setQueryIssue(null);
      setState((current) => ({ ...current, query }));
    },
    submit: () => {
      const issue = validateSearchQuery(state.query);
      context.setQueryIssue(issue);
      if (issue === null) search(state.filters, null);
    },
    changeFilter: (group, value) => {
      const filters = { ...state.filters };
      if (value === undefined) delete filters[group];
      else filters[group] = value;
      setState((current) => ({ ...current, filters }));
      const canRepeat = state.results !== null && validateSearchQuery(state.query) === null;
      if (canRepeat) search(filters, null);
    },
    loadMore: () => {
      const cursor = state.results?.nextCursor;
      if (cursor) search(state.filters, cursor);
    },
  };
}

/**
 * Everything the search tab does: which kind is selected, the query and its validation, the
 * filters (changing one repeats a search that already ran), paging and saving a result.
 */
export function useSearchTab({
  capabilities,
  onSpent,
  onSaved,
}: SearchTabOptions): SearchTabController {
  const [kind, setKind] = useState<SearchKind>('images');
  const [queryIssue, setQueryIssue] = useState<FormIssue | null>(null);
  const kindRef = useRef(kind);
  const capability = findCapability(capabilities, SEARCH_CAPABILITY[kind]);
  const limits = useMemo(() => readSearchLimits(capability?.limits ?? {}), [capability?.limits]);
  const { state, setState, run, cancelPending } = useSearchRun({ kindRef, limits, onSpent });
  const { saveStates, save } = useResultSave({
    capabilityId: SEARCH_CAPABILITY[kind],
    creditUrl: state.results?.attribution?.url ?? null,
    onSpent,
    onSaved,
  });
  const handlers = makeHandlers({
    state,
    setState,
    setKind,
    setQueryIssue,
    kindRef,
    cancelPending,
    search: (filters, cursor) => {
      void run({ query: state.query, filters, cursor });
    },
  });
  return {
    kind,
    state,
    queryIssue,
    limits,
    capability,
    isUnavailable: capability === undefined || !capability.available,
    isBlocked: capability ? quotaBlock(capability.quota, 1) !== null : false,
    saveStates,
    ...handlers,
    save: (item) => {
      void save(item);
    },
  };
}

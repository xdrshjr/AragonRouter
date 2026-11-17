/**
 * What the three search adapters share: the request fields every search carries and the
 * shape of a normalised result page (spec §5.7.D).
 */

import { SEARCH_MAX_PAGE, SEARCH_QUERY_MAX_CHARS } from '../limits';
import type { Attribution } from '../types';
import type { SearchBaseInput, SearchPage } from './types';
import {
  invalidResponse,
  isRecord,
  pickArray,
  readIntegerField,
  readTextField,
} from './wire';
import type { JsonRecord } from './wire';

/**
 * `query`, `page` and `perPage`. An over-large `perPage` is clamped to what the upstream
 * allows rather than rejected: the form's maximum differs per capability and a client
 * should not have to know it.
 */
export function readSearchBase(
  body: JsonRecord,
  pageSize: { max: number; default: number },
): SearchBaseInput {
  return {
    query: readTextField(body, 'query', { maxLength: SEARCH_QUERY_MAX_CHARS, required: true }),
    page: readIntegerField(body, 'page', { min: 1, max: SEARCH_MAX_PAGE, fallback: 1 }),
    perPage: readIntegerField(body, 'perPage', {
      min: 1,
      max: pageSize.max,
      fallback: pageSize.default,
      shouldClampToMax: true,
    }),
  };
}

/**
 * Convert the entries of an upstream result list, dropping the ones that cannot be shown
 * (no id, no usable file). A list that held entries but yielded none is a contract
 * failure, not an empty result.
 *
 * @throws AdapterContractError (`invalid_provider_response`)
 */
export function convertResults<Item>(
  body: JsonRecord,
  key: string,
  convert: (entry: JsonRecord) => Item | null,
): Item[] {
  const entries = pickArray(body, key);
  if (entries === null) throw invalidResponse(`the search response has no ${key} list`);
  const items: Item[] = [];
  for (const entry of entries) {
    const item = isRecord(entry) ? convert(entry) : null;
    if (item !== null) items.push(item);
  }
  if (entries.length > 0 && items.length === 0) {
    throw invalidResponse(`the search response has no usable entries in ${key}`);
  }
  return items;
}

export interface SearchPageParts<Item> {
  items: Item[];
  total: number;
  hasMore: boolean;
  page: number;
  attribution: Attribution;
}

export function buildSearchPage<Item>(parts: SearchPageParts<Item>): SearchPage<Item> {
  return {
    items: parts.items,
    total: parts.total,
    hasMore: parts.hasMore,
    nextPage: parts.hasMore ? parts.page + 1 : null,
    attribution: parts.attribution,
  };
}

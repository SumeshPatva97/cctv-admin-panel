import { useCallback, useEffect, useMemo, useRef } from 'react';
import { useSearchParams } from 'react-router';
import type { QueryParams } from '@/services/api/client';

export interface ListParamsConfig<F extends string = never> {
  /** Names of the filter query params this list understands (besides `q`). */
  filters?: readonly F[];
  defaultPageSize?: number;
  /** Default `field:asc|desc`; omitted from the URL while unchanged. */
  defaultSort?: string;
  /** Filter values applied when the URL has none (e.g. `{ status: 'ACTIVE' }`). */
  defaultFilters?: Partial<Record<F, string>>;
  /**
   * Prefix for the URL keys when two lists share one page (e.g. `"users"` → `users.page`).
   */
  prefix?: string;
}

export interface ListParams<F extends string = never> {
  page: number;
  pageSize: number;
  sort: string | undefined;
  q: string;
  filters: Record<F, string>;
}

export interface UseListParamsResult<F extends string = never> {
  params: ListParams<F>;
  /** Ready to pass as the API `query` (empty values are skipped by the client). */
  apiQuery: QueryParams;
  setPage: (page: number) => void;
  setPageSize: (pageSize: number) => void;
  setSort: (sort: string) => void;
  setSearch: (q: string) => void;
  setFilter: (name: F, value: string) => void;
  setFilters: (values: Partial<Record<F, string>>) => void;
  /** Clears search and filters (back to defaults) and returns to page 1. */
  reset: () => void;
  /** True when search or any filter differs from its default. */
  hasActiveFilters: boolean;
}

const MAX_PAGE_SIZE = 100;

/**
 * Keeps a list's `page / pageSize / sort / q / filters` in the URL search params, so lists
 * are shareable, survive reloads and work with back/forward. Changing search, filters, sort
 * or page size returns to page 1.
 */
export function useListParams<F extends string = never>(
  config: ListParamsConfig<F> = {},
): UseListParamsResult<F> {
  const { filters: filterNames, defaultPageSize = 20, defaultSort, defaultFilters, prefix } = config;
  const [searchParams, setSearchParams] = useSearchParams();
  const key = useCallback((name: string) => (prefix ? `${prefix}.${name}` : name), [prefix]);

  // Stable identity for the config arrays/objects so callers can pass literals.
  const filterKey = (filterNames ?? []).join('|');
  const defaultFiltersKey = JSON.stringify(defaultFilters ?? {});

  const params = useMemo<ListParams<F>>(() => {
    const names = (filterKey ? filterKey.split('|') : []) as F[];
    const defaults = JSON.parse(defaultFiltersKey) as Partial<Record<F, string>>;
    const page = Number.parseInt(searchParams.get(key('page')) ?? '', 10);
    const pageSize = Number.parseInt(searchParams.get(key('pageSize')) ?? '', 10);
    const filters = {} as Record<F, string>;
    for (const name of names) {
      const raw = searchParams.get(key(name));
      filters[name] = raw ?? defaults[name] ?? '';
    }
    return {
      page: Number.isFinite(page) && page > 0 ? page : 1,
      pageSize:
        Number.isFinite(pageSize) && pageSize > 0 ? Math.min(pageSize, MAX_PAGE_SIZE) : defaultPageSize,
      sort: searchParams.get(key('sort')) ?? defaultSort,
      q: searchParams.get(key('q')) ?? '',
      filters,
    };
  }, [searchParams, key, filterKey, defaultFiltersKey, defaultPageSize, defaultSort]);

  // react-router hands the updater the params of the last *rendered* location, so a second change
  // made before that render (two quick filter changes) would start from stale params and drop the
  // first. Build on the latest intended params instead.
  const latestParams = useRef(searchParams);
  useEffect(() => {
    latestParams.current = searchParams;
  }, [searchParams]);

  const update = useCallback(
    (changes: Record<string, string | undefined>, resetPage: boolean) => {
      const next = new URLSearchParams(latestParams.current);
      for (const [name, value] of Object.entries(changes)) {
        if (value === undefined) next.delete(key(name));
        else next.set(key(name), value);
      }
      if (resetPage) next.delete(key('page'));
      latestParams.current = next;
      setSearchParams(next, { replace: true });
    },
    [setSearchParams, key],
  );

  const defaults = useMemo(
    () => JSON.parse(defaultFiltersKey) as Partial<Record<string, string>>,
    [defaultFiltersKey],
  );

  /** URL value for a filter: omitted when it equals the default; explicit `''` overrides a non-empty default. */
  const encodeFilter = useCallback(
    (name: string, value: string): string | undefined => {
      const fallback = defaults[name] ?? '';
      if (value === fallback) return undefined;
      return value;
    },
    [defaults],
  );

  const setPage = useCallback(
    (page: number) => update({ page: page > 1 ? String(page) : undefined }, false),
    [update],
  );
  const setPageSize = useCallback(
    (pageSize: number) =>
      update({ pageSize: pageSize === defaultPageSize ? undefined : String(pageSize) }, true),
    [update, defaultPageSize],
  );
  const setSort = useCallback(
    (sort: string) => update({ sort: sort === defaultSort ? undefined : sort }, true),
    [update, defaultSort],
  );
  const setSearch = useCallback((q: string) => update({ q: q || undefined }, true), [update]);
  const setFilter = useCallback(
    (name: F, value: string) => update({ [name]: encodeFilter(name, value) }, true),
    [update, encodeFilter],
  );
  const setFilters = useCallback(
    (values: Partial<Record<F, string>>) => {
      const changes: Record<string, string | undefined> = {};
      for (const [name, value] of Object.entries(values) as [F, string | undefined][]) {
        changes[name] = encodeFilter(name, value ?? '');
      }
      update(changes, true);
    },
    [update, encodeFilter],
  );
  const reset = useCallback(() => {
    const changes: Record<string, string | undefined> = { q: undefined };
    for (const name of filterKey ? filterKey.split('|') : []) changes[name] = undefined;
    update(changes, true);
  }, [update, filterKey]);

  const hasActiveFilters =
    params.q !== '' ||
    (Object.entries(params.filters) as [string, string][]).some(
      ([name, value]) => value !== (defaults[name] ?? ''),
    );

  const apiQuery = useMemo<QueryParams>(
    () => ({
      page: params.page,
      pageSize: params.pageSize,
      sort: params.sort,
      q: params.q || undefined,
      ...params.filters,
    }),
    [params],
  );

  return {
    params,
    apiQuery,
    setPage,
    setPageSize,
    setSort,
    setSearch,
    setFilter,
    setFilters,
    reset,
    hasActiveFilters,
  };
}

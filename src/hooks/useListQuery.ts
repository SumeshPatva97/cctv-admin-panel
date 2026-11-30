import { keepPreviousData, useQuery, type UseQueryResult } from '@tanstack/react-query';
import { api } from '@/services/api';
import type { QueryParams } from '@/services/api/client';
import type { ResourceKeys } from '@/services/query/queryKeys';
import type { ApiList, PageMeta } from '@/types/api';
import { useListParams, type ListParamsConfig, type UseListParamsResult } from './useListParams';

export interface UseListQueryOptions<F extends string> extends ListParamsConfig<F> {
  /** Resource key set from `qk` (e.g. `qk.employees`). */
  keys: ResourceKeys<string>;
  /** List endpoint path, e.g. `/employees`. */
  path: string;
  /** Extra fixed query params that are not URL-synced (e.g. a parent id). */
  extraQuery?: QueryParams;
  enabled?: boolean;
}

export interface UseListQueryResult<
  T,
  F extends string,
  M extends PageMeta = PageMeta,
> extends UseListParamsResult<F> {
  query: UseQueryResult<ApiList<T, M>>;
  rows: T[] | undefined;
  meta: M | undefined;
  /** True only for the very first load (no data yet). */
  isInitialLoading: boolean;
  /** True while refetching with previous data still on screen. */
  isRefreshing: boolean;
}

/**
 * A paginated list endpoint bound to URL-synced params.
 *
 *   const list = useListQuery<Employee, 'status' | 'departmentId'>({
 *     keys: qk.employees, path: '/employees',
 *     filters: ['status', 'departmentId'], defaultSort: 'lastName:asc',
 *   });
 *   <DataTable rows={list.rows} isLoading={list.isInitialLoading} error={list.query.error} … />
 *   <Pagination meta={list.meta} onPageChange={list.setPage} />
 */
export function useListQuery<T, F extends string = never, M extends PageMeta = PageMeta>(
  options: UseListQueryOptions<F>,
): UseListQueryResult<T, F, M> {
  const { keys, path, extraQuery, enabled = true, ...config } = options;
  const list = useListParams<F>(config);
  const apiQuery = { ...list.apiQuery, ...extraQuery };

  const query = useQuery({
    queryKey: keys.list(apiQuery),
    queryFn: ({ signal }) => api.list<T, M>(path, { query: apiQuery, signal }),
    placeholderData: keepPreviousData,
    enabled,
  });

  return {
    ...list,
    query,
    rows: query.data?.data,
    meta: query.data?.meta,
    isInitialLoading: query.isPending && query.fetchStatus !== 'idle',
    isRefreshing: query.isFetching && !query.isPending,
  };
}

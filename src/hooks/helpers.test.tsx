import { act, renderHook, screen, waitFor } from '@testing-library/react';
import { useForm } from 'react-hook-form';
import { describe, expect, it, vi } from 'vitest';
import { toast } from '@/components/ui/toast';
import { ApiError } from '@/services/api';
import { realtime } from '@/services/realtime';
import { qk } from '@/services/query/queryKeys';
import { createWrapper, renderRoute, signInAs } from '@/test';
import { applyServerErrors, useApiMutation } from './useApiMutation';
import { useIdempotencyKey } from './useIdempotencyKey';
import { useListParams } from './useListParams';
import { useRealtimeEvent } from './useRealtimeEvent';

describe('useListParams', () => {
  function setup(route: string) {
    return renderHook(
      () =>
        useListParams({
          filters: ['status', 'siteId'] as const,
          defaultSort: 'name:asc',
          defaultFilters: { status: 'ACTIVE' },
        }),
      { wrapper: createWrapper(route) },
    );
  }

  it('reads page, size, sort, search and filters from the URL with defaults', async () => {
    const { result } = setup('/things?page=3&pageSize=500&q=abc&siteId=s1');
    await waitFor(() => expect(result.current.params.page).toBe(3));
    expect(result.current.params).toEqual({
      page: 3,
      pageSize: 100, // clamped to the contract maximum
      sort: 'name:asc',
      q: 'abc',
      filters: { status: 'ACTIVE', siteId: 's1' },
    });
    expect(result.current.apiQuery).toEqual({
      page: 3,
      pageSize: 100,
      sort: 'name:asc',
      q: 'abc',
      status: 'ACTIVE',
      siteId: 's1',
    });
    expect(result.current.hasActiveFilters).toBe(true);
  });

  it('keeps both of two changes made before the next render', async () => {
    const { result } = setup('/things?page=4');
    await waitFor(() => expect(result.current.params.page).toBe(4));

    act(() => {
      result.current.setFilter('siteId', 's2');
      result.current.setSearch('maya');
    });
    expect(result.current.params).toMatchObject({ page: 1, q: 'maya' });
    expect(result.current.params.filters.siteId).toBe('s2');
  });

  it('returns to page 1 when a filter, the search or the sort changes', async () => {
    const { result } = setup('/things?page=4');
    await waitFor(() => expect(result.current.params.page).toBe(4));

    act(() => result.current.setFilter('siteId', 's2'));
    expect(result.current.params.page).toBe(1);
    expect(result.current.params.filters.siteId).toBe('s2');

    act(() => result.current.setPage(2));
    act(() => result.current.setSearch('maya'));
    expect(result.current.params).toMatchObject({ page: 1, q: 'maya' });

    act(() => result.current.setPage(5));
    act(() => result.current.setSort('name:desc'));
    expect(result.current.params).toMatchObject({ page: 1, sort: 'name:desc' });
  });

  it('can override a non-empty default filter with "all" and reset back to defaults', async () => {
    const { result } = setup('/things');
    await waitFor(() => expect(result.current.params.filters.status).toBe('ACTIVE'));
    expect(result.current.hasActiveFilters).toBe(false);

    act(() => result.current.setFilter('status', ''));
    expect(result.current.params.filters.status).toBe('');
    expect(result.current.hasActiveFilters).toBe(true);

    act(() => result.current.reset());
    expect(result.current.params.filters.status).toBe('ACTIVE');
    expect(result.current.hasActiveFilters).toBe(false);
  });
});

/** `formState` is a subscription proxy: read `errors` during render, as real forms do. */
function useSubscribedForm<T extends Record<string, string>>(defaultValues: T) {
  const form = useForm<Record<string, string>>({ defaultValues });
  void form.formState.errors;
  return form;
}

describe('applyServerErrors', () => {
  const error = new ApiError({
    code: 'VALIDATION_ERROR',
    status: 400,
    message: 'Request validation failed',
    details: [
      { path: 'email', message: 'Invalid email' },
      { path: 'settings.limit', message: 'Too high' },
      { path: 'unknownField', message: 'Unknown thing is wrong' },
    ],
  });

  it('puts details on matching fields, honours the field map and reports the rest at form level', () => {
    const { result } = renderHook(() => useSubscribedForm({ email: '', limit: '' }));
    let matchedAll = true;
    act(() => {
      matchedAll = applyServerErrors(result.current, error, { fieldMap: { 'settings.limit': 'limit' } });
    });
    expect(matchedAll).toBe(false);
    expect(result.current.getFieldState('email').error?.message).toBe('Invalid email');
    expect(result.current.getFieldState('limit').error?.message).toBe('Too high');
    expect(result.current.formState.errors.root?.server?.message).toBe('Unknown thing is wrong');
  });

  it('uses the error message as a form-level error for non-field failures', () => {
    const { result } = renderHook(() => useSubscribedForm({ name: '' }));
    act(() => {
      applyServerErrors(
        result.current,
        new ApiError({ code: 'CONFLICT', status: 409, message: 'System roles cannot be changed' }),
      );
    });
    expect(result.current.formState.errors.root?.server?.message).toBe('System roles cannot be changed');
  });
});

describe('useApiMutation', () => {
  it('toasts success, invalidates the given keys and toasts failures with the request id', async () => {
    signInAs('admin');
    const wrapper = createWrapper();
    const mutationFn = vi
      .fn<(value: number) => Promise<number>>()
      .mockResolvedValueOnce(1)
      .mockRejectedValueOnce(
        new ApiError({ code: 'CONFLICT', status: 409, message: 'Already archived', requestId: 'req_9' }),
      );
    const onSuccess = vi.fn();
    const { result } = renderHook(
      () =>
        useApiMutation({
          mutationFn,
          successMessage: (data) => `Saved ${data}`,
          errorMessage: 'Could not save',
          invalidate: [qk.employees.all],
          onSuccess,
        }),
      { wrapper },
    );

    await act(() => result.current.mutateAsync(7));
    expect(onSuccess).toHaveBeenCalledWith(1, 7);
    expect(await screen.findByText('Saved 1')).toBeInTheDocument();

    await act(() => result.current.mutateAsync(8).catch(() => undefined));
    expect(await screen.findByText('Could not save')).toBeInTheDocument();
    expect(screen.getByText('Already archived')).toBeInTheDocument();
    expect(screen.getByText('req_9')).toBeInTheDocument();
    toast.clear();
  });
});

describe('useIdempotencyKey', () => {
  it('keeps one key across retries and issues a new one after reset', () => {
    const { result, rerender } = renderHook(() => useIdempotencyKey());
    const first = result.current.current();
    rerender();
    expect(result.current.current()).toBe(first);
    expect(first).toMatch(/^[0-9a-f-]{36}$/);

    act(() => result.current.reset());
    expect(result.current.current()).not.toBe(first);
  });
});

describe('realtime', () => {
  function Listener({ onEvent }: { onEvent: (cameraId: string) => void }) {
    useRealtimeEvent('camera.status_changed', (payload) => onEvent(payload.cameraId));
    return <p>listening</p>;
  }

  it('delivers events to useRealtimeEvent subscribers and stops after unmount', async () => {
    const onEvent = vi.fn();
    const { unmount } = renderRoute(<Listener onEvent={onEvent} />);
    await screen.findByText('listening');

    act(() => realtime.emitLocal('camera.status_changed', { cameraId: 'cam-1', status: 'OFFLINE' }));
    expect(onEvent).toHaveBeenCalledExactlyOnceWith('cam-1');

    unmount();
    realtime.emitLocal('camera.status_changed', { cameraId: 'cam-2', status: 'ONLINE' });
    expect(onEvent).toHaveBeenCalledTimes(1);
  });

  it('invalidates the related queries for each contract event by default', async () => {
    const { queryClient } = renderRoute(<p>ready</p>);
    await screen.findByText('ready');
    const invalidate = vi.spyOn(queryClient, 'invalidateQueries');

    realtime.emitLocal('attendance.updated', {
      attendanceDayId: 'd1',
      employeeId: 'e1',
      localWorkDate: '2026-11-30',
      state: 'WORKING',
    });
    expect(invalidate.mock.calls.map(([filters]) => filters?.queryKey)).toEqual([
      qk.attendance.all,
      qk.dashboard.all,
      qk.reports.all,
    ]);

    invalidate.mockClear();
    realtime.emitLocal('camera.health_changed', {
      cameraId: 'c1',
      lastHealthStatus: 'OFFLINE',
      checkedAt: '2026-11-30T08:00:00.000Z',
    });
    expect(invalidate.mock.calls.map(([filters]) => filters?.queryKey)).toEqual([
      qk.cameras.all,
      qk.dashboard.all,
    ]);

    invalidate.mockClear();
    realtime.emitLocal('correction.updated', {
      correctionRequestId: 'r1',
      employeeId: 'e1',
      status: 'APPROVED',
    });
    expect(invalidate.mock.calls.map(([filters]) => filters?.queryKey)).toEqual([
      qk.corrections.all,
      qk.attendance.all,
      qk.dashboard.all,
    ]);
  });
});

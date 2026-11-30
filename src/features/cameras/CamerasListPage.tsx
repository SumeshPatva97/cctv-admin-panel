import { useMemo, useState } from 'react';
import { Cctv, MonitorPlay, Pencil, Plus } from 'lucide-react';
import { Link } from 'react-router';
import {
  Button,
  ButtonLink,
  Card,
  DataTable,
  EmptyState,
  FilterBar,
  FilterField,
  IconButton,
  PageHeader,
  Pagination,
  SearchInput,
  Select,
  type Column,
} from '@/components/ui';
import { useListQuery } from '@/hooks/useListQuery';
import { useSiteOptions } from '@/hooks/usePickerOptions';
import { qk } from '@/services/query/queryKeys';
import { Can, useOrgTime, usePermissions } from '@/state/auth';
import type { Camera } from '@/types/api';
import { CameraFormDrawer } from './CameraFormDrawer';
import { CameraPrivacyNotice } from './PrivacyNotice';
import { CAMERA_STATUS_OPTIONS, CAMERA_TYPE_LABELS, CameraStatusBadge, LastHealthCheck } from './status';

type Filter = 'status' | 'siteId';

export function CamerasListPage() {
  const { can } = usePermissions();
  const orgTime = useOrgTime();
  const canManage = can('cameras:manage');
  const canViewLive = can('cameras:view_live');

  const list = useListQuery<Camera, Filter>({
    keys: qk.cameras,
    path: '/cameras',
    filters: ['status', 'siteId'],
    defaultSort: 'name:asc',
  });
  const sites = useSiteOptions();

  const [drawer, setDrawer] = useState<{ open: boolean; camera?: Camera }>({ open: false });

  const columns = useMemo<Column<Camera>[]>(
    () => [
      {
        id: 'name',
        header: 'Name',
        sortField: 'name',
        rowHeader: true,
        cell: (camera) => (
          <div className="min-w-0">
            <Link to={`/cameras/${camera.id}`} className="font-medium text-primary hover:underline">
              {camera.name}
            </Link>
            {camera.location && <p className="text-xs font-normal text-muted">{camera.location}</p>}
          </div>
        ),
      },
      { id: 'site', header: 'Site', cell: (camera) => camera.site.name },
      {
        id: 'type',
        header: 'Type',
        className: 'hidden lg:table-cell',
        cell: (camera) => CAMERA_TYPE_LABELS[camera.type],
      },
      {
        id: 'status',
        header: 'Status',
        sortField: 'status',
        cell: (camera) => <CameraStatusBadge status={camera.status} />,
      },
      {
        id: 'health',
        header: 'Last health check',
        cell: (camera) => <LastHealthCheck camera={camera} prefix={null} />,
      },
      ...(canManage
        ? [
            {
              id: 'host',
              header: 'Host',
              className: 'hidden xl:table-cell',
              cell: (camera: Camera) =>
                camera.connection ? (
                  <span className="font-mono text-xs">
                    {camera.connection.host}:{camera.connection.port}
                  </span>
                ) : (
                  <span className="text-muted">—</span>
                ),
            },
          ]
        : []),
      {
        id: 'created',
        header: 'Added',
        sortField: 'createdAt',
        className: 'hidden xl:table-cell',
        cell: (camera) => orgTime.date(camera.createdAt),
      },
      ...(canManage
        ? [
            {
              id: 'actions',
              header: <span className="sr-only">Actions</span>,
              align: 'right' as const,
              cell: (camera: Camera) =>
                camera.canManage ? (
                  <IconButton
                    label={`Edit ${camera.name}`}
                    icon={<Pencil />}
                    size="sm"
                    onClick={() => setDrawer({ open: true, camera })}
                  />
                ) : null,
            },
          ]
        : []),
    ],
    [canManage, orgTime],
  );

  return (
    <>
      <PageHeader
        title="Cameras"
        description="Cameras you are allowed to see, their status and their latest health check."
        actions={
          <>
            {canViewLive && (
              <ButtonLink to="/live-monitoring" variant="secondary" leftIcon={<MonitorPlay />}>
                Live monitoring
              </ButtonLink>
            )}
            <Can permission="cameras:manage">
              <Button leftIcon={<Plus />} onClick={() => setDrawer({ open: true })}>
                Register camera
              </Button>
            </Can>
          </>
        }
      />

      <CameraPrivacyNotice className="mb-5" />

      <Card>
        <FilterBar label="Filter cameras" hasActiveFilters={list.hasActiveFilters} onReset={list.reset}>
          <SearchInput
            label="Search"
            placeholder="Name or location"
            value={list.params.q}
            onChange={list.setSearch}
          />
          <FilterField label="Status">
            {({ id }) => (
              <Select
                id={id}
                value={list.params.filters.status}
                onValueChange={(value) => list.setFilter('status', value)}
                options={CAMERA_STATUS_OPTIONS}
              />
            )}
          </FilterField>
          <FilterField label="Site">
            {({ id }) => (
              <Select
                id={id}
                value={list.params.filters.siteId}
                onValueChange={(value) => list.setFilter('siteId', value)}
                options={[{ value: '', label: 'All sites' }, ...sites.options]}
              />
            )}
          </FilterField>
        </FilterBar>

        <DataTable
          caption="Cameras"
          columns={columns}
          rows={list.rows}
          rowKey={(camera) => camera.id}
          isLoading={list.isInitialLoading}
          isFetching={list.isRefreshing}
          error={list.query.error}
          onRetry={() => void list.query.refetch()}
          sort={list.params.sort}
          onSortChange={list.setSort}
          empty={
            list.hasActiveFilters ? (
              <EmptyState
                compact
                title="No cameras match these filters"
                description="Try a different search or clear the filters."
                action={
                  <Button variant="secondary" size="sm" onClick={list.reset}>
                    Clear filters
                  </Button>
                }
              />
            ) : (
              <EmptyState
                icon={<Cctv />}
                title="No cameras yet"
                description={
                  canManage
                    ? 'Register your first camera to monitor its health and watch it live.'
                    : 'No cameras have been assigned to you. Ask an administrator if you expected to see some.'
                }
                action={
                  canManage ? (
                    <Button leftIcon={<Plus />} onClick={() => setDrawer({ open: true })}>
                      Register camera
                    </Button>
                  ) : undefined
                }
              />
            )
          }
        />
        <Pagination
          label="Cameras"
          meta={list.meta}
          onPageChange={list.setPage}
          onPageSizeChange={list.setPageSize}
        />
      </Card>

      {canManage && (
        <CameraFormDrawer
          open={drawer.open}
          camera={drawer.camera}
          onOpenChange={(open) => setDrawer((current) => ({ ...current, open }))}
        />
      )}
    </>
  );
}

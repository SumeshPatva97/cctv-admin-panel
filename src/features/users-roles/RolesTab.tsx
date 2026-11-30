import { useMemo } from 'react';
import { Lock, Plus, ShieldCheck } from 'lucide-react';
import { Link } from 'react-router';
import {
  ButtonLink,
  Card,
  DataTable,
  EmptyState,
  Pagination,
  SearchInput,
  FilterBar,
  StatusBadge,
  type Column,
} from '@/components/ui';
import { useListQuery } from '@/hooks/useListQuery';
import { qk } from '@/services/query/queryKeys';
import { Can } from '@/state/auth';
import type { Role } from '@/types/api';
import { dataScopeLabel } from './permissionGroups';

export function RolesTab() {
  const list = useListQuery<Role>({ keys: qk.roles, path: '/roles', defaultPageSize: 50 });

  const columns = useMemo<Column<Role>[]>(
    () => [
      {
        id: 'name',
        header: 'Role',
        rowHeader: true,
        cell: (role) => (
          <div className="min-w-0">
            <Link to={`/users-roles/roles/${role.id}`} className="font-medium text-primary hover:underline">
              {role.name}
            </Link>
            {role.description && (
              <p className="max-w-md truncate text-xs font-normal text-muted">{role.description}</p>
            )}
          </div>
        ),
      },
      {
        id: 'type',
        header: 'Type',
        cell: (role) =>
          role.isSystem ? (
            <StatusBadge tone="neutral" icon={<Lock />}>
              System
            </StatusBadge>
          ) : (
            <StatusBadge tone="info">Custom</StatusBadge>
          ),
      },
      {
        id: 'scope',
        header: 'Data scope',
        className: 'hidden sm:table-cell',
        cell: (role) => dataScopeLabel(role.dataScope),
      },
      {
        id: 'privileged',
        header: 'Privileged',
        className: 'hidden md:table-cell',
        cell: (role) =>
          role.isPrivileged ? (
            <StatusBadge tone="warning">Privileged</StatusBadge>
          ) : (
            <span className="text-muted">No</span>
          ),
      },
      {
        id: 'permissions',
        header: 'Permissions',
        align: 'right',
        className: 'hidden sm:table-cell',
        cell: (role) => <span className="tabular-nums">{role.permissions.length}</span>,
      },
      {
        id: 'users',
        header: 'Users',
        align: 'right',
        cell: (role) => <span className="tabular-nums">{role.userCount}</span>,
      },
    ],
    [],
  );

  return (
    <>
      <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
        <p className="max-w-2xl text-sm text-muted">
          A role is a set of permissions plus a data scope. System roles are fixed; create a custom role when
          none of them fits.
        </p>
        <Can permission="roles:manage">
          <ButtonLink to="/users-roles/roles/new" leftIcon={<Plus />}>
            Create role
          </ButtonLink>
        </Can>
      </div>

      <Card>
        <FilterBar label="Filter roles" hasActiveFilters={list.hasActiveFilters} onReset={list.reset}>
          <SearchInput
            label="Search"
            placeholder="Role name"
            value={list.params.q}
            onChange={list.setSearch}
          />
        </FilterBar>
        <DataTable
          caption="Roles"
          columns={columns}
          rows={list.rows}
          rowKey={(role) => role.id}
          isLoading={list.isInitialLoading}
          isFetching={list.isRefreshing}
          error={list.query.error}
          onRetry={() => void list.query.refetch()}
          empty={
            <EmptyState
              compact
              icon={<ShieldCheck />}
              title={list.hasActiveFilters ? 'No roles match this search' : 'No roles found'}
            />
          }
        />
        <Pagination label="Roles" meta={list.meta} onPageChange={list.setPage} />
      </Card>
    </>
  );
}

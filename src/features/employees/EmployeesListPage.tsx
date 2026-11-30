import { useMemo, useState } from 'react';
import { Pencil, Plus, Users } from 'lucide-react';
import { Link } from 'react-router';
import {
  Button,
  Card,
  DataTable,
  EmptyState,
  EntityStatusBadge,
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
import { useDepartmentOptions, useSiteOptions } from '@/hooks/usePickerOptions';
import { qk } from '@/services/query/queryKeys';
import { Can, useOrgTime, usePermissions } from '@/state/auth';
import type { Employee } from '@/types/api';
import { EmployeeFormDrawer } from './EmployeeFormDrawer';

const STATUS_OPTIONS = [
  { value: '', label: 'All statuses' },
  { value: 'ACTIVE', label: 'Active' },
  { value: 'INACTIVE', label: 'Inactive' },
  { value: 'TERMINATED', label: 'Terminated' },
];

type Filter = 'status' | 'departmentId' | 'siteId';

export function EmployeesListPage() {
  const { can } = usePermissions();
  const orgTime = useOrgTime();
  const canManage = can('employees:manage');
  const canReadDepartments = can('departments:read');

  const list = useListQuery<Employee, Filter>({
    keys: qk.employees,
    path: '/employees',
    filters: ['status', 'departmentId', 'siteId'],
    defaultSort: 'employeeCode:asc',
  });
  const departments = useDepartmentOptions({ enabled: canReadDepartments });
  const sites = useSiteOptions();

  const [drawer, setDrawer] = useState<{ open: boolean; employee?: Employee }>({ open: false });

  const columns = useMemo<Column<Employee>[]>(
    () => [
      {
        id: 'code',
        header: 'Code',
        sortField: 'employeeCode',
        cell: (employee) => <span className="font-mono text-xs">{employee.employeeCode}</span>,
      },
      {
        id: 'name',
        header: 'Name',
        sortField: 'lastName',
        rowHeader: true,
        cell: (employee) => (
          <div className="min-w-0">
            <Link to={`/employees/${employee.id}`} className="font-medium text-primary hover:underline">
              {employee.firstName} {employee.lastName}
            </Link>
            {employee.jobTitle && <p className="text-xs font-normal text-muted">{employee.jobTitle}</p>}
          </div>
        ),
      },
      { id: 'department', header: 'Department', cell: (employee) => employee.department?.name ?? '—' },
      {
        id: 'site',
        header: 'Site',
        className: 'hidden md:table-cell',
        cell: (employee) => employee.site?.name ?? '—',
      },
      {
        id: 'shift',
        header: 'Current shift',
        className: 'hidden lg:table-cell',
        cell: (employee) =>
          employee.currentShift ? (
            <span>
              {employee.currentShift.name}{' '}
              <span className="text-xs text-muted">
                {employee.currentShift.startLocalTime}–{employee.currentShift.endLocalTime}
              </span>
            </span>
          ) : (
            <span className="text-muted">Not assigned</span>
          ),
      },
      { id: 'status', header: 'Status', cell: (employee) => <EntityStatusBadge status={employee.status} /> },
      {
        id: 'created',
        header: 'Added',
        sortField: 'createdAt',
        className: 'hidden xl:table-cell',
        cell: (employee) => orgTime.date(employee.createdAt),
      },
      ...(canManage
        ? [
            {
              id: 'actions',
              header: <span className="sr-only">Actions</span>,
              align: 'right' as const,
              cell: (employee: Employee) => (
                <IconButton
                  label={`Edit ${employee.firstName} ${employee.lastName}`}
                  icon={<Pencil />}
                  size="sm"
                  onClick={() => setDrawer({ open: true, employee })}
                />
              ),
            },
          ]
        : []),
    ],
    [canManage, orgTime],
  );

  return (
    <>
      <PageHeader
        title="Employees"
        description="Everyone in your scope: their department, site, shift and status."
        actions={
          <Can permission="employees:manage">
            <Button leftIcon={<Plus />} onClick={() => setDrawer({ open: true })}>
              Add employee
            </Button>
          </Can>
        }
      />

      <Card>
        <FilterBar label="Filter employees" hasActiveFilters={list.hasActiveFilters} onReset={list.reset}>
          <SearchInput
            label="Search"
            placeholder="Name, code or email"
            value={list.params.q}
            onChange={list.setSearch}
          />
          <FilterField label="Status">
            {({ id }) => (
              <Select
                id={id}
                value={list.params.filters.status}
                onValueChange={(value) => list.setFilter('status', value)}
                options={STATUS_OPTIONS}
              />
            )}
          </FilterField>
          {canReadDepartments && (
            <FilterField label="Department">
              {({ id }) => (
                <Select
                  id={id}
                  value={list.params.filters.departmentId}
                  onValueChange={(value) => list.setFilter('departmentId', value)}
                  options={[{ value: '', label: 'All departments' }, ...departments.options]}
                />
              )}
            </FilterField>
          )}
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
          caption="Employees"
          columns={columns}
          rows={list.rows}
          rowKey={(employee) => employee.id}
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
                title="No employees match these filters"
                description="Try a different search or clear the filters."
                action={
                  <Button variant="secondary" size="sm" onClick={list.reset}>
                    Clear filters
                  </Button>
                }
              />
            ) : (
              <EmptyState
                icon={<Users />}
                title="No employees yet"
                description={
                  canManage
                    ? 'Add your first employee to start assigning shifts and recording attendance.'
                    : 'There are no employees in your scope yet.'
                }
                action={
                  canManage ? (
                    <Button leftIcon={<Plus />} onClick={() => setDrawer({ open: true })}>
                      Add employee
                    </Button>
                  ) : undefined
                }
              />
            )
          }
        />
        <Pagination
          label="Employees"
          meta={list.meta}
          onPageChange={list.setPage}
          onPageSizeChange={list.setPageSize}
        />
      </Card>

      {canManage && (
        <EmployeeFormDrawer
          open={drawer.open}
          employee={drawer.employee}
          onOpenChange={(open) => setDrawer((current) => ({ ...current, open }))}
        />
      )}
    </>
  );
}

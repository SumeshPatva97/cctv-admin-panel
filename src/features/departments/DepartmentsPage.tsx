import { useEffect, useId, useMemo, useState } from 'react';
import { zodResolver } from '@hookform/resolvers/zod';
import { Archive, ArchiveRestore, Building2, MoreHorizontal, Pencil, Plus } from 'lucide-react';
import { Controller, useForm } from 'react-hook-form';
import { Link } from 'react-router';
import { z } from 'zod';
import {
  Button,
  Card,
  ConfirmDialog,
  DataTable,
  DropdownMenu,
  DropdownMenuItem,
  EmptyState,
  EntityStatusBadge,
  FilterBar,
  FilterField,
  FormError,
  FormField,
  IconButton,
  Input,
  Modal,
  PageHeader,
  Pagination,
  SearchInput,
  Select,
  Textarea,
  type Column,
} from '@/components/ui';
import { useApiMutation } from '@/hooks/useApiMutation';
import { useListQuery } from '@/hooks/useListQuery';
import { useEmployeeOptions, useSiteOptions } from '@/hooks/usePickerOptions';
import { getErrorMessage } from '@/services/api';
import { qk } from '@/services/query/queryKeys';
import { Can, usePermissions } from '@/state/auth';
import type { Department } from '@/types/api';
import { departmentsApi } from './api';

const schema = z.object({
  name: z
    .string()
    .trim()
    .min(2, 'Enter a name of at least 2 characters')
    .max(120, 'Use at most 120 characters'),
  description: z.string().trim().max(500, 'Use at most 500 characters'),
  siteId: z.string(),
  managerEmployeeId: z.string(),
});
type FormValues = z.infer<typeof schema>;

const EMPTY: FormValues = { name: '', description: '', siteId: '', managerEmployeeId: '' };

const toForm = (department: Department): FormValues => ({
  name: department.name,
  description: department.description ?? '',
  siteId: department.siteId ?? '',
  managerEmployeeId: department.managerEmployeeId ?? '',
});

const STATUS_OPTIONS = [
  { value: '', label: 'All statuses' },
  { value: 'ACTIVE', label: 'Active' },
  { value: 'ARCHIVED', label: 'Archived' },
];

function DepartmentFormModal({
  open,
  onOpenChange,
  department,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  department?: Department;
}) {
  const formId = useId();
  const { can } = usePermissions();
  const form = useForm<FormValues>({
    resolver: zodResolver(schema),
    defaultValues: department ? toForm(department) : EMPTY,
  });
  const { reset } = form;

  useEffect(() => {
    if (open) reset(department ? toForm(department) : EMPTY);
  }, [open, department, reset]);

  const sites = useSiteOptions({ enabled: open });
  const canPickManager = can('employees:read');
  const employees = useEmployeeOptions({ enabled: open && canPickManager, status: 'ACTIVE' });

  const save = useApiMutation({
    mutationFn: (values: FormValues) =>
      department
        ? departmentsApi.update(department.id, {
            name: values.name,
            description: values.description || null,
            siteId: values.siteId || null,
            managerEmployeeId: values.managerEmployeeId || null,
          })
        : departmentsApi.create({
            name: values.name,
            description: values.description || undefined,
            siteId: values.siteId || undefined,
            managerEmployeeId: values.managerEmployeeId || undefined,
          }),
    successMessage: (saved) => `${saved.name} ${department ? 'updated' : 'created'}`,
    invalidate: [qk.departments.all, qk.employees.all],
    form,
    onSuccess: () => onOpenChange(false),
  });

  const errors = form.formState.errors;
  // Keep the current manager selectable even if they are not in the first page of options.
  const managerOptions = useMemo(() => {
    const options = [...employees.options];
    if (department?.manager && !options.some((option) => option.value === department.manager?.id)) {
      options.unshift({
        value: department.manager.id,
        label: `${department.manager.firstName} ${department.manager.lastName}`,
      });
    }
    return options;
  }, [employees.options, department]);

  return (
    <Modal
      open={open}
      onOpenChange={onOpenChange}
      dismissible={!save.isPending}
      title={department ? 'Edit department' : 'Add department'}
      description="Departments group employees. A department manager can review the attendance of everyone in it."
      footer={
        <>
          <Button variant="secondary" onClick={() => onOpenChange(false)} disabled={save.isPending}>
            Cancel
          </Button>
          <Button type="submit" form={formId} loading={save.isPending}>
            {department ? 'Save changes' : 'Add department'}
          </Button>
        </>
      }
    >
      <form
        id={formId}
        noValidate
        className="flex flex-col gap-4"
        onSubmit={(event) => void form.handleSubmit((values) => save.mutate(values))(event)}
      >
        <FormError>{errors.root?.server?.message}</FormError>
        <FormField label="Name" error={errors.name?.message} required>
          <Input autoComplete="off" {...form.register('name')} />
        </FormField>
        <FormField label="Description" error={errors.description?.message}>
          <Textarea rows={3} {...form.register('description')} />
        </FormField>
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
          <FormField label="Site" error={errors.siteId?.message}>
            <Controller
              control={form.control}
              name="siteId"
              render={({ field }) => (
                <Select
                  value={field.value}
                  onValueChange={field.onChange}
                  onBlur={field.onBlur}
                  options={[{ value: '', label: 'All sites' }, ...sites.options]}
                  disabled={sites.isLoading}
                />
              )}
            />
          </FormField>
          {canPickManager && (
            <FormField label="Manager" error={errors.managerEmployeeId?.message}>
              <Controller
                control={form.control}
                name="managerEmployeeId"
                render={({ field }) => (
                  <Select
                    value={field.value}
                    onValueChange={field.onChange}
                    onBlur={field.onBlur}
                    options={[{ value: '', label: 'None' }, ...managerOptions]}
                    disabled={employees.isLoading}
                  />
                )}
              />
            </FormField>
          )}
        </div>
      </form>
    </Modal>
  );
}

export function DepartmentsPage() {
  const { can } = usePermissions();
  const canManage = can('departments:manage');
  const canSeeEmployees = can('employees:read');

  const list = useListQuery<Department, 'status' | 'siteId'>({
    keys: qk.departments,
    path: '/departments',
    filters: ['status', 'siteId'],
    defaultFilters: { status: 'ACTIVE' },
  });
  const sites = useSiteOptions();
  const siteName = useMemo(() => new Map(sites.items.map((site) => [site.id, site.name])), [sites.items]);

  const [form, setForm] = useState<{ open: boolean; department?: Department }>({ open: false });
  const [archiving, setArchiving] = useState<Department | null>(null);
  const [archiveError, setArchiveError] = useState<string | null>(null);

  const archive = useApiMutation({
    mutationFn: (department: Department) => departmentsApi.archive(department.id),
    successMessage: (_data, department) => `${department.name} archived`,
    errorMessage: false,
    invalidate: [qk.departments.all, qk.employees.all],
    onSuccess: () => setArchiving(null),
    // 409 CONFLICT: active employees remain — keep the dialog open and explain.
    onError: (error) => setArchiveError(getErrorMessage(error)),
  });

  // `PATCH status: "ACTIVE"` restores an archived department (contract §9a).
  const restore = useApiMutation({
    mutationFn: (department: Department) => departmentsApi.update(department.id, { status: 'ACTIVE' }),
    successMessage: (saved) => `${saved.name} restored`,
    errorMessage: 'Could not restore the department',
    invalidate: [qk.departments.all, qk.employees.all],
  });
  const restoreDepartment = restore.mutate;

  const columns = useMemo<Column<Department>[]>(
    () => [
      {
        id: 'name',
        header: 'Department',
        rowHeader: true,
        cell: (department) => (
          <div className="min-w-0">
            <span>{department.name}</span>
            {department.description && (
              <p className="max-w-md truncate text-xs font-normal text-muted">{department.description}</p>
            )}
          </div>
        ),
      },
      {
        id: 'site',
        header: 'Site',
        className: 'hidden sm:table-cell',
        cell: (department) => (department.siteId ? (siteName.get(department.siteId) ?? '—') : 'All sites'),
      },
      {
        id: 'manager',
        header: 'Manager',
        className: 'hidden md:table-cell',
        cell: (department) =>
          department.manager ? (
            canSeeEmployees ? (
              <Link to={`/employees/${department.manager.id}`} className="text-primary hover:underline">
                {department.manager.firstName} {department.manager.lastName}
              </Link>
            ) : (
              `${department.manager.firstName} ${department.manager.lastName}`
            )
          ) : (
            <span className="text-muted">Not set</span>
          ),
      },
      {
        id: 'employees',
        header: 'Active employees',
        align: 'right',
        cell: (department) =>
          canSeeEmployees && department.employeeCount > 0 ? (
            <Link
              to={`/employees?departmentId=${department.id}&status=ACTIVE`}
              className="text-primary tabular-nums hover:underline"
              aria-label={`${department.employeeCount} active employees in ${department.name}`}
            >
              {department.employeeCount}
            </Link>
          ) : (
            <span className="tabular-nums">{department.employeeCount}</span>
          ),
      },
      {
        id: 'status',
        header: 'Status',
        cell: (department) => <EntityStatusBadge status={department.status} />,
      },
      ...(canManage
        ? [
            {
              id: 'actions',
              header: <span className="sr-only">Actions</span>,
              align: 'right' as const,
              cell: (department: Department) => (
                <DropdownMenu
                  trigger={
                    <IconButton
                      label={`Actions for ${department.name}`}
                      icon={<MoreHorizontal />}
                      size="sm"
                      tooltip={false}
                    />
                  }
                >
                  <DropdownMenuItem icon={<Pencil />} onSelect={() => setForm({ open: true, department })}>
                    Edit
                  </DropdownMenuItem>
                  {department.status === 'ACTIVE' ? (
                    <DropdownMenuItem
                      icon={<Archive />}
                      tone="danger"
                      onSelect={() => {
                        setArchiveError(null);
                        setArchiving(department);
                      }}
                    >
                      Archive
                    </DropdownMenuItem>
                  ) : (
                    <DropdownMenuItem icon={<ArchiveRestore />} onSelect={() => restoreDepartment(department)}>
                      Restore
                    </DropdownMenuItem>
                  )}
                </DropdownMenu>
              ),
            },
          ]
        : []),
    ],
    [canManage, canSeeEmployees, siteName, restoreDepartment],
  );

  return (
    <>
      <PageHeader
        title="Departments"
        description="Organize employees into departments and choose who manages each one."
        actions={
          <Can permission="departments:manage">
            <Button leftIcon={<Plus />} onClick={() => setForm({ open: true })}>
              Add department
            </Button>
          </Can>
        }
      />

      <Card>
        <FilterBar label="Filter departments" hasActiveFilters={list.hasActiveFilters} onReset={list.reset}>
          <SearchInput
            label="Search"
            placeholder="Department name"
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
          caption="Departments"
          columns={columns}
          rows={list.rows}
          rowKey={(department) => department.id}
          isLoading={list.isInitialLoading}
          isFetching={list.isRefreshing}
          error={list.query.error}
          onRetry={() => void list.query.refetch()}
          empty={
            list.hasActiveFilters ? (
              <EmptyState
                compact
                title="No departments match these filters"
                action={
                  <Button variant="secondary" size="sm" onClick={list.reset}>
                    Clear filters
                  </Button>
                }
              />
            ) : (
              <EmptyState
                icon={<Building2 />}
                title="No departments yet"
                description={
                  canManage
                    ? 'Create departments to group employees and give managers a team to review.'
                    : 'No departments have been created.'
                }
                action={
                  canManage ? (
                    <Button leftIcon={<Plus />} onClick={() => setForm({ open: true })}>
                      Add department
                    </Button>
                  ) : undefined
                }
              />
            )
          }
        />
        <Pagination
          label="Departments"
          meta={list.meta}
          onPageChange={list.setPage}
          onPageSizeChange={list.setPageSize}
        />
      </Card>

      {canManage && (
        <>
          <DepartmentFormModal
            open={form.open}
            department={form.department}
            onOpenChange={(open) => setForm((current) => ({ ...current, open }))}
          />
          <ConfirmDialog
            open={archiving !== null}
            onOpenChange={(open) => {
              if (!open) setArchiving(null);
            }}
            title="Archive department"
            description={
              archiving
                ? `Archive ${archiving.name}? It will no longer be offered when editing employees. A department that still has active employees cannot be archived.`
                : ''
            }
            confirmLabel="Archive"
            tone="danger"
            loading={archive.isPending}
            error={archiveError}
            onConfirm={() => {
              setArchiveError(null);
              if (archiving) archive.mutate(archiving);
            }}
          />
        </>
      )}
    </>
  );
}

import { useEffect, useId, useMemo, useState } from 'react';
import { zodResolver } from '@hookform/resolvers/zod';
import { Archive, ArchiveRestore, MapPin, MoreHorizontal, Pencil, Plus } from 'lucide-react';
import { Controller, useForm } from 'react-hook-form';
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
  Pagination,
  SearchInput,
  Select,
  Textarea,
  type Column,
} from '@/components/ui';
import { useApiMutation } from '@/hooks/useApiMutation';
import { useListQuery } from '@/hooks/useListQuery';
import { isValidTimeZone, listTimeZones } from '@/lib/datetime';
import { getErrorMessage } from '@/services/api';
import { qk } from '@/services/query/queryKeys';
import { Can, useOrgTime, usePermissions } from '@/state/auth';
import type { Site } from '@/types/api';
import { settingsApi } from './api';

const schema = z.object({
  name: z
    .string()
    .trim()
    .min(2, 'Enter a name of at least 2 characters')
    .max(120, 'Use at most 120 characters'),
  address: z.string().trim().max(300, 'Use at most 300 characters'),
  /** `''` = use the organization timezone. */
  timezone: z.string().refine((value) => value === '' || isValidTimeZone(value), 'Choose a valid timezone'),
});
type FormValues = z.infer<typeof schema>;

const EMPTY: FormValues = { name: '', address: '', timezone: '' };
const toForm = (site: Site): FormValues => ({
  name: site.name,
  address: site.address ?? '',
  timezone: site.timezone ?? '',
});

const STATUS_OPTIONS = [
  { value: '', label: 'All statuses' },
  { value: 'ACTIVE', label: 'Active' },
  { value: 'ARCHIVED', label: 'Archived' },
];

function SiteFormModal({
  open,
  onOpenChange,
  site,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  site?: Site;
}) {
  const formId = useId();
  const orgTime = useOrgTime();
  const form = useForm<FormValues>({
    resolver: zodResolver(schema),
    defaultValues: site ? toForm(site) : EMPTY,
  });
  const { reset } = form;

  useEffect(() => {
    if (open) reset(site ? toForm(site) : EMPTY);
  }, [open, site, reset]);

  const timezoneOptions = useMemo(
    () => [
      { value: '', label: `Same as organization (${orgTime.timezone.replace(/_/g, ' ')})` },
      ...listTimeZones().map((zone) => ({ value: zone, label: zone.replace(/_/g, ' ') })),
    ],
    [orgTime.timezone],
  );

  const save = useApiMutation({
    mutationFn: (values: FormValues) =>
      site
        ? settingsApi.updateSite(site.id, {
            name: values.name,
            address: values.address || null,
            timezone: values.timezone || null,
          })
        : settingsApi.createSite({
            name: values.name,
            address: values.address || undefined,
            timezone: values.timezone || undefined,
          }),
    successMessage: (saved) => `${saved.name} ${site ? 'updated' : 'created'}`,
    invalidate: [qk.sites.all],
    form,
    onSuccess: () => onOpenChange(false),
  });

  const errors = form.formState.errors;

  return (
    <Modal
      open={open}
      onOpenChange={onOpenChange}
      dismissible={!save.isPending}
      title={site ? 'Edit site' : 'Add site'}
      description="A site is a physical location. Employees, departments, cameras and role grants can be tied to one."
      footer={
        <>
          <Button variant="secondary" onClick={() => onOpenChange(false)} disabled={save.isPending}>
            Cancel
          </Button>
          <Button type="submit" form={formId} loading={save.isPending}>
            {site ? 'Save changes' : 'Add site'}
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
        <FormField label="Address" error={errors.address?.message}>
          <Textarea rows={2} autoComplete="off" {...form.register('address')} />
        </FormField>
        <FormField
          label="Timezone"
          description="Decides the work date of attendance recorded at this site."
          error={errors.timezone?.message}
        >
          <Controller
            control={form.control}
            name="timezone"
            render={({ field }) => (
              <Select
                value={field.value}
                onValueChange={field.onChange}
                onBlur={field.onBlur}
                options={timezoneOptions}
              />
            )}
          />
        </FormField>
      </form>
    </Modal>
  );
}

export function SitesTab() {
  const { can } = usePermissions();
  const canManage = can('sites:manage');

  const list = useListQuery<Site, 'status'>({ keys: qk.sites, path: '/sites', filters: ['status'] });
  const [form, setForm] = useState<{ open: boolean; site?: Site }>({ open: false });
  const [statusChange, setStatusChange] = useState<{ site: Site; status: Site['status'] } | null>(null);
  const [statusError, setStatusError] = useState<string | null>(null);

  const changeStatus = useApiMutation({
    mutationFn: ({ site, status }: { site: Site; status: Site['status'] }) =>
      settingsApi.updateSite(site.id, { status }),
    successMessage: (saved) => `${saved.name} ${saved.status === 'ARCHIVED' ? 'archived' : 'restored'}`,
    errorMessage: false,
    invalidate: [qk.sites.all],
    onSuccess: () => setStatusChange(null),
    onError: (error) => setStatusError(getErrorMessage(error)),
  });

  const columns = useMemo<Column<Site>[]>(
    () => [
      { id: 'name', header: 'Site', rowHeader: true, cell: (site) => site.name },
      {
        id: 'address',
        header: 'Address',
        className: 'hidden sm:table-cell',
        cell: (site) => site.address ?? <span className="text-muted">—</span>,
      },
      {
        id: 'timezone',
        header: 'Timezone',
        className: 'hidden md:table-cell',
        cell: (site) =>
          site.timezone?.replace(/_/g, ' ') ?? <span className="text-muted">Organization default</span>,
      },
      { id: 'status', header: 'Status', cell: (site) => <EntityStatusBadge status={site.status} /> },
      ...(canManage
        ? [
            {
              id: 'actions',
              header: <span className="sr-only">Actions</span>,
              align: 'right' as const,
              cell: (site: Site) => (
                <DropdownMenu
                  trigger={
                    <IconButton
                      label={`Actions for ${site.name}`}
                      icon={<MoreHorizontal />}
                      size="sm"
                      tooltip={false}
                    />
                  }
                >
                  <DropdownMenuItem icon={<Pencil />} onSelect={() => setForm({ open: true, site })}>
                    Edit
                  </DropdownMenuItem>
                  {site.status === 'ACTIVE' ? (
                    <DropdownMenuItem
                      icon={<Archive />}
                      tone="danger"
                      onSelect={() => {
                        setStatusError(null);
                        setStatusChange({ site, status: 'ARCHIVED' });
                      }}
                    >
                      Archive
                    </DropdownMenuItem>
                  ) : (
                    <DropdownMenuItem
                      icon={<ArchiveRestore />}
                      onSelect={() => {
                        setStatusError(null);
                        setStatusChange({ site, status: 'ACTIVE' });
                      }}
                    >
                      Restore
                    </DropdownMenuItem>
                  )}
                </DropdownMenu>
              ),
            },
          ]
        : []),
    ],
    [canManage],
  );

  const archivingSite = statusChange?.status === 'ARCHIVED';

  return (
    <>
      <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
        <p className="text-sm text-muted">Locations where your employees work and cameras are installed.</p>
        <Can permission="sites:manage">
          <Button leftIcon={<Plus />} onClick={() => setForm({ open: true })}>
            Add site
          </Button>
        </Can>
      </div>

      <Card>
        <FilterBar label="Filter sites" hasActiveFilters={list.hasActiveFilters} onReset={list.reset}>
          <SearchInput
            label="Search"
            placeholder="Site name or address"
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
        </FilterBar>
        <DataTable
          caption="Sites"
          columns={columns}
          rows={list.rows}
          rowKey={(site) => site.id}
          isLoading={list.isInitialLoading}
          isFetching={list.isRefreshing}
          error={list.query.error}
          onRetry={() => void list.query.refetch()}
          empty={
            list.hasActiveFilters ? (
              <EmptyState
                compact
                title="No sites match these filters"
                action={
                  <Button variant="secondary" size="sm" onClick={list.reset}>
                    Clear filters
                  </Button>
                }
              />
            ) : (
              <EmptyState
                icon={<MapPin />}
                title="No sites yet"
                description={
                  canManage
                    ? 'Add your first site so employees and cameras can be assigned to it.'
                    : 'No sites have been created.'
                }
                action={
                  canManage ? (
                    <Button leftIcon={<Plus />} onClick={() => setForm({ open: true })}>
                      Add site
                    </Button>
                  ) : undefined
                }
              />
            )
          }
        />
        <Pagination
          label="Sites"
          meta={list.meta}
          onPageChange={list.setPage}
          onPageSizeChange={list.setPageSize}
        />
      </Card>

      {canManage && (
        <>
          <SiteFormModal
            open={form.open}
            site={form.site}
            onOpenChange={(open) => setForm((current) => ({ ...current, open }))}
          />
          <ConfirmDialog
            open={statusChange !== null}
            onOpenChange={(open) => {
              if (!open) setStatusChange(null);
            }}
            title={archivingSite ? 'Archive site' : 'Restore site'}
            description={
              statusChange
                ? archivingSite
                  ? `Archive ${statusChange.site.name}? It will no longer be offered for new employees, departments or cameras. Existing records keep their history.`
                  : `Restore ${statusChange.site.name}? It becomes available again for employees, departments and cameras.`
                : ''
            }
            confirmLabel={archivingSite ? 'Archive' : 'Restore'}
            tone={archivingSite ? 'danger' : 'primary'}
            loading={changeStatus.isPending}
            error={statusError}
            onConfirm={() => {
              setStatusError(null);
              if (statusChange) changeStatus.mutate(statusChange);
            }}
          />
        </>
      )}
    </>
  );
}

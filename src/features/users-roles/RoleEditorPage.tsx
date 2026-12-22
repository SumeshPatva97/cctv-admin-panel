import { useEffect, useMemo, useState } from 'react';
import { zodResolver } from '@hookform/resolvers/zod';
import { Lock, Trash2 } from 'lucide-react';
import { Controller, useForm, useWatch } from 'react-hook-form';
import { useNavigate, useParams } from 'react-router';
import { z } from 'zod';
import {
  Button,
  ButtonLink,
  Card,
  CardBody,
  CardHeader,
  Checkbox,
  ConfirmDialog,
  ErrorState,
  FormError,
  FormField,
  Input,
  LoadingSkeleton,
  Select,
  StatusBadge,
  Switch,
  Textarea,
} from '@/components/ui';
import { useApiMutation } from '@/hooks/useApiMutation';
import { useDocumentTitle } from '@/hooks/useDocumentTitle';
import { NotFoundPage } from '@/routes/pages/NotFoundPage';
import { getErrorMessage, isApiError } from '@/services/api';
import { qk } from '@/services/query/queryKeys';
import { useAuth, usePermissions } from '@/state/auth';
import type { Permission, PermissionKey, Role } from '@/types/api';
import { rolesApi, usePermissionCatalog, useRole } from './api';
import { DATA_SCOPE_OPTIONS, buildPermissionMatrix, type MatrixCell } from './permissionGroups';

const schema = z.object({
  name: z
    .string()
    .trim()
    .min(2, 'Enter a name of at least 2 characters')
    .max(80, 'Use at most 80 characters'),
  description: z.string().trim().max(300, 'Use at most 300 characters'),
  dataScope: z.enum(['ORGANIZATION', 'TEAM', 'SELF']),
  isPrivileged: z.boolean(),
  permissions: z.array(z.string()).min(1, 'Select at least one permission'),
});
type FormValues = z.infer<typeof schema>;

const EMPTY: FormValues = {
  name: '',
  description: '',
  dataScope: 'ORGANIZATION',
  isPrivileged: false,
  permissions: [],
};

const toForm = (role: Role): FormValues => ({
  name: role.name,
  description: role.description ?? '',
  dataScope: role.dataScope,
  isPrivileged: role.isPrivileged,
  permissions: [...role.permissions],
});

function PermissionMatrix({
  catalog,
  selected,
  onChange,
  readOnly,
}: {
  catalog: readonly Permission[];
  selected: readonly string[];
  onChange: (next: string[]) => void;
  readOnly: boolean;
}) {
  const rows = useMemo(() => buildPermissionMatrix(catalog), [catalog]);
  const chosen = new Set(selected);
  // Keep the catalog's order so saved roles are stable and diffs are readable.
  const commit = (next: Set<string>) =>
    onChange(catalog.map((permission) => permission.key).filter((key) => next.has(key)));

  const toggle = (key: string, checked: boolean) => {
    const next = new Set(chosen);
    if (checked) next.add(key);
    else next.delete(key);
    commit(next);
  };

  const renderCells = (cells: MatrixCell[], area: string) =>
    cells.length === 0 ? (
      <span className="text-muted" aria-hidden="true">
        —
      </span>
    ) : (
      <div className="flex flex-col gap-2">
        {cells.map((cell) => (
          <Checkbox
            key={cell.key}
            label={cell.label}
            description={cell.description}
            aria-label={`${area}: ${cell.label}`}
            checked={chosen.has(cell.key)}
            disabled={readOnly}
            data-permission={cell.key}
            onChange={(event) => toggle(cell.key, event.target.checked)}
          />
        ))}
      </div>
    );

  return (
    <div className="relative overflow-x-auto">
      <table className="w-full min-w-[640px] border-collapse text-sm">
        <caption className="sr-only">Permissions granted by this role, by area</caption>
        <thead>
          <tr className="border-b border-border bg-surface-muted text-left text-xs font-semibold tracking-wide text-muted uppercase">
            <th scope="col" className="w-40 px-4 py-2.5">
              Area
            </th>
            <th scope="col" className="px-4 py-2.5">
              View
            </th>
            <th scope="col" className="px-4 py-2.5">
              Manage
            </th>
            <th scope="col" className="px-4 py-2.5">
              Additional
            </th>
          </tr>
        </thead>
        <tbody>
          {rows.map((row) => {
            const keys = [...row.cells.view, ...row.cells.manage, ...row.cells.additional].map(
              (cell) => cell.key,
            );
            const allSelected = keys.every((key) => chosen.has(key));
            return (
              <tr key={row.id} className="border-b border-border align-top last:border-b-0">
                <th scope="row" className="px-4 py-3 text-left font-medium text-text">
                  {row.label}
                  {!readOnly && keys.length > 1 && (
                    <button
                      type="button"
                      className="mt-1 block rounded text-xs font-medium text-primary hover:underline"
                      aria-label={`${allSelected ? 'Clear' : 'Select'} all ${row.label} permissions`}
                      onClick={() => {
                        const next = new Set(chosen);
                        for (const key of keys) {
                          if (allSelected) next.delete(key);
                          else next.add(key);
                        }
                        commit(next);
                      }}
                    >
                      {allSelected ? 'Clear all' : 'Select all'}
                    </button>
                  )}
                </th>
                <td className="px-4 py-3">{renderCells(row.cells.view, row.label)}</td>
                <td className="px-4 py-3">{renderCells(row.cells.manage, row.label)}</td>
                <td className="px-4 py-3">{renderCells(row.cells.additional, row.label)}</td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}

function RoleForm({ role, catalog }: { role: Role | null; catalog: readonly Permission[] }) {
  const navigate = useNavigate();
  const { can } = usePermissions();
  const { refreshUser } = useAuth();
  const creating = role === null;
  const readOnly = !can('roles:manage') || role?.isSystem === true;

  const form = useForm<FormValues>({
    resolver: zodResolver(schema),
    defaultValues: role ? toForm(role) : EMPTY,
  });
  const { reset } = form;
  const selected = useWatch({ control: form.control, name: 'permissions' });

  // After a save the cache holds the server's version; show exactly that.
  useEffect(() => {
    if (role) reset(toForm(role));
  }, [role, reset]);

  const [deleteOpen, setDeleteOpen] = useState(false);
  const [deleteError, setDeleteError] = useState<string | null>(null);

  const save = useApiMutation({
    mutationFn: (values: FormValues) => {
      const body = {
        name: values.name,
        description: values.description || null,
        dataScope: values.dataScope,
        isPrivileged: values.isPrivileged,
        // The checkboxes are built from the API's own catalog (GET /permissions).
        permissions: values.permissions as PermissionKey[],
      };
      return role ? rolesApi.update(role.id, body) : rolesApi.create(body);
    },
    successMessage: (saved) => `${saved.name} ${creating ? 'created' : 'saved'}`,
    invalidate: [qk.roles.all, qk.users.all],
    form,
    onSuccess: (saved) => {
      // The signed-in user may hold this role; refresh their permissions.
      void refreshUser();
      if (creating) void navigate(`/users-roles/roles/${saved.id}`, { replace: true });
    },
  });

  const remove = useApiMutation({
    mutationFn: () => rolesApi.remove(role!.id),
    successMessage: () => `${role?.name ?? 'Role'} deleted`,
    errorMessage: false,
    invalidate: [qk.roles.lists()],
    onSuccess: () => void navigate('/users-roles/roles', { replace: true }),
    // 409: system role, or still assigned to users.
    onError: (error) => setDeleteError(getErrorMessage(error)),
  });

  const errors = form.formState.errors;

  return (
    <form
      noValidate
      aria-label={creating ? 'Create role' : `Role ${role.name}`}
      className="flex flex-col gap-5"
      onSubmit={(event) => void form.handleSubmit((values) => save.mutate(values))(event)}
    >
      {role?.isSystem && (
        <div className="flex items-start gap-3 rounded-card border border-border bg-surface-muted px-4 py-3 text-sm text-neutral-text">
          <Lock className="mt-0.5 size-4 shrink-0" aria-hidden="true" />
          <p>
            <span className="font-semibold text-text">System role — read only.</span> Its permissions are
            fixed. To use a different set, create a custom role.
          </p>
        </div>
      )}
      {!role?.isSystem && readOnly && (
        <p className="rounded-card border border-border bg-surface-muted px-4 py-3 text-sm text-neutral-text">
          You can view this role but your own role does not allow changing it.
        </p>
      )}

      <FormError>{errors.root?.server?.message}</FormError>

      <Card>
        <CardHeader title="Details" />
        <CardBody className="grid grid-cols-1 gap-4 md:grid-cols-2">
          <FormField label="Name" error={errors.name?.message} required={!readOnly}>
            <Input autoComplete="off" readOnly={readOnly} {...form.register('name')} />
          </FormField>
          <FormField
            label="Data scope"
            description="Which employees' records the role's permissions apply to."
            error={errors.dataScope?.message}
          >
            <Controller
              control={form.control}
              name="dataScope"
              render={({ field }) => (
                <Select
                  value={field.value}
                  onValueChange={field.onChange}
                  onBlur={field.onBlur}
                  options={DATA_SCOPE_OPTIONS}
                  disabled={readOnly}
                />
              )}
            />
          </FormField>
          <FormField label="Description" error={errors.description?.message} className="md:col-span-2">
            <Textarea rows={2} readOnly={readOnly} {...form.register('description')} />
          </FormField>
          <FormField
            label="Privileged role"
            description="Privileged roles can be required to use two-factor authentication (Settings → Organization)."
            className="md:col-span-2"
          >
            <Controller
              control={form.control}
              name="isPrivileged"
              render={({ field }) => (
                <Switch
                  checked={field.value}
                  onCheckedChange={field.onChange}
                  onBlur={field.onBlur}
                  disabled={readOnly}
                />
              )}
            />
          </FormField>
        </CardBody>
      </Card>

      <Card>
        <CardHeader
          title="Permissions"
          description={`${selected.length} of ${catalog.length} selected. The API enforces these on every request.`}
        />
        <PermissionMatrix
          catalog={catalog}
          selected={selected}
          readOnly={readOnly}
          onChange={(next) =>
            form.setValue('permissions', next, {
              shouldDirty: true,
              shouldValidate: form.formState.isSubmitted,
            })
          }
        />
        {errors.permissions?.message && (
          <p role="alert" className="border-t border-border px-4 py-3 text-sm font-medium text-danger-text">
            {errors.permissions.message}
          </p>
        )}
      </Card>

      {!readOnly && (
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex flex-wrap gap-2">
            <Button type="submit" loading={save.isPending} disabled={!creating && !form.formState.isDirty}>
              {creating ? 'Create role' : 'Save changes'}
            </Button>
            {creating ? (
              <ButtonLink to="/users-roles/roles" variant="secondary">
                Cancel
              </ButtonLink>
            ) : (
              <Button
                variant="secondary"
                disabled={!form.formState.isDirty || save.isPending}
                onClick={() => reset(toForm(role))}
              >
                Discard changes
              </Button>
            )}
          </div>
          {!creating && (
            <Button
              variant="danger-outline"
              leftIcon={<Trash2 />}
              onClick={() => {
                setDeleteError(null);
                setDeleteOpen(true);
              }}
            >
              Delete role
            </Button>
          )}
        </div>
      )}

      {role && !readOnly && (
        <ConfirmDialog
          open={deleteOpen}
          onOpenChange={setDeleteOpen}
          title="Delete role"
          description={`Delete ${role.name}? This cannot be undone. A role that is still assigned to users cannot be deleted.`}
          confirmLabel="Delete role"
          tone="danger"
          loading={remove.isPending}
          error={deleteError}
          onConfirm={() => {
            setDeleteError(null);
            remove.mutate();
          }}
        />
      )}
    </form>
  );
}

/** `/users-roles/roles/new` and `/users-roles/roles/:roleId`. */
export function RoleEditorPage({ mode }: { mode: 'create' | 'edit' }) {
  const { roleId } = useParams();
  const roleQuery = useRole(mode === 'edit' ? roleId : undefined);
  const catalog = usePermissionCatalog();
  const role = mode === 'edit' ? roleQuery.data : null;
  useDocumentTitle(mode === 'create' ? 'Create role' : (role?.name ?? 'Role'));

  const heading = (
    <div className="mb-4 flex flex-wrap items-center gap-x-3 gap-y-1">
      <h2 className="text-lg font-semibold text-text">
        {mode === 'create' ? 'Create role' : (role?.name ?? 'Role')}
      </h2>
      {role &&
        (role.isSystem ? (
          <StatusBadge tone="neutral" icon={<Lock />}>
            System
          </StatusBadge>
        ) : (
          <StatusBadge tone="info">Custom</StatusBadge>
        ))}
      {role && (
        <span className="text-sm text-muted">
          Assigned to {role.userCount} user{role.userCount === 1 ? '' : 's'}
        </span>
      )}
    </div>
  );

  if (mode === 'edit' && isApiError(roleQuery.error) && roleQuery.error.is('NOT_FOUND')) {
    return (
      <NotFoundPage
        title="Role not found"
        description="This role does not exist or has been deleted."
        backTo="/users-roles/roles"
        backLabel="Back to roles"
      />
    );
  }

  const error = (mode === 'edit' ? roleQuery.error : null) ?? catalog.error;
  if (error) {
    return (
      <>
        {heading}
        <Card>
          <ErrorState
            error={error}
            onRetry={() => {
              void roleQuery.refetch();
              void catalog.refetch();
            }}
          />
        </Card>
      </>
    );
  }

  if ((mode === 'edit' && roleQuery.isPending) || !catalog.data || role === undefined) {
    return (
      <>
        {heading}
        <Card className="p-5">
          <LoadingSkeleton lines={8} label="Loading role" />
        </Card>
      </>
    );
  }

  return (
    <>
      {heading}
      <RoleForm key={role?.id ?? 'new'} role={role} catalog={catalog.data} />
    </>
  );
}

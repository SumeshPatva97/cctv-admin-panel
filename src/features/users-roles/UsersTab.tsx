import { useEffect, useId, useMemo, useState } from 'react';
import { zodResolver } from '@hookform/resolvers/zod';
import {
  Ban,
  KeyRound,
  LogOut,
  MoreHorizontal,
  Pencil,
  Plus,
  ShieldOff,
  UserCheck,
  Users,
} from 'lucide-react';
import { useForm } from 'react-hook-form';
import { z } from 'zod';
import {
  Button,
  Card,
  ConfirmDialog,
  DataTable,
  DropdownMenu,
  DropdownMenuItem,
  DropdownMenuSeparator,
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
  StatusBadge,
  type Column,
} from '@/components/ui';
import { useApiMutation } from '@/hooks/useApiMutation';
import { useListQuery } from '@/hooks/useListQuery';
import { useRoleOptions, useSiteOptions } from '@/hooks/usePickerOptions';
import { getErrorMessage } from '@/services/api';
import { qk } from '@/services/query/queryKeys';
import { Can, useCurrentUser, useOrgTime, usePermissions } from '@/state/auth';
import type { User } from '@/types/api';
import { usersApi } from './api';
import { generatePassword } from './password';
import { UserFormDrawer } from './UserFormDrawer';

const STATUS_OPTIONS = [
  { value: '', label: 'All statuses' },
  { value: 'ACTIVE', label: 'Active' },
  { value: 'DISABLED', label: 'Disabled' },
];

type ConfirmAction = 'disable' | 'enable' | 'reset-mfa' | 'revoke-sessions';

const CONFIRM_COPY: Record<
  ConfirmAction,
  {
    title: string;
    confirm: string;
    tone: 'danger' | 'primary';
    describe: (user: User) => string;
    done: (user: User) => string;
  }
> = {
  disable: {
    title: 'Disable user',
    confirm: 'Disable',
    tone: 'danger',
    describe: (user) =>
      `${user.fullName} will be signed out everywhere and will not be able to sign in until the account is enabled again.`,
    done: (user) => `${user.fullName} disabled`,
  },
  enable: {
    title: 'Enable user',
    confirm: 'Enable',
    tone: 'primary',
    describe: (user) => `${user.fullName} will be able to sign in again with their existing password.`,
    done: (user) => `${user.fullName} enabled`,
  },
  'reset-mfa': {
    title: 'Reset two-factor authentication',
    confirm: 'Reset',
    tone: 'danger',
    describe: (user) =>
      `Two-factor authentication will be turned off for ${user.fullName} so they can set it up again, for example after losing their phone. Confirm their identity first.`,
    done: (user) => `Two-factor authentication reset for ${user.fullName}`,
  },
  'revoke-sessions': {
    title: 'Sign out of all devices',
    confirm: 'Sign out everywhere',
    tone: 'danger',
    describe: (user) =>
      `${user.fullName} will be signed out of every browser and device and has to sign in again.`,
    done: (user) => `${user.fullName} signed out everywhere`,
  },
};

const resetSchema = z.object({
  newPassword: z.string().min(10, 'Use at least 10 characters').max(128, 'Use at most 128 characters'),
});
type ResetValues = z.infer<typeof resetSchema>;

function ResetPasswordModal({ user, onClose }: { user: User | null; onClose: () => void }) {
  const formId = useId();
  const form = useForm<ResetValues>({
    resolver: zodResolver(resetSchema),
    defaultValues: { newPassword: '' },
  });
  const { reset } = form;
  const userId = user?.id;
  useEffect(() => {
    if (userId) reset({ newPassword: '' });
  }, [userId, reset]);

  const resetPassword = useApiMutation({
    mutationFn: (values: ResetValues) => usersApi.resetPassword(user!.id, values.newPassword),
    successMessage: () => `Password reset for ${user?.fullName ?? 'user'}`,
    invalidate: [qk.users.all],
    form,
    onSuccess: onClose,
  });

  return (
    <Modal
      open={user !== null}
      onOpenChange={(open) => {
        if (!open) onClose();
      }}
      dismissible={!resetPassword.isPending}
      size="sm"
      title="Reset password"
      description={
        user
          ? `Set a temporary password for ${user.fullName}. They are signed out everywhere and must choose a new password at their next sign-in.`
          : undefined
      }
      footer={
        <>
          <Button variant="secondary" onClick={onClose} disabled={resetPassword.isPending}>
            Cancel
          </Button>
          <Button type="submit" form={formId} loading={resetPassword.isPending}>
            Reset password
          </Button>
        </>
      }
    >
      <form
        id={formId}
        noValidate
        className="flex flex-col gap-4"
        onSubmit={(event) => void form.handleSubmit((values) => resetPassword.mutate(values))(event)}
      >
        <FormError>{form.formState.errors.root?.server?.message}</FormError>
        <FormField
          label="Temporary password"
          description="At least 10 characters. Share it through a secure channel."
          error={form.formState.errors.newPassword?.message}
          required
        >
          <div className="flex gap-2">
            <Input autoComplete="new-password" className="font-mono" {...form.register('newPassword')} />
            <Button
              variant="secondary"
              onClick={() =>
                form.setValue('newPassword', generatePassword(), { shouldValidate: true, shouldDirty: true })
              }
            >
              Generate
            </Button>
          </div>
        </FormField>
      </form>
    </Modal>
  );
}

export function UsersTab() {
  const { can, canAny } = usePermissions();
  const currentUser = useCurrentUser();
  const orgTime = useOrgTime();
  const canManage = can('users:manage');

  const list = useListQuery<User, 'status' | 'roleId'>({
    keys: qk.users,
    path: '/users',
    filters: ['status', 'roleId'],
  });
  const roles = useRoleOptions();
  const sites = useSiteOptions({ enabled: canAny(['sites:read', 'employees:read', 'cameras:read']) });
  const siteName = useMemo(() => new Map(sites.items.map((site) => [site.id, site.name])), [sites.items]);

  const [form, setForm] = useState<{ open: boolean; user?: User }>({ open: false });
  const [resetting, setResetting] = useState<User | null>(null);
  const [confirm, setConfirm] = useState<{ action: ConfirmAction; user: User } | null>(null);
  const [confirmError, setConfirmError] = useState<string | null>(null);

  const runAction = useApiMutation({
    mutationFn: async ({ action, user }: { action: ConfirmAction; user: User }) => {
      if (action === 'disable') await usersApi.update(user.id, { status: 'DISABLED' });
      else if (action === 'enable') await usersApi.update(user.id, { status: 'ACTIVE' });
      else if (action === 'reset-mfa') await usersApi.resetMfa(user.id);
      else await usersApi.revokeSessions(user.id);
    },
    successMessage: (_data, { action, user }) => CONFIRM_COPY[action].done(user),
    errorMessage: false,
    invalidate: [qk.users.all, qk.employees.all],
    onSuccess: () => setConfirm(null),
    onError: (error) => setConfirmError(getErrorMessage(error)),
  });

  const ask = (action: ConfirmAction, user: User) => {
    setConfirmError(null);
    setConfirm({ action, user });
  };

  const columns = useMemo<Column<User>[]>(
    () => [
      {
        id: 'user',
        header: 'User',
        rowHeader: true,
        cell: (user) => (
          <div className="min-w-0">
            <span>
              {user.fullName}
              {user.id === currentUser.id && (
                <span className="ml-1.5 text-xs font-normal text-muted">(you)</span>
              )}
            </span>
            <p className="text-xs font-normal text-muted">{user.email}</p>
          </div>
        ),
      },
      {
        id: 'roles',
        header: 'Roles',
        cell: (user) =>
          user.roles.length === 0 ? (
            <span className="text-muted">None</span>
          ) : (
            <ul className="flex max-w-xs flex-wrap gap-1">
              {user.roles.map((role) => (
                <li
                  key={`${role.id}-${role.siteId ?? 'org'}`}
                  className="rounded-full bg-primary-soft px-2 py-0.5 text-xs font-medium text-info-text"
                >
                  {role.name}
                  {role.siteId && (
                    <span className="font-normal"> · {siteName.get(role.siteId) ?? 'one site'}</span>
                  )}
                </li>
              ))}
            </ul>
          ),
      },
      {
        id: 'employee',
        header: 'Employee',
        className: 'hidden lg:table-cell',
        cell: (user) =>
          user.employee ? (
            <span>
              {user.employee.firstName} {user.employee.lastName}{' '}
              <span className="font-mono text-xs text-muted">{user.employee.employeeCode}</span>
            </span>
          ) : (
            <span className="text-muted">Not linked</span>
          ),
      },
      {
        id: 'mfa',
        header: 'Two-factor',
        className: 'hidden md:table-cell',
        cell: (user) => (
          <StatusBadge tone={user.mfaEnabled ? 'success' : 'neutral'}>
            {user.mfaEnabled ? 'On' : 'Off'}
          </StatusBadge>
        ),
      },
      {
        id: 'status',
        header: 'Status',
        cell: (user) => (
          <div className="flex flex-col items-start gap-1">
            <EntityStatusBadge status={user.status} />
            {user.mustChangePassword && <span className="text-xs text-muted">Must change password</span>}
          </div>
        ),
      },
      {
        id: 'lastLogin',
        header: 'Last sign-in',
        className: 'hidden xl:table-cell',
        cell: (user) =>
          user.lastLoginAt ? orgTime.dateTime(user.lastLoginAt) : <span className="text-muted">Never</span>,
      },
      ...(canManage
        ? [
            {
              id: 'actions',
              header: <span className="sr-only">Actions</span>,
              align: 'right' as const,
              cell: (user: User) => (
                <DropdownMenu
                  trigger={
                    <IconButton
                      label={`Actions for ${user.fullName}`}
                      icon={<MoreHorizontal />}
                      size="sm"
                      tooltip={false}
                    />
                  }
                >
                  <DropdownMenuItem icon={<Pencil />} onSelect={() => setForm({ open: true, user })}>
                    Edit
                  </DropdownMenuItem>
                  <DropdownMenuItem icon={<KeyRound />} onSelect={() => setResetting(user)}>
                    Reset password
                  </DropdownMenuItem>
                  <DropdownMenuItem
                    icon={<ShieldOff />}
                    disabled={!user.mfaEnabled}
                    onSelect={() => ask('reset-mfa', user)}
                  >
                    Reset two-factor
                  </DropdownMenuItem>
                  <DropdownMenuItem icon={<LogOut />} onSelect={() => ask('revoke-sessions', user)}>
                    Sign out everywhere
                  </DropdownMenuItem>
                  <DropdownMenuSeparator />
                  {user.status === 'ACTIVE' ? (
                    <DropdownMenuItem
                      icon={<Ban />}
                      tone="danger"
                      // The API refuses self-disable (409); do not offer it.
                      disabled={user.id === currentUser.id}
                      onSelect={() => ask('disable', user)}
                    >
                      Disable
                    </DropdownMenuItem>
                  ) : (
                    <DropdownMenuItem icon={<UserCheck />} onSelect={() => ask('enable', user)}>
                      Enable
                    </DropdownMenuItem>
                  )}
                </DropdownMenu>
              ),
            },
          ]
        : []),
    ],
    [canManage, currentUser.id, orgTime, siteName],
  );

  const copy = confirm ? CONFIRM_COPY[confirm.action] : null;

  return (
    <>
      <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
        <p className="text-sm text-muted">
          People who can sign in, and the roles that decide what they can do.
        </p>
        <Can permission="users:manage">
          <Button leftIcon={<Plus />} onClick={() => setForm({ open: true })}>
            Add user
          </Button>
        </Can>
      </div>

      <Card>
        <FilterBar label="Filter users" hasActiveFilters={list.hasActiveFilters} onReset={list.reset}>
          <SearchInput
            label="Search"
            placeholder="Name or email"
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
          <FilterField label="Role">
            {({ id }) => (
              <Select
                id={id}
                value={list.params.filters.roleId}
                onValueChange={(value) => list.setFilter('roleId', value)}
                options={[{ value: '', label: 'All roles' }, ...roles.options]}
              />
            )}
          </FilterField>
        </FilterBar>

        <DataTable
          caption="Users"
          columns={columns}
          rows={list.rows}
          rowKey={(user) => user.id}
          isLoading={list.isInitialLoading}
          isFetching={list.isRefreshing}
          error={list.query.error}
          onRetry={() => void list.query.refetch()}
          empty={
            list.hasActiveFilters ? (
              <EmptyState
                compact
                title="No users match these filters"
                action={
                  <Button variant="secondary" size="sm" onClick={list.reset}>
                    Clear filters
                  </Button>
                }
              />
            ) : (
              <EmptyState
                icon={<Users />}
                title="No users yet"
                description="Add a user to give someone access."
              />
            )
          }
        />
        <Pagination
          label="Users"
          meta={list.meta}
          onPageChange={list.setPage}
          onPageSizeChange={list.setPageSize}
        />
      </Card>

      {canManage && (
        <>
          <UserFormDrawer
            open={form.open}
            user={form.user}
            onOpenChange={(open) => setForm((current) => ({ ...current, open }))}
          />
          <ResetPasswordModal user={resetting} onClose={() => setResetting(null)} />
          <ConfirmDialog
            open={confirm !== null}
            onOpenChange={(open) => {
              if (!open) setConfirm(null);
            }}
            title={copy?.title ?? ''}
            description={confirm && copy ? copy.describe(confirm.user) : ''}
            confirmLabel={copy?.confirm}
            tone={copy?.tone}
            loading={runAction.isPending}
            error={confirmError}
            onConfirm={() => {
              setConfirmError(null);
              if (confirm) runAction.mutate(confirm);
            }}
          />
        </>
      )}
    </>
  );
}

import { useEffect, useId } from 'react';
import { zodResolver } from '@hookform/resolvers/zod';
import { Plus, Trash2 } from 'lucide-react';
import { Controller, useFieldArray, useForm } from 'react-hook-form';
import { z } from 'zod';
import { Button, Drawer, FormError, FormField, IconButton, Input, Select } from '@/components/ui';
import { useApiMutation } from '@/hooks/useApiMutation';
import { employeeLabel, useEmployeeOptions, useRoleOptions, useSiteOptions } from '@/hooks/usePickerOptions';
import { qk } from '@/services/query/queryKeys';
import { useAuth, useCurrentUser, usePermissions } from '@/state/auth';
import type { User } from '@/types/api';
import { usersApi } from './api';
import { generatePassword } from './password';

const grantSchema = z.object({
  roleId: z.string().min(1, 'Choose a role'),
  /** `''` = the whole organization. */
  siteId: z.string(),
});

const baseSchema = z.object({
  email: z.string().trim().min(1, 'Enter an email address').pipe(z.email('Enter a valid email address')),
  fullName: z.string().trim().min(2, 'Enter the full name').max(120, 'Use at most 120 characters'),
  password: z.string(),
  roles: z
    .array(grantSchema)
    .min(1, 'Add at least one role')
    .superRefine((grants, context) => {
      const seen = new Set<string>();
      grants.forEach((grant, index) => {
        const key = `${grant.roleId}|${grant.siteId}`;
        if (grant.roleId && seen.has(key)) {
          context.addIssue({
            code: 'custom',
            path: [index, 'roleId'],
            message: 'This role is already granted for the same scope',
          });
        }
        seen.add(key);
      });
    }),
  employeeId: z.string(),
});

const createSchema = baseSchema.extend({
  password: z.string().min(10, 'Use at least 10 characters').max(128, 'Use at most 128 characters'),
});

type FormValues = z.infer<typeof baseSchema>;

const EMPTY: FormValues = {
  email: '',
  fullName: '',
  password: '',
  roles: [{ roleId: '', siteId: '' }],
  employeeId: '',
};

const toForm = (user: User): FormValues => ({
  email: user.email,
  fullName: user.fullName,
  password: '',
  roles:
    user.roles.length > 0
      ? user.roles.map((role) => ({ roleId: role.id, siteId: role.siteId ?? '' }))
      : EMPTY.roles,
  employeeId: user.employee?.id ?? '',
});

export interface UserFormDrawerProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  /** Edit this user; omit to create one. */
  user?: User;
}

export function UserFormDrawer({ open, onOpenChange, user }: UserFormDrawerProps) {
  const formId = useId();
  const { can, canAny } = usePermissions();
  const currentUser = useCurrentUser();
  const { refreshUser } = useAuth();
  const editing = Boolean(user);
  const canPickSite = canAny(['sites:read', 'employees:read', 'cameras:read']);
  const canPickEmployee = can('employees:read');

  const form = useForm<FormValues>({
    resolver: zodResolver(editing ? baseSchema : createSchema),
    defaultValues: user ? toForm(user) : EMPTY,
  });
  const { reset } = form;
  const grants = useFieldArray({ control: form.control, name: 'roles' });

  useEffect(() => {
    if (open) reset(user ? toForm(user) : EMPTY);
  }, [open, user, reset]);

  const roles = useRoleOptions({ enabled: open });
  const sites = useSiteOptions({ enabled: open && canPickSite });
  const employees = useEmployeeOptions({ enabled: open && canPickEmployee });

  // Offer employees without a login, plus the one this user is already linked to.
  const employeeOptions = [
    { value: '', label: 'Not linked' },
    ...employees.items
      .filter((employee) => employee.userId === null || employee.userId === user?.id)
      .map((employee) => ({ value: employee.id, label: employeeLabel(employee) })),
  ];

  const save = useApiMutation({
    mutationFn: (values: FormValues) => {
      const roleGrants = values.roles.map((grant) => ({
        roleId: grant.roleId,
        siteId: grant.siteId || null,
      }));
      if (user) {
        return usersApi.update(user.id, {
          fullName: values.fullName,
          roles: roleGrants,
          ...(canPickEmployee ? { employeeId: values.employeeId || null } : {}),
        });
      }
      return usersApi.create({
        email: values.email,
        fullName: values.fullName,
        password: values.password,
        roles: roleGrants,
        ...(values.employeeId ? { employeeId: values.employeeId } : {}),
      });
    },
    successMessage: (saved) => (editing ? `${saved.fullName} updated` : `${saved.fullName} created`),
    invalidate: [qk.users.all, qk.roles.all, qk.employees.all],
    form,
    onSuccess: (saved) => {
      onOpenChange(false);
      // Editing your own roles changes what you can see.
      if (saved.id === currentUser.id) void refreshUser();
    },
  });

  const errors = form.formState.errors;
  const rolesError = errors.roles?.root?.message ?? errors.roles?.message;

  return (
    <Drawer
      open={open}
      onOpenChange={onOpenChange}
      dismissible={!save.isPending}
      title={editing ? 'Edit user' : 'Add user'}
      description={
        editing
          ? 'Changing roles signs the user out of all devices.'
          : 'The user signs in with this temporary password and must choose a new one straight away.'
      }
      footer={
        <>
          <Button variant="secondary" onClick={() => onOpenChange(false)} disabled={save.isPending}>
            Cancel
          </Button>
          <Button type="submit" form={formId} loading={save.isPending}>
            {editing ? 'Save changes' : 'Add user'}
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

        <FormField
          label="Email"
          description={editing ? 'The sign-in email cannot be changed.' : undefined}
          error={errors.email?.message}
          required={!editing}
        >
          <Input type="email" autoComplete="off" readOnly={editing} {...form.register('email')} />
        </FormField>

        <FormField label="Full name" error={errors.fullName?.message} required>
          <Input autoComplete="off" {...form.register('fullName')} />
        </FormField>

        {!editing && (
          <FormField
            label="Temporary password"
            description="At least 10 characters. Share it with the user through a secure channel."
            error={errors.password?.message}
            required
          >
            <div className="flex gap-2">
              <Input autoComplete="new-password" className="font-mono" {...form.register('password')} />
              <Button
                variant="secondary"
                onClick={() =>
                  form.setValue('password', generatePassword(), { shouldValidate: true, shouldDirty: true })
                }
              >
                Generate
              </Button>
            </div>
          </FormField>
        )}

        <fieldset className="flex flex-col gap-3">
          <legend className="text-sm font-medium text-text">
            Roles
            <span className="ml-0.5 text-danger-text" aria-hidden="true">
              *
            </span>
          </legend>
          <p className="-mt-2 text-xs text-muted">
            Grant a role for the whole organization or for a single site. Permissions add up across grants.
          </p>
          {grants.fields.map((field, index) => (
            <div key={field.id} className="flex items-start gap-2 rounded-control border border-border p-3">
              <div className="grid grid-cols-1 min-w-0 flex-1 gap-3 sm:grid-cols-2">
                <FormField label={`Role ${index + 1}`} error={errors.roles?.[index]?.roleId?.message}>
                  <Controller
                    control={form.control}
                    name={`roles.${index}.roleId`}
                    render={({ field: control }) => (
                      <Select
                        value={control.value}
                        onValueChange={control.onChange}
                        onBlur={control.onBlur}
                        options={roles.options}
                        placeholder={roles.isLoading ? 'Loading roles…' : 'Select a role'}
                        disabled={roles.isLoading}
                      />
                    )}
                  />
                </FormField>
                <FormField
                  label={`Scope of role ${index + 1}`}
                  error={errors.roles?.[index]?.siteId?.message}
                >
                  <Controller
                    control={form.control}
                    name={`roles.${index}.siteId`}
                    render={({ field: control }) => (
                      <Select
                        value={control.value}
                        onValueChange={control.onChange}
                        onBlur={control.onBlur}
                        options={[{ value: '', label: 'Whole organization' }, ...sites.options]}
                        disabled={!canPickSite || sites.isLoading}
                      />
                    )}
                  />
                </FormField>
              </div>
              <IconButton
                label={`Remove role ${index + 1}`}
                icon={<Trash2 />}
                variant="danger"
                size="sm"
                className="mt-6"
                disabled={grants.fields.length === 1}
                onClick={() => grants.remove(index)}
              />
            </div>
          ))}
          {rolesError && (
            <p role="alert" className="text-xs font-medium text-danger-text">
              {rolesError}
            </p>
          )}
          <div>
            <Button
              variant="secondary"
              size="sm"
              leftIcon={<Plus />}
              onClick={() => grants.append({ roleId: '', siteId: '' })}
            >
              Add another role
            </Button>
          </div>
        </fieldset>

        {canPickEmployee && (
          <FormField
            label="Linked employee"
            description="Needed for the user to record their own attendance."
            error={errors.employeeId?.message}
          >
            <Controller
              control={form.control}
              name="employeeId"
              render={({ field }) => (
                <Select
                  value={field.value}
                  onValueChange={field.onChange}
                  onBlur={field.onBlur}
                  options={employeeOptions}
                  disabled={employees.isLoading}
                />
              )}
            />
          </FormField>
        )}
      </form>
    </Drawer>
  );
}

import { useEffect, useMemo } from 'react';
import { zodResolver } from '@hookform/resolvers/zod';
import { Controller, useForm } from 'react-hook-form';
import { z } from 'zod';
import {
  Button,
  Card,
  CardBody,
  CardHeader,
  EntityStatusBadge,
  ErrorState,
  FormError,
  FormField,
  Input,
  LoadingSkeleton,
  Select,
  Switch,
  Textarea,
} from '@/components/ui';
import { useApiMutation } from '@/hooks/useApiMutation';
import { isValidTimeZone, listTimeZones } from '@/lib/datetime';
import { qk } from '@/services/query/queryKeys';
import { useAuth, usePermissions } from '@/state/auth';
import type { Organization, UpdateOrganizationRequest } from '@/types/api';
import { settingsApi, useOrganization } from './api';

const wholeNumber = (label: string, min: number, max: number) =>
  z
    .string()
    .trim()
    .regex(/^\d+$/, `${label} must be a whole number`)
    .refine(
      (value) => Number(value) >= min && Number(value) <= max,
      `${label} must be between ${min} and ${max}`,
    );

const schema = z.object({
  name: z.string().trim().min(2, 'Enter the organization name').max(120, 'Use at most 120 characters'),
  timezone: z.string().refine(isValidTimeZone, 'Choose a valid timezone'),
  enforceMfaForPrivilegedRoles: z.boolean(),
  defaultLateGraceMinutes: wholeNumber('Grace period', 0, 240),
  auditRetentionDays: wholeNumber('Retention', 30, 3650),
  cameraNoticeText: z.string().trim().max(500, 'Use at most 500 characters'),
});
type FormValues = z.infer<typeof schema>;

const toForm = (organization: Organization): FormValues => ({
  name: organization.name,
  timezone: organization.timezone,
  enforceMfaForPrivilegedRoles: organization.settings.enforceMfaForPrivilegedRoles,
  defaultLateGraceMinutes: String(organization.settings.defaultLateGraceMinutes),
  auditRetentionDays: String(organization.settings.auditRetentionDays),
  cameraNoticeText: organization.settings.cameraNoticeText,
});

const toRequest = (values: FormValues): UpdateOrganizationRequest => ({
  name: values.name,
  timezone: values.timezone,
  settings: {
    enforceMfaForPrivilegedRoles: values.enforceMfaForPrivilegedRoles,
    defaultLateGraceMinutes: Number(values.defaultLateGraceMinutes),
    auditRetentionDays: Number(values.auditRetentionDays),
    cameraNoticeText: values.cameraNoticeText,
  },
});

/** Server paths are nested (`settings.auditRetentionDays`); the form is flat. */
const FIELD_MAP = {
  'settings.enforceMfaForPrivilegedRoles': 'enforceMfaForPrivilegedRoles',
  'settings.defaultLateGraceMinutes': 'defaultLateGraceMinutes',
  'settings.auditRetentionDays': 'auditRetentionDays',
  'settings.cameraNoticeText': 'cameraNoticeText',
};

function OrganizationForm({ organization }: { organization: Organization }) {
  const { can } = usePermissions();
  const { refreshUser } = useAuth();
  const readOnly = !can('settings:manage');

  const form = useForm<FormValues>({ resolver: zodResolver(schema), defaultValues: toForm(organization) });
  const { reset } = form;
  useEffect(() => reset(toForm(organization)), [organization, reset]);

  const timezoneOptions = useMemo(() => {
    const zones = listTimeZones();
    const all = zones.includes(organization.timezone) ? zones : [organization.timezone, ...zones];
    return all.map((zone) => ({ value: zone, label: zone.replace(/_/g, ' ') }));
  }, [organization.timezone]);

  const save = useApiMutation({
    mutationFn: (values: FormValues) => settingsApi.updateOrganization(toRequest(values)),
    successMessage: 'Organization settings saved',
    invalidate: [qk.organization.all, qk.dashboard.all],
    form,
    fieldMap: FIELD_MAP,
    // Name and timezone are part of the session (`Me.organization`) and drive every date on screen.
    onSuccess: () => void refreshUser(),
  });

  const errors = form.formState.errors;

  return (
    <form
      noValidate
      aria-label="Organization settings"
      className="flex flex-col gap-5"
      onSubmit={(event) => void form.handleSubmit((values) => save.mutate(values))(event)}
    >
      {readOnly && (
        <p className="rounded-card border border-border bg-surface-muted px-4 py-3 text-sm text-neutral-text">
          You can view these settings but your role does not allow changing them.
        </p>
      )}
      <FormError>{errors.root?.server?.message}</FormError>

      <Card>
        <CardHeader title="Profile" action={<EntityStatusBadge status={organization.status} />} />
        <CardBody className="grid grid-cols-1 gap-4 md:grid-cols-2">
          <FormField label="Organization name" error={errors.name?.message} required={!readOnly}>
            <Input autoComplete="organization" readOnly={readOnly} {...form.register('name')} />
          </FormField>
          <FormField
            label="Timezone"
            description="Every date and time in the application is shown in this timezone."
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
                  disabled={readOnly}
                />
              )}
            />
          </FormField>
        </CardBody>
      </Card>

      <Card>
        <CardHeader title="Security" />
        <CardBody>
          <FormField
            label="Require two-factor authentication for privileged roles"
            description="Users with a privileged role must set up two-factor authentication before they can use anything else."
            error={errors.enforceMfaForPrivilegedRoles?.message}
          >
            <Controller
              control={form.control}
              name="enforceMfaForPrivilegedRoles"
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
        <CardHeader title="Attendance and records" />
        <CardBody className="grid grid-cols-1 gap-4 md:grid-cols-2">
          <FormField
            label="Default late grace period (minutes)"
            description="Used for shifts that do not set their own grace period."
            error={errors.defaultLateGraceMinutes?.message}
          >
            <Input inputMode="numeric" readOnly={readOnly} {...form.register('defaultLateGraceMinutes')} />
          </FormField>
          <FormField
            label="Audit log retention (days)"
            description="How long audit entries are kept before they are removed."
            error={errors.auditRetentionDays?.message}
          >
            <Input inputMode="numeric" readOnly={readOnly} {...form.register('auditRetentionDays')} />
          </FormField>
          <FormField
            label="Camera notice text"
            description="Shown to people who view live cameras, as a reminder of the purpose of monitoring."
            error={errors.cameraNoticeText?.message}
            className="md:col-span-2"
          >
            <Textarea rows={3} readOnly={readOnly} {...form.register('cameraNoticeText')} />
          </FormField>
        </CardBody>
      </Card>

      {!readOnly && (
        <div className="flex flex-wrap gap-2">
          <Button type="submit" loading={save.isPending} disabled={!form.formState.isDirty}>
            Save changes
          </Button>
          <Button
            variant="secondary"
            disabled={!form.formState.isDirty || save.isPending}
            onClick={() => reset(toForm(organization))}
          >
            Discard changes
          </Button>
        </div>
      )}
    </form>
  );
}

export function OrganizationTab() {
  const query = useOrganization();

  if (query.isPending) {
    return (
      <Card className="p-5">
        <LoadingSkeleton lines={6} label="Loading organization settings" />
      </Card>
    );
  }
  if (query.isError) {
    return (
      <Card>
        <ErrorState
          error={query.error}
          title="Could not load organization settings"
          onRetry={() => void query.refetch()}
        />
      </Card>
    );
  }
  return <OrganizationForm organization={query.data} />;
}

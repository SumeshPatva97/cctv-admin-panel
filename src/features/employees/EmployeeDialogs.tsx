import { useEffect, useId, useState } from 'react';
import { zodResolver } from '@hookform/resolvers/zod';
import { Controller, useForm } from 'react-hook-form';
import { Button, ConfirmDialog, DateInput, FormError, FormField, Modal, Select } from '@/components/ui';
import { useApiMutation } from '@/hooks/useApiMutation';
import { useShiftOptions, useUserOptions } from '@/hooks/usePickerOptions';
import { getErrorMessage } from '@/services/api';
import { qk } from '@/services/query/queryKeys';
import { useOrgTime } from '@/state/auth';
import type { Employee, EmployeeStatus, UpdateEmployeeRequest } from '@/types/api';
import { employeesApi } from './api';
import { assignShiftSchema, type AssignShiftValues } from './schemas';

const fullName = (employee: Employee) => `${employee.firstName} ${employee.lastName}`;

/* ------------------------------------------------------------------ */
/* Assign shift                                                        */
/* ------------------------------------------------------------------ */

export function AssignShiftDialog({
  employee,
  open,
  onOpenChange,
}: {
  employee: Employee;
  open: boolean;
  onOpenChange: (open: boolean) => void;
}) {
  const formId = useId();
  const orgTime = useOrgTime();
  const shifts = useShiftOptions({ enabled: open });
  const form = useForm<AssignShiftValues>({
    resolver: zodResolver(assignShiftSchema),
    defaultValues: { shiftId: '', effectiveFrom: orgTime.today(), effectiveTo: '' },
  });
  const { reset } = form;

  useEffect(() => {
    if (open) reset({ shiftId: '', effectiveFrom: orgTime.today(), effectiveTo: '' });
  }, [open, reset, orgTime]);

  const assign = useApiMutation({
    mutationFn: (values: AssignShiftValues) =>
      employeesApi.assignShift(employee.id, {
        shiftId: values.shiftId,
        effectiveFrom: values.effectiveFrom,
        effectiveTo: values.effectiveTo || undefined,
      }),
    successMessage: (assignment) => `${assignment.shift.name} assigned to ${fullName(employee)}`,
    invalidate: [qk.employees.all, qk.shifts.all, qk.dashboard.all],
    form,
    onSuccess: () => onOpenChange(false),
  });

  const errors = form.formState.errors;

  return (
    <Modal
      open={open}
      onOpenChange={onOpenChange}
      dismissible={!assign.isPending}
      size="sm"
      title="Assign shift"
      description={`Choose the shift ${fullName(employee)} works and when it takes effect.`}
      footer={
        <>
          <Button variant="secondary" onClick={() => onOpenChange(false)} disabled={assign.isPending}>
            Cancel
          </Button>
          <Button type="submit" form={formId} loading={assign.isPending}>
            Assign shift
          </Button>
        </>
      }
    >
      <form
        id={formId}
        noValidate
        className="flex flex-col gap-4"
        onSubmit={(event) => void form.handleSubmit((values) => assign.mutate(values))(event)}
      >
        <FormError>{errors.root?.server?.message}</FormError>
        {Boolean(shifts.error) && (
          <FormError>{getErrorMessage(shifts.error, 'Could not load shifts.')}</FormError>
        )}
        <FormField label="Shift" error={errors.shiftId?.message} required>
          <Controller
            control={form.control}
            name="shiftId"
            render={({ field }) => (
              <Select
                value={field.value}
                onValueChange={field.onChange}
                onBlur={field.onBlur}
                options={shifts.options}
                placeholder={
                  shifts.isLoading
                    ? 'Loading shifts…'
                    : shifts.options.length === 0
                      ? 'No active shifts'
                      : 'Select a shift'
                }
                disabled={shifts.isLoading || shifts.options.length === 0}
              />
            )}
          />
        </FormField>
        <FormField
          label="Effective from"
          description="The current open-ended assignment ends the day before this date."
          error={errors.effectiveFrom?.message}
          required
        >
          <DateInput {...form.register('effectiveFrom')} />
        </FormField>
        <FormField
          label="Effective to"
          description="Leave empty for an ongoing assignment."
          error={errors.effectiveTo?.message}
        >
          <DateInput {...form.register('effectiveTo')} />
        </FormField>
      </form>
    </Modal>
  );
}

/* ------------------------------------------------------------------ */
/* Status change                                                       */
/* ------------------------------------------------------------------ */

const STATUS_COPY: Record<
  EmployeeStatus,
  { title: string; confirm: string; describe: (name: string) => string }
> = {
  ACTIVE: {
    title: 'Reactivate employee',
    confirm: 'Reactivate',
    describe: (name) => `${name} will be active again and can be scheduled and record attendance.`,
  },
  INACTIVE: {
    title: 'Deactivate employee',
    confirm: 'Deactivate',
    describe: (name) =>
      `${name} will be marked inactive (for example, on extended leave). Their history is kept and they can be reactivated at any time.`,
  },
  TERMINATED: {
    title: 'Terminate employee',
    confirm: 'Terminate',
    describe: (name) =>
      `${name} will be marked as terminated. Their attendance history is kept; nothing is deleted. Remember to disable their login in Users & Roles.`,
  },
};

export function EmployeeStatusDialog({
  employee,
  target,
  onClose,
}: {
  employee: Employee;
  /** The status to change to; `null` keeps the dialog closed. */
  target: EmployeeStatus | null;
  onClose: () => void;
}) {
  const orgTime = useOrgTime();
  const dateId = useId();
  const [terminationDate, setTerminationDate] = useState(orgTime.today());
  const [error, setError] = useState<string | null>(null);
  const [seenTarget, setSeenTarget] = useState(target);

  if (target !== seenTarget) {
    setSeenTarget(target);
    setError(null);
    setTerminationDate(orgTime.today());
  }

  const change = useApiMutation({
    mutationFn: (body: UpdateEmployeeRequest) => employeesApi.update(employee.id, body),
    successMessage: (saved) => `${fullName(saved)} is now ${saved.status.toLowerCase()}`,
    errorMessage: false,
    invalidate: [qk.employees.all, qk.departments.all, qk.dashboard.all],
    onSuccess: onClose,
    onError: (failure) => setError(getErrorMessage(failure)),
  });

  const copy = target ? STATUS_COPY[target] : null;

  return (
    <ConfirmDialog
      open={target !== null}
      onOpenChange={(open) => {
        if (!open) onClose();
      }}
      title={copy?.title ?? ''}
      description={copy?.describe(fullName(employee)) ?? ''}
      confirmLabel={copy?.confirm}
      tone={target === 'ACTIVE' ? 'primary' : 'danger'}
      loading={change.isPending}
      error={error}
      onConfirm={() => {
        if (!target) return;
        setError(null);
        if (target === 'TERMINATED') {
          if (!terminationDate) {
            setError('Choose the termination date.');
            return;
          }
          change.mutate({ status: 'TERMINATED', terminationDate });
        } else if (target === 'ACTIVE') {
          change.mutate({ status: 'ACTIVE', terminationDate: null });
        } else {
          change.mutate({ status: target });
        }
      }}
    >
      {target === 'TERMINATED' && (
        <div className="flex flex-col gap-1.5">
          <label htmlFor={dateId} className="text-sm font-medium text-text">
            Termination date
          </label>
          <DateInput
            id={dateId}
            value={terminationDate}
            min={employee.hireDate ?? undefined}
            onChange={(event) => setTerminationDate(event.target.value)}
          />
        </div>
      )}
    </ConfirmDialog>
  );
}

/* ------------------------------------------------------------------ */
/* Link login                                                          */
/* ------------------------------------------------------------------ */

export function LinkLoginDialog({
  employee,
  open,
  onOpenChange,
}: {
  employee: Employee;
  open: boolean;
  onOpenChange: (open: boolean) => void;
}) {
  const users = useUserOptions({ enabled: open });
  const [userId, setUserId] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [wasOpen, setWasOpen] = useState(open);

  if (open !== wasOpen) {
    setWasOpen(open);
    if (open) {
      setUserId('');
      setError(null);
    }
  }

  // Only logins that are not linked to an employee yet can be chosen.
  const available = users.items
    .filter((user) => user.employee === null)
    .map((user) => ({ value: user.id, label: `${user.fullName} (${user.email})` }));

  const link = useApiMutation({
    mutationFn: (id: string) => employeesApi.update(employee.id, { userId: id }),
    successMessage: 'Login linked',
    errorMessage: false,
    invalidate: [qk.employees.all, qk.users.all],
    onSuccess: () => onOpenChange(false),
    onError: (failure) => setError(getErrorMessage(failure)),
  });

  return (
    <Modal
      open={open}
      onOpenChange={onOpenChange}
      dismissible={!link.isPending}
      size="sm"
      title="Link a login"
      description={`The chosen user will record attendance as ${fullName(employee)}.`}
      footer={
        <>
          <Button variant="secondary" onClick={() => onOpenChange(false)} disabled={link.isPending}>
            Cancel
          </Button>
          <Button
            loading={link.isPending}
            disabled={!userId}
            onClick={() => {
              setError(null);
              link.mutate(userId);
            }}
          >
            Link login
          </Button>
        </>
      }
    >
      <div className="flex flex-col gap-4">
        <FormError>
          {error ?? (users.error ? getErrorMessage(users.error, 'Could not load users.') : null)}
        </FormError>
        <FormField
          label="User"
          description={
            !users.isLoading && available.length === 0
              ? 'Every login is already linked to an employee. Create a user in Users & Roles first.'
              : 'Only logins that are not linked to another employee are listed.'
          }
        >
          <Select
            value={userId}
            onValueChange={setUserId}
            options={available}
            placeholder={users.isLoading ? 'Loading users…' : 'Select a user'}
            disabled={users.isLoading || available.length === 0}
          />
        </FormField>
      </div>
    </Modal>
  );
}

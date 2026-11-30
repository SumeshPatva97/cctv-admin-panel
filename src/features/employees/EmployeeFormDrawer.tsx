import { useEffect, useId } from 'react';
import { zodResolver } from '@hookform/resolvers/zod';
import { Controller, useForm } from 'react-hook-form';
import { Button, DateInput, Drawer, FormError, FormField, Input, Select } from '@/components/ui';
import { useApiMutation } from '@/hooks/useApiMutation';
import { useDepartmentOptions, useEmployeeOptions, useSiteOptions } from '@/hooks/usePickerOptions';
import { qk } from '@/services/query/queryKeys';
import { usePermissions } from '@/state/auth';
import type { Employee } from '@/types/api';
import { employeesApi } from './api';
import {
  EMPTY_EMPLOYEE_FORM,
  employeeFormSchema,
  employeeToForm,
  toCreateRequest,
  toUpdateRequest,
  type EmployeeFormValues,
} from './schemas';

export interface EmployeeFormDrawerProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  /** Edit this employee; omit to create a new one. */
  employee?: Employee;
  onSaved?: (employee: Employee) => void;
}

const NONE = { value: '', label: 'None' };

export function EmployeeFormDrawer({ open, onOpenChange, employee, onSaved }: EmployeeFormDrawerProps) {
  const formId = useId();
  const { can } = usePermissions();
  const editing = Boolean(employee);

  const form = useForm<EmployeeFormValues>({
    resolver: zodResolver(employeeFormSchema),
    defaultValues: employee ? employeeToForm(employee) : EMPTY_EMPLOYEE_FORM,
  });
  const { reset } = form;

  // Start from fresh values every time the drawer opens (or switches to another employee).
  useEffect(() => {
    if (open) reset(employee ? employeeToForm(employee) : EMPTY_EMPLOYEE_FORM);
  }, [open, employee, reset]);

  const departments = useDepartmentOptions({ enabled: open && can('departments:read') });
  const sites = useSiteOptions({ enabled: open });
  const managers = useEmployeeOptions({ enabled: open });

  const save = useApiMutation({
    mutationFn: (values: EmployeeFormValues) =>
      employee
        ? employeesApi.update(employee.id, toUpdateRequest(values))
        : employeesApi.create(toCreateRequest(values)),
    successMessage: (saved) => `${saved.firstName} ${saved.lastName} ${editing ? 'updated' : 'added'}`,
    invalidate: [qk.employees.all, qk.departments.all, qk.dashboard.all],
    form,
    onSuccess: (saved) => {
      onOpenChange(false);
      onSaved?.(saved);
    },
  });

  const errors = form.formState.errors;
  const managerOptions = managers.options.filter((option) => option.value !== employee?.id);

  return (
    <Drawer
      open={open}
      onOpenChange={onOpenChange}
      dismissible={!save.isPending}
      title={editing ? 'Edit employee' : 'Add employee'}
      description={
        editing
          ? 'Update the employee record. Status and shift are changed from the employee page.'
          : 'Create an employee record. You can assign a shift and link a login afterwards.'
      }
      footer={
        <>
          <Button variant="secondary" onClick={() => onOpenChange(false)} disabled={save.isPending}>
            Cancel
          </Button>
          <Button type="submit" form={formId} loading={save.isPending}>
            {editing ? 'Save changes' : 'Add employee'}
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
          label="Employee code"
          description="Unique identifier, e.g. EMP-0042."
          error={errors.employeeCode?.message}
          required
        >
          <Input autoComplete="off" {...form.register('employeeCode')} />
        </FormField>

        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
          <FormField label="First name" error={errors.firstName?.message} required>
            <Input autoComplete="off" {...form.register('firstName')} />
          </FormField>
          <FormField label="Last name" error={errors.lastName?.message} required>
            <Input autoComplete="off" {...form.register('lastName')} />
          </FormField>
        </div>

        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
          <FormField label="Work email" error={errors.email?.message}>
            <Input type="email" autoComplete="off" {...form.register('email')} />
          </FormField>
          <FormField label="Phone" error={errors.phone?.message}>
            <Input type="tel" autoComplete="off" {...form.register('phone')} />
          </FormField>
        </div>

        <FormField label="Job title" error={errors.jobTitle?.message}>
          <Input autoComplete="off" {...form.register('jobTitle')} />
        </FormField>

        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
          {can('departments:read') && (
            <FormField label="Department" error={errors.departmentId?.message}>
              <Controller
                control={form.control}
                name="departmentId"
                render={({ field }) => (
                  <Select
                    value={field.value}
                    onValueChange={field.onChange}
                    onBlur={field.onBlur}
                    options={[NONE, ...departments.options]}
                    disabled={departments.isLoading}
                  />
                )}
              />
            </FormField>
          )}
          <FormField label="Site" error={errors.siteId?.message}>
            <Controller
              control={form.control}
              name="siteId"
              render={({ field }) => (
                <Select
                  value={field.value}
                  onValueChange={field.onChange}
                  onBlur={field.onBlur}
                  options={[NONE, ...sites.options]}
                  disabled={sites.isLoading}
                />
              )}
            />
          </FormField>
        </div>

        <FormField
          label="Manager"
          description="Managers see their direct reports' attendance."
          error={errors.managerId?.message}
        >
          <Controller
            control={form.control}
            name="managerId"
            render={({ field }) => (
              <Select
                value={field.value}
                onValueChange={field.onChange}
                onBlur={field.onBlur}
                options={[NONE, ...managerOptions]}
                disabled={managers.isLoading}
              />
            )}
          />
        </FormField>

        <FormField label="Hire date" error={errors.hireDate?.message}>
          <DateInput {...form.register('hireDate')} />
        </FormField>
      </form>
    </Drawer>
  );
}

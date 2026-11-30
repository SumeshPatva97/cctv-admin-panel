import { z } from 'zod';
import type { CreateEmployeeRequest, Employee, UpdateEmployeeRequest } from '@/types/api';

const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

/** Form state uses `''` for "not set"; `toCreateRequest` / `toUpdateRequest` convert for the API. */
export const employeeFormSchema = z.object({
  employeeCode: z
    .string()
    .trim()
    .min(1, 'Enter an employee code')
    .max(32, 'Use at most 32 characters')
    .regex(/^[A-Za-z0-9][A-Za-z0-9._-]*$/, 'Use letters, numbers, dots, dashes or underscores'),
  firstName: z.string().trim().min(1, 'Enter a first name').max(80, 'Use at most 80 characters'),
  lastName: z.string().trim().min(1, 'Enter a last name').max(80, 'Use at most 80 characters'),
  email: z
    .string()
    .trim()
    .max(254, 'Use at most 254 characters')
    .refine((value) => value === '' || EMAIL.test(value), 'Enter a valid email address'),
  phone: z.string().trim().max(32, 'Use at most 32 characters'),
  jobTitle: z.string().trim().max(120, 'Use at most 120 characters'),
  departmentId: z.string(),
  managerId: z.string(),
  siteId: z.string(),
  hireDate: z
    .string()
    .refine((value) => value === '' || /^\d{4}-\d{2}-\d{2}$/.test(value), 'Enter a valid date'),
});

export type EmployeeFormValues = z.infer<typeof employeeFormSchema>;

export const EMPTY_EMPLOYEE_FORM: EmployeeFormValues = {
  employeeCode: '',
  firstName: '',
  lastName: '',
  email: '',
  phone: '',
  jobTitle: '',
  departmentId: '',
  managerId: '',
  siteId: '',
  hireDate: '',
};

export function employeeToForm(employee: Employee): EmployeeFormValues {
  return {
    employeeCode: employee.employeeCode,
    firstName: employee.firstName,
    lastName: employee.lastName,
    email: employee.email ?? '',
    phone: employee.phone ?? '',
    jobTitle: employee.jobTitle ?? '',
    departmentId: employee.departmentId ?? '',
    managerId: employee.managerId ?? '',
    siteId: employee.siteId ?? '',
    hireDate: employee.hireDate ?? '',
  };
}

const orUndefined = (value: string) => (value === '' ? undefined : value);
const orNull = (value: string) => (value === '' ? null : value);

export function toCreateRequest(values: EmployeeFormValues): CreateEmployeeRequest {
  return {
    employeeCode: values.employeeCode,
    firstName: values.firstName,
    lastName: values.lastName,
    email: orUndefined(values.email),
    phone: orUndefined(values.phone),
    jobTitle: orUndefined(values.jobTitle),
    departmentId: orUndefined(values.departmentId),
    managerId: orUndefined(values.managerId),
    siteId: orUndefined(values.siteId),
    hireDate: orUndefined(values.hireDate),
  };
}

/** Updates send `null` to clear an optional field. */
export function toUpdateRequest(values: EmployeeFormValues): UpdateEmployeeRequest {
  return {
    employeeCode: values.employeeCode,
    firstName: values.firstName,
    lastName: values.lastName,
    email: orNull(values.email),
    phone: orNull(values.phone),
    jobTitle: orNull(values.jobTitle),
    departmentId: orNull(values.departmentId),
    managerId: orNull(values.managerId),
    siteId: orNull(values.siteId),
    hireDate: orNull(values.hireDate),
  };
}

export const assignShiftSchema = z
  .object({
    shiftId: z.string().min(1, 'Choose a shift'),
    effectiveFrom: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Choose a start date'),
    effectiveTo: z
      .string()
      .refine((value) => value === '' || /^\d{4}-\d{2}-\d{2}$/.test(value), 'Enter a valid date'),
  })
  .refine((values) => values.effectiveTo === '' || values.effectiveTo >= values.effectiveFrom, {
    path: ['effectiveTo'],
    message: 'The end date cannot be before the start date',
  });

export type AssignShiftValues = z.infer<typeof assignShiftSchema>;

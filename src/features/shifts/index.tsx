import { useEffect, useId, useMemo, useState } from 'react';
import { zodResolver } from '@hookform/resolvers/zod';
import { Archive, ArchiveRestore, CalendarClock, Moon, MoreHorizontal, Pencil, Plus } from 'lucide-react';
import { Controller, useForm, useWatch } from 'react-hook-form';
import { z } from 'zod';
import {
  Button,
  Card,
  Checkbox,
  ConfirmDialog,
  DataTable,
  Drawer,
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
  PageHeader,
  Pagination,
  SearchInput,
  Select,
  StatusBadge,
  type Column,
} from '@/components/ui';
import { BREAK_TYPE_LABELS } from '@/features/attendance/shared/format';
import { useApiMutation } from '@/hooks/useApiMutation';
import { useListQuery } from '@/hooks/useListQuery';
import { formatDuration } from '@/lib/datetime';
import { api, getErrorMessage } from '@/services/api';
import { qk } from '@/services/query/queryKeys';
import { Can, usePermissions } from '@/state/auth';
import type { BreakType, CreateShiftRequest, Shift, UpdateShiftRequest } from '@/types/api';

const WEEKDAYS = [
  { value: 1, short: 'Mon', label: 'Monday' },
  { value: 2, short: 'Tue', label: 'Tuesday' },
  { value: 3, short: 'Wed', label: 'Wednesday' },
  { value: 4, short: 'Thu', label: 'Thursday' },
  { value: 5, short: 'Fri', label: 'Friday' },
  { value: 6, short: 'Sat', label: 'Saturday' },
  { value: 7, short: 'Sun', label: 'Sunday' },
];
const BREAK_TYPES: BreakType[] = ['MEAL', 'REST', 'OTHER'];
const TIME = /^([01]\d|2[0-3]):[0-5]\d$/;

const toMinutes = (time: string) => {
  const [hours = 0, minutes = 0] = time.split(':').map(Number);
  return hours * 60 + minutes;
};

/** An end time at or before the start means the shift ends on the next day. */
export function shiftLength(start: string, end: string): { overnight: boolean; minutes: number } | null {
  if (!TIME.test(start) || !TIME.test(end)) return null;
  const overnight = toMinutes(end) <= toMinutes(start);
  return { overnight, minutes: toMinutes(end) - toMinutes(start) + (overnight ? 1440 : 0) };
}

export function formatWorkDays(days: readonly number[]): string {
  const sorted = [...days].sort((a, b) => a - b);
  if (sorted.length === 7) return 'Every day';
  if (sorted.join() === '1,2,3,4,5') return 'Mon–Fri';
  if (sorted.join() === '6,7') return 'Sat–Sun';
  return sorted.map((day) => WEEKDAYS[day - 1]?.short ?? '?').join(', ');
}

const wholeNumber = (label: string, min: number, max: number) =>
  z
    .string()
    .trim()
    .regex(/^\d+$/, `${label} must be a whole number`)
    .refine((value) => Number(value) >= min && Number(value) <= max, `${label} must be between ${min} and ${max}`);

const schema = z.object({
  name: z.string().trim().min(2, 'Enter a name of at least 2 characters').max(80, 'Use at most 80 characters'),
  startLocalTime: z.string().regex(TIME, 'Enter the start time'),
  endLocalTime: z.string().regex(TIME, 'Enter the end time'),
  workDays: z.array(z.number()).min(1, 'Choose at least one working day'),
  lateGraceMinutes: wholeNumber('Grace period', 0, 240),
  paidBreakTypes: z.array(z.enum(['MEAL', 'REST', 'OTHER'])),
  /** `''` = no cap. */
  paidBreakMinutesCap: z
    .string()
    .trim()
    .refine((value) => value === '' || (/^\d+$/.test(value) && Number(value) <= 480), 'Enter minutes between 0 and 480, or leave empty'),
});
type FormValues = z.infer<typeof schema>;

const EMPTY: FormValues = {
  name: '',
  startLocalTime: '09:00',
  endLocalTime: '17:00',
  workDays: [1, 2, 3, 4, 5],
  lateGraceMinutes: '10',
  paidBreakTypes: [],
  paidBreakMinutesCap: '',
};

const toForm = (shift: Shift): FormValues => ({
  name: shift.name,
  startLocalTime: shift.startLocalTime,
  endLocalTime: shift.endLocalTime,
  workDays: [...shift.workDays],
  lateGraceMinutes: String(shift.lateGraceMinutes),
  paidBreakTypes: [...shift.breakPolicy.paidBreakTypes],
  paidBreakMinutesCap: shift.breakPolicy.paidBreakMinutesCap === null ? '' : String(shift.breakPolicy.paidBreakMinutesCap),
});

const toRequest = (values: FormValues): CreateShiftRequest => ({
  name: values.name,
  startLocalTime: values.startLocalTime,
  endLocalTime: values.endLocalTime,
  workDays: [...values.workDays].sort((a, b) => a - b),
  lateGraceMinutes: Number(values.lateGraceMinutes),
  breakPolicy: {
    paidBreakTypes: values.paidBreakTypes,
    paidBreakMinutesCap:
      values.paidBreakTypes.length === 0 || values.paidBreakMinutesCap === '' ? null : Number(values.paidBreakMinutesCap),
  },
});

const FIELD_MAP = {
  'breakPolicy.paidBreakTypes': 'paidBreakTypes',
  'breakPolicy.paidBreakMinutesCap': 'paidBreakMinutesCap',
};

const shiftsApi = {
  create: (body: CreateShiftRequest) => api.post<Shift>('/shifts', body),
  update: (shiftId: string, body: UpdateShiftRequest & { status?: Shift['status'] }) =>
    api.patch<Shift>(`/shifts/${shiftId}`, body),
  /** `DELETE` archives (409 while the shift has current or future assignments). */
  archive: (shiftId: string) => api.delete(`/shifts/${shiftId}`),
};

function describeBreakPolicy(shift: Shift): string {
  const { paidBreakTypes, paidBreakMinutesCap } = shift.breakPolicy;
  if (paidBreakTypes.length === 0) return 'All breaks unpaid';
  const types = paidBreakTypes.map((type) => BREAK_TYPE_LABELS[type].replace(' break', '').toLowerCase()).join(', ');
  return `Paid: ${types}${paidBreakMinutesCap === null ? ' (no cap)' : ` (up to ${paidBreakMinutesCap} min/day)`}`;
}

function ShiftFormDrawer({ open, onOpenChange, shift }: { open: boolean; onOpenChange: (open: boolean) => void; shift?: Shift }) {
  const formId = useId();
  const form = useForm<FormValues>({ resolver: zodResolver(schema), defaultValues: shift ? toForm(shift) : EMPTY });
  const { reset } = form;
  const errors = form.formState.errors;

  useEffect(() => {
    if (open) reset(shift ? toForm(shift) : EMPTY);
  }, [open, shift, reset]);

  const [start, end, paidTypes] = useWatch({
    control: form.control,
    name: ['startLocalTime', 'endLocalTime', 'paidBreakTypes'],
  });
  const length = shiftLength(start, end);

  const save = useApiMutation({
    mutationFn: (values: FormValues) =>
      shift ? shiftsApi.update(shift.id, toRequest(values)) : shiftsApi.create(toRequest(values)),
    successMessage: (saved) => `${saved.name} ${shift ? 'updated' : 'created'}`,
    invalidate: [qk.shifts.all, qk.employees.all],
    form,
    fieldMap: FIELD_MAP,
    onSuccess: () => onOpenChange(false),
  });

  return (
    <Drawer
      open={open}
      onOpenChange={onOpenChange}
      dismissible={!save.isPending}
      title={shift ? 'Edit shift' : 'Add shift'}
      description="A shift defines when people are expected to work. Times are local to the employee's site."
      footer={
        <>
          <Button variant="secondary" onClick={() => onOpenChange(false)} disabled={save.isPending}>
            Cancel
          </Button>
          <Button type="submit" form={formId} loading={save.isPending}>
            {shift ? 'Save changes' : 'Add shift'}
          </Button>
        </>
      }
    >
      <form
        id={formId}
        noValidate
        className="flex flex-col gap-5"
        onSubmit={(event) => void form.handleSubmit((values) => save.mutate(values))(event)}
      >
        <FormError>{errors.root?.server?.message}</FormError>

        <FormField label="Name" error={errors.name?.message} required>
          <Input autoComplete="off" {...form.register('name')} />
        </FormField>

        <div className="grid grid-cols-2 gap-4">
          <FormField label="Start time" error={errors.startLocalTime?.message} required>
            <Input type="time" {...form.register('startLocalTime')} />
          </FormField>
          <FormField label="End time" error={errors.endLocalTime?.message} required>
            <Input type="time" {...form.register('endLocalTime')} />
          </FormField>
        </div>
        <p role="status" className="-mt-2 flex items-center gap-2 text-sm text-muted">
          {length ? (
            <>
              {length.overnight && (
                <StatusBadge tone="info" icon={<Moon />}>
                  Overnight
                </StatusBadge>
              )}
              <span>
                {formatDuration(length.minutes * 60)} long
                {length.overnight ? ' — ends the next day; attendance counts towards the day it starts.' : '.'}
              </span>
            </>
          ) : (
            'Enter both times to see the shift length.'
          )}
        </p>

        <Controller
          control={form.control}
          name="workDays"
          render={({ field }) => (
            <fieldset aria-describedby={errors.workDays ? `${formId}-days-error` : undefined}>
              <legend className="text-sm font-medium text-text">
                Working days
                <span className="ml-0.5 text-danger-text" aria-hidden="true">
                  *
                </span>
              </legend>
              <div className="mt-2 grid grid-cols-2 gap-2 sm:grid-cols-4">
                {WEEKDAYS.map((day) => (
                  <Checkbox
                    key={day.value}
                    label={day.label}
                    checked={field.value.includes(day.value)}
                    onChange={(event) =>
                      field.onChange(
                        event.target.checked
                          ? [...field.value, day.value]
                          : field.value.filter((value) => value !== day.value),
                      )
                    }
                  />
                ))}
              </div>
              {errors.workDays && (
                <p id={`${formId}-days-error`} role="alert" className="mt-2 text-xs font-medium text-danger-text">
                  {errors.workDays.message}
                </p>
              )}
            </fieldset>
          )}
        />

        <FormField
          label="Late grace period (minutes)"
          description="A check-in later than the start time plus this many minutes counts as late."
          error={errors.lateGraceMinutes?.message}
          required
        >
          <Input inputMode="numeric" {...form.register('lateGraceMinutes')} />
        </FormField>

        <Controller
          control={form.control}
          name="paidBreakTypes"
          render={({ field }) => (
            <fieldset>
              <legend className="text-sm font-medium text-text">Paid breaks</legend>
              <p className="text-xs text-muted">
                Paid break types are not deducted from worked time. Every other break is deducted.
              </p>
              <div className="mt-2 flex flex-wrap gap-x-6 gap-y-2">
                {BREAK_TYPES.map((type) => (
                  <Checkbox
                    key={type}
                    label={BREAK_TYPE_LABELS[type]}
                    checked={field.value.includes(type)}
                    onChange={(event) =>
                      field.onChange(
                        event.target.checked ? [...field.value, type] : field.value.filter((value) => value !== type),
                      )
                    }
                  />
                ))}
              </div>
              {errors.paidBreakTypes && (
                <p role="alert" className="mt-2 text-xs font-medium text-danger-text">
                  {errors.paidBreakTypes.message}
                </p>
              )}
            </fieldset>
          )}
        />

        <FormField
          label="Paid break cap (minutes per day)"
          description={
            paidTypes.length === 0
              ? 'Select at least one paid break type to set a cap.'
              : 'Paid break time beyond this is deducted. Leave empty for no cap.'
          }
          error={errors.paidBreakMinutesCap?.message}
        >
          <Input inputMode="numeric" disabled={paidTypes.length === 0} {...form.register('paidBreakMinutesCap')} />
        </FormField>
      </form>
    </Drawer>
  );
}

const STATUS_OPTIONS = [
  { value: '', label: 'All statuses' },
  { value: 'ACTIVE', label: 'Active' },
  { value: 'ARCHIVED', label: 'Archived' },
];

/** Feature root, mounted at `/shifts/*`. */
export default function ShiftsPage() {
  const { can } = usePermissions();
  const canManage = can('shifts:manage');
  const list = useListQuery<Shift, 'status'>({
    keys: qk.shifts,
    path: '/shifts',
    filters: ['status'],
    defaultFilters: { status: 'ACTIVE' },
  });

  const [form, setForm] = useState<{ open: boolean; shift?: Shift }>({ open: false });
  const [statusChange, setStatusChange] = useState<{ shift: Shift; to: Shift['status'] } | null>(null);
  const [statusError, setStatusError] = useState<string | null>(null);

  const changeStatus = useApiMutation({
    mutationFn: async ({ shift, to }: { shift: Shift; to: Shift['status'] }) => {
      if (to === 'ARCHIVED') await shiftsApi.archive(shift.id);
      else await shiftsApi.update(shift.id, { status: 'ACTIVE' });
    },
    successMessage: (_data, { shift, to }) => `${shift.name} ${to === 'ARCHIVED' ? 'archived' : 'restored'}`,
    errorMessage: false,
    invalidate: [qk.shifts.all],
    onSuccess: () => setStatusChange(null),
    // 409: the shift still has current or future assignments.
    onError: (error) => setStatusError(getErrorMessage(error)),
  });

  const ask = (shift: Shift, to: Shift['status']) => {
    setStatusError(null);
    setStatusChange({ shift, to });
  };

  const columns = useMemo<Column<Shift>[]>(
    () => [
      { id: 'name', header: 'Shift', rowHeader: true, cell: (shift) => shift.name },
      {
        id: 'time',
        header: 'Hours',
        cell: (shift) => (
          <span className="flex flex-wrap items-center gap-2">
            <span className="whitespace-nowrap tabular-nums">
              {shift.startLocalTime}–{shift.endLocalTime}
            </span>
            {shift.isOvernight && (
              <StatusBadge tone="info" icon={<Moon />}>
                Overnight
              </StatusBadge>
            )}
            <span className="text-xs text-muted">{formatDuration(shift.scheduledMinutes * 60)}</span>
          </span>
        ),
      },
      { id: 'days', header: 'Working days', cell: (shift) => formatWorkDays(shift.workDays) },
      {
        id: 'grace',
        header: 'Late after',
        className: 'hidden md:table-cell',
        cell: (shift) => `${shift.lateGraceMinutes} min`,
      },
      {
        id: 'breaks',
        header: 'Break policy',
        className: 'hidden lg:table-cell',
        cell: (shift) => describeBreakPolicy(shift),
      },
      {
        id: 'assigned',
        header: 'Assigned',
        align: 'right',
        cell: (shift) => (
          <span className="tabular-nums" aria-label={`${shift.assignedEmployeeCount} employees assigned`}>
            {shift.assignedEmployeeCount}
          </span>
        ),
      },
      { id: 'status', header: 'Status', cell: (shift) => <EntityStatusBadge status={shift.status} /> },
      ...(canManage
        ? [
            {
              id: 'actions',
              header: <span className="sr-only">Actions</span>,
              align: 'right' as const,
              cell: (shift: Shift) => (
                <DropdownMenu
                  trigger={<IconButton label={`Actions for ${shift.name}`} icon={<MoreHorizontal />} size="sm" tooltip={false} />}
                >
                  <DropdownMenuItem icon={<Pencil />} onSelect={() => setForm({ open: true, shift })}>
                    Edit
                  </DropdownMenuItem>
                  {shift.status === 'ACTIVE' ? (
                    <DropdownMenuItem icon={<Archive />} tone="danger" onSelect={() => ask(shift, 'ARCHIVED')}>
                      Archive
                    </DropdownMenuItem>
                  ) : (
                    <DropdownMenuItem icon={<ArchiveRestore />} onSelect={() => ask(shift, 'ACTIVE')}>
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

  const archiving = statusChange?.to === 'ARCHIVED';

  return (
    <>
      <PageHeader
        title="Shifts"
        description="Working hours, working days, grace periods and break policies that employees are assigned to."
        actions={
          <Can permission="shifts:manage">
            <Button leftIcon={<Plus />} onClick={() => setForm({ open: true })}>
              Add shift
            </Button>
          </Can>
        }
      />

      <Card>
        <FilterBar label="Filter shifts" hasActiveFilters={list.hasActiveFilters} onReset={list.reset}>
          <SearchInput label="Search" placeholder="Shift name" value={list.params.q} onChange={list.setSearch} />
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
          caption="Shifts"
          columns={columns}
          rows={list.rows}
          rowKey={(shift) => shift.id}
          isLoading={list.isInitialLoading}
          isFetching={list.isRefreshing}
          error={list.query.error}
          onRetry={() => void list.query.refetch()}
          empty={
            list.hasActiveFilters ? (
              <EmptyState
                compact
                title="No shifts match these filters"
                action={
                  <Button variant="secondary" size="sm" onClick={list.reset}>
                    Clear filters
                  </Button>
                }
              />
            ) : (
              <EmptyState
                icon={<CalendarClock />}
                title="No shifts yet"
                description={
                  canManage
                    ? 'Create a shift, then assign employees to it from their employee page.'
                    : 'No shifts have been created.'
                }
                action={
                  canManage ? (
                    <Button leftIcon={<Plus />} onClick={() => setForm({ open: true })}>
                      Add shift
                    </Button>
                  ) : undefined
                }
              />
            )
          }
        />
        <Pagination label="Shifts" meta={list.meta} onPageChange={list.setPage} onPageSizeChange={list.setPageSize} />
      </Card>

      {canManage && (
        <>
          <ShiftFormDrawer
            open={form.open}
            shift={form.shift}
            onOpenChange={(open) => setForm((current) => ({ ...current, open }))}
          />
          <ConfirmDialog
            open={statusChange !== null}
            onOpenChange={(open) => {
              if (!open) setStatusChange(null);
            }}
            title={archiving ? 'Archive shift' : 'Restore shift'}
            description={
              statusChange
                ? archiving
                  ? `Archive ${statusChange.shift.name}? It can no longer be assigned. A shift with current or future assignments cannot be archived.`
                  : `Restore ${statusChange.shift.name}? It becomes available for assignment again.`
                : ''
            }
            confirmLabel={archiving ? 'Archive' : 'Restore'}
            tone={archiving ? 'danger' : 'primary'}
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

import { useEffect, useMemo } from 'react';
import { Controller, useForm, useWatch } from 'react-hook-form';
import { DateInput, FormError, FormField, Input, Select, Textarea } from '@/components/ui';
import { applyServerErrors } from '@/hooks/useApiMutation';
import { useOrgTime } from '@/state/auth';
import type { CorrectionChange, IsoDate, WorkSession } from '@/types/api';
import {
  REASON_MAX,
  buildCorrection,
  emptyCorrectionValues,
  type CorrectionContext,
  type CorrectionField,
  type CorrectionFormValues,
} from './correction';
import { BREAK_TYPE_LABELS, CHANGE_TYPE_LABELS } from './format';

export interface CorrectionFormProps {
  /** `id` of the `<form>`, so a dialog footer button can submit it. */
  formId: string;
  /** The work date the change is about. */
  date: IsoDate;
  /** Sessions of that work day (from the day detail); empty when there is no record. */
  sessions: readonly WorkSession[];
  /** Called with a valid change. Reject (throw) to show the API error in the form. */
  onSubmit: (change: CorrectionChange, reason: string) => Promise<unknown>;
  reasonLabel?: string;
  reasonDescription?: string;
  /** Start on a specific type (defaults to add, or edit when the day has sessions). */
  initialType?: CorrectionChange['type'];
  disabled?: boolean;
}

/** Read at submit time (never during render). */
const currentTimeMs = () => Date.now();

/** API `details[].path` → form field. */
const FIELD_MAP: Record<string, CorrectionField> = {
  'change.startedAt': 'startTime',
  'change.endedAt': 'endTime',
  'change.workSessionId': 'sessionId',
  'change.breakId': 'breakId',
  'change.type': 'type',
};

/**
 * The form for one `CorrectionChange` (all four types) plus its reason. Used by employees to
 * request a correction and by administrators to adjust a record directly.
 * Times are entered and shown in the organization timezone.
 */
export function CorrectionForm({
  formId,
  date,
  sessions,
  onSubmit,
  reasonLabel = 'Reason',
  reasonDescription = 'Explain what happened. The reviewer and the audit trail will show this.',
  initialType,
  disabled,
}: CorrectionFormProps) {
  const orgTime = useOrgTime();
  const active = useMemo(() => sessions.filter((session) => !session.voidedAt), [sessions]);
  const allBreaks = useMemo(
    () => active.flatMap((session) => session.breaks.map((item) => ({ ...item, session }))),
    [active],
  );
  const defaultType = initialType ?? (active.length > 0 ? 'EDIT_SESSION' : 'ADD_SESSION');

  const form = useForm<CorrectionFormValues>({ defaultValues: emptyCorrectionValues(date, defaultType) });
  const { reset, setValue } = form;
  const errors = form.formState.errors;
  const [type, sessionId, breakId] = useWatch({ control: form.control, name: ['type', 'sessionId', 'breakId'] });

  const context = useMemo<Omit<CorrectionContext, 'nowMs'>>(
    () => ({
      sessions,
      toIso: orgTime.toIso,
      toLocal: (iso) => ({ date: orgTime.format(iso, 'yyyy-MM-dd'), time: orgTime.format(iso, 'HH:mm') }),
    }),
    [sessions, orgTime],
  );

  // A different day means a different set of sessions: start over.
  useEffect(() => {
    reset(emptyCorrectionValues(date, defaultType));
  }, [date, defaultType, reset]);

  /** Prefill the time fields from the chosen session or break. */
  const prefill = (start: string | null, end: string | null) => {
    const from = start ? context.toLocal(start) : { date, time: '' };
    const to = end ? context.toLocal(end) : { date: from.date, time: '' };
    setValue('startDate', from.date);
    setValue('startTime', from.time);
    setValue('endDate', to.date);
    setValue('endTime', to.time);
    form.clearErrors(['startDate', 'startTime', 'endDate', 'endTime']);
  };

  const sessionLabel = (session: WorkSession, index: number) =>
    `Session ${index + 1}: ${orgTime.time(session.startedAt)} – ${session.endedAt ? orgTime.time(session.endedAt) : 'in progress'}`;

  const typeOptions = (Object.keys(CHANGE_TYPE_LABELS) as CorrectionChange['type'][]).map((value) => ({
    value,
    label: CHANGE_TYPE_LABELS[value],
    disabled:
      (value !== 'ADD_SESSION' && active.length === 0) || (value === 'EDIT_BREAK' && allBreaks.length === 0),
  }));

  const submit = form.handleSubmit(async (values) => {
    const result = buildCorrection(values, { ...context, nowMs: currentTimeMs() });
    if (!result.ok) {
      const entries = Object.entries(result.errors) as [CorrectionField, string][];
      for (const [field, message] of entries) form.setError(field, { type: 'validate', message });
      const first = entries[0]?.[0];
      if (first) {
        try {
          form.setFocus(first);
        } catch {
          /* custom control without a focusable ref */
        }
      }
      return;
    }
    try {
      await onSubmit(result.change, result.reason);
    } catch (error) {
      applyServerErrors(form, error, { fieldMap: FIELD_MAP });
    }
  });

  const showTimes = type === 'ADD_SESSION' || (type === 'EDIT_SESSION' && sessionId) || (type === 'EDIT_BREAK' && breakId);

  return (
    <form id={formId} noValidate className="flex flex-col gap-4" onSubmit={(event) => void submit(event)}>
      <FormError>{errors.root?.server?.message}</FormError>

      <FormField label="What needs to change?" error={errors.type?.message}>
        <Controller
          control={form.control}
          name="type"
          render={({ field }) => (
            <Select
              value={field.value}
              disabled={disabled}
              options={typeOptions}
              onBlur={field.onBlur}
              onValueChange={(value) => {
                field.onChange(value);
                setValue('sessionId', '');
                setValue('breakId', '');
                prefill(null, null);
              }}
            />
          )}
        />
      </FormField>

      {(type === 'EDIT_SESSION' || type === 'VOID_SESSION') && (
        <FormField label="Work session" error={errors.sessionId?.message} required>
          <Controller
            control={form.control}
            name="sessionId"
            render={({ field }) => (
              <Select
                value={field.value}
                disabled={disabled}
                placeholder="Select a session"
                options={active.map((session, index) => ({ value: session.id, label: sessionLabel(session, index) }))}
                onBlur={field.onBlur}
                onValueChange={(value) => {
                  field.onChange(value);
                  form.clearErrors('sessionId');
                  const session = active.find((candidate) => candidate.id === value);
                  if (session && type === 'EDIT_SESSION') prefill(session.startedAt, session.endedAt);
                }}
              />
            )}
          />
        </FormField>
      )}

      {type === 'EDIT_BREAK' && (
        <FormField label="Break" error={errors.breakId?.message} required>
          <Controller
            control={form.control}
            name="breakId"
            render={({ field }) => (
              <Select
                value={field.value}
                disabled={disabled}
                placeholder="Select a break"
                options={allBreaks.map((item) => ({
                  value: item.id,
                  label: `${BREAK_TYPE_LABELS[item.breakType]}: ${orgTime.time(item.startedAt)} – ${item.endedAt ? orgTime.time(item.endedAt) : 'in progress'}`,
                }))}
                onBlur={field.onBlur}
                onValueChange={(value) => {
                  field.onChange(value);
                  form.clearErrors('breakId');
                  const item = allBreaks.find((candidate) => candidate.id === value);
                  if (item) prefill(item.startedAt, item.endedAt);
                }}
              />
            )}
          />
        </FormField>
      )}

      {type === 'VOID_SESSION' && (
        <p className="rounded-control bg-warning-soft px-3 py-2 text-sm text-warning-text">
          The session is kept in the history but no longer counts towards worked time.
        </p>
      )}

      {showTimes && (
        <fieldset className="flex flex-col gap-3" disabled={disabled}>
          <legend className="text-sm font-medium text-text">
            {type === 'ADD_SESSION' ? 'Session times' : 'Corrected times'}{' '}
            <span className="font-normal text-muted">({orgTime.timezone.replace(/_/g, ' ')})</span>
          </legend>
          <div className="grid grid-cols-2 gap-3">
            <FormField label="Start date" error={errors.startDate?.message}>
              <DateInput {...form.register('startDate')} />
            </FormField>
            <FormField label="Start time" error={errors.startTime?.message}>
              <Input type="time" {...form.register('startTime')} />
            </FormField>
            <FormField label="End date" error={errors.endDate?.message}>
              <DateInput {...form.register('endDate')} />
            </FormField>
            <FormField label="End time" error={errors.endTime?.message}>
              <Input type="time" {...form.register('endTime')} />
            </FormField>
          </div>
        </fieldset>
      )}

      <FormField label={reasonLabel} description={reasonDescription} error={errors.reason?.message} required>
        <Textarea rows={3} maxLength={REASON_MAX + 50} disabled={disabled} {...form.register('reason')} />
      </FormField>
    </form>
  );
}

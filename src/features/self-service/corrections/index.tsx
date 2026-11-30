import { useId, useMemo, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { ClipboardList, Plus } from 'lucide-react';
import { Route, Routes, useNavigate, useSearchParams } from 'react-router';
import {
  Button,
  ButtonLink,
  Card,
  CardBody,
  CardHeader,
  ConfirmDialog,
  DataTable,
  DateInput,
  EmptyState,
  EntityStatusBadge,
  ErrorState,
  FilterBar,
  FilterField,
  FormField,
  LoadingSkeleton,
  PageHeader,
  Pagination,
  Select,
  toast,
  type Column,
} from '@/components/ui';
import { attendanceApi, attendanceKeys, useAttendanceDay } from '@/features/attendance/shared/api';
import { CorrectionForm } from '@/features/attendance/shared/CorrectionForm';
import { describeChange } from '@/features/attendance/shared/format';
import { useApiMutation } from '@/hooks/useApiMutation';
import { useListQuery } from '@/hooks/useListQuery';
import { NotFoundPage } from '@/routes/pages/NotFoundPage';
import { api, getErrorMessage } from '@/services/api';
import { qk } from '@/services/query/queryKeys';
import { useOrgTime } from '@/state/auth';
import type { AttendanceDay, CorrectionChange, CorrectionRequest } from '@/types/api';

const STATUS_OPTIONS = [
  { value: '', label: 'All statuses' },
  { value: 'PENDING', label: 'Pending' },
  { value: 'APPROVED', label: 'Approved' },
  { value: 'REJECTED', label: 'Rejected' },
  { value: 'CANCELLED', label: 'Cancelled' },
];

function MyCorrectionsListPage() {
  const orgTime = useOrgTime();
  const list = useListQuery<CorrectionRequest, 'status'>({
    keys: qk.corrections,
    path: '/attendance/corrections',
    filters: ['status'],
    extraQuery: { scope: 'mine' },
  });
  const [cancelling, setCancelling] = useState<CorrectionRequest | null>(null);
  const [cancelError, setCancelError] = useState<string | null>(null);

  const cancel = useApiMutation({
    mutationFn: (request: CorrectionRequest) => attendanceApi.cancelCorrection(request.id),
    successMessage: 'Request cancelled',
    errorMessage: false,
    invalidate: [qk.corrections.all, qk.attendance.all],
    onSuccess: () => setCancelling(null),
    onError: (error) => setCancelError(getErrorMessage(error)),
  });

  const columns = useMemo<Column<CorrectionRequest>[]>(
    () => [
      {
        id: 'date',
        header: 'Work date',
        rowHeader: true,
        cell: (request) => orgTime.calendarDate(request.localWorkDate, 'EEE, d MMM yyyy'),
      },
      {
        id: 'change',
        header: 'Requested change',
        cell: (request) => (
          <div className="max-w-md min-w-48 whitespace-normal">
            <p>{describeChange(request.requestedChange, orgTime)}</p>
            <p className="text-xs text-muted">“{request.reason}”</p>
          </div>
        ),
      },
      {
        id: 'status',
        header: 'Status',
        cell: (request) => (
          <div className="flex max-w-xs flex-col items-start gap-1 whitespace-normal">
            <EntityStatusBadge status={request.status} />
            {request.reviewedBy && (
              <span className="text-xs text-muted">
                by {request.reviewedBy.fullName}
                {request.reviewNote ? ` — “${request.reviewNote}”` : ''}
              </span>
            )}
          </div>
        ),
      },
      {
        id: 'created',
        header: 'Requested',
        className: 'hidden md:table-cell',
        cell: (request) => orgTime.dateTime(request.createdAt),
      },
      {
        id: 'actions',
        header: <span className="sr-only">Actions</span>,
        align: 'right',
        cell: (request) =>
          request.status === 'PENDING' ? (
            <Button
              variant="secondary"
              size="sm"
              aria-label={`Cancel request for ${orgTime.calendarDate(request.localWorkDate)}`}
              onClick={() => {
                setCancelError(null);
                setCancelling(request);
              }}
            >
              Cancel
            </Button>
          ) : null,
      },
    ],
    [orgTime],
  );

  return (
    <>
      <PageHeader
        title="Correction Requests"
        description="Ask for a mistake in your attendance to be fixed. A manager reviews every request."
        actions={
          <ButtonLink to="/me/corrections/new" leftIcon={<Plus />}>
            New request
          </ButtonLink>
        }
      />
      <Card>
        <FilterBar label="Filter my requests" hasActiveFilters={list.hasActiveFilters} onReset={list.reset}>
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
          caption="My correction requests"
          columns={columns}
          rows={list.rows}
          rowKey={(request) => request.id}
          isLoading={list.isInitialLoading}
          isFetching={list.isRefreshing}
          error={list.query.error}
          onRetry={() => void list.query.refetch()}
          empty={
            list.hasActiveFilters ? (
              <EmptyState compact title="No requests with this status" />
            ) : (
              <EmptyState
                icon={<ClipboardList />}
                title="No correction requests yet"
                description="If a check-in, check-out or break is wrong or missing, request a correction and explain what happened."
                action={
                  <ButtonLink to="/me/corrections/new" leftIcon={<Plus />}>
                    New request
                  </ButtonLink>
                }
              />
            )
          }
        />
        <Pagination label="My requests" meta={list.meta} onPageChange={list.setPage} onPageSizeChange={list.setPageSize} />
      </Card>

      <ConfirmDialog
        open={cancelling !== null}
        onOpenChange={(open) => {
          if (!open) setCancelling(null);
        }}
        title="Cancel this request?"
        description={
          cancelling
            ? `Your request for ${orgTime.calendarDate(cancelling.localWorkDate)} will not be reviewed. You can submit a new one at any time.`
            : ''
        }
        confirmLabel="Cancel request"
        cancelLabel="Keep it"
        tone="danger"
        loading={cancel.isPending}
        error={cancelError}
        onConfirm={() => {
          setCancelError(null);
          if (cancelling) cancel.mutate(cancelling);
        }}
      />
    </>
  );
}

function NewCorrectionPage() {
  const orgTime = useOrgTime();
  const navigate = useNavigate();
  const formId = useId();
  const [searchParams, setSearchParams] = useSearchParams();
  const today = orgTime.today();
  const requested = searchParams.get('date');
  const date = requested && /^\d{4}-\d{2}-\d{2}$/.test(requested) && requested <= today ? requested : today;

  // The attendance day for that date (if any), then its sessions and breaks.
  const dayLookup = useQuery({
    queryKey: [...attendanceKeys.myList, 'by-date', date],
    queryFn: ({ signal }) =>
      api.list<AttendanceDay>('/attendance/me', { query: { from: date, to: date, pageSize: 1 }, signal }),
  });
  const dayId = dayLookup.data?.data[0]?.id;
  const detail = useAttendanceDay(dayId);
  const loading = dayLookup.isPending || (Boolean(dayId) && detail.isPending);
  const error = dayLookup.error ?? detail.error;

  const submit = useApiMutation({
    mutationFn: ({ change, reason }: { change: CorrectionChange; reason: string }) =>
      attendanceApi.createCorrection({ localWorkDate: date, change, reason }),
    errorMessage: false,
    invalidate: [qk.corrections.all, qk.attendance.all],
    onSuccess: () => {
      toast.success('Correction request sent for review');
      void navigate('/me/corrections');
    },
  });

  return (
    <div className="mx-auto w-full max-w-2xl">
      <PageHeader
        title="New correction request"
        back={{ to: '/me/corrections', label: 'Correction requests' }}
        description="Choose the work day, describe the change and explain why. Nothing changes until a manager approves it."
      />
      <Card>
        <CardHeader title="Work day" />
        <CardBody className="flex flex-col gap-5">
          <FormField
            label="Date"
            description="The work day the correction is about. For an overnight shift, use the date the shift started."
          >
            <DateInput
              value={date}
              max={today}
              onChange={(event) => {
                const value = event.target.value;
                if (value) setSearchParams({ date: value }, { replace: true });
              }}
            />
          </FormField>

          {loading ? (
            <LoadingSkeleton lines={4} label="Loading the day" />
          ) : error ? (
            <ErrorState
              compact
              error={error}
              onRetry={() => {
                void dayLookup.refetch();
                if (dayId) void detail.refetch();
              }}
            />
          ) : (
            <>
              <p className="rounded-control bg-surface-muted px-3 py-2 text-sm text-neutral-text">
                {detail.data
                  ? `${detail.data.sessions.filter((session) => !session.voidedAt).length} work session(s) recorded on ${orgTime.calendarDate(date)}.`
                  : `Nothing is recorded on ${orgTime.calendarDate(date)}. You can ask for a missing work session to be added.`}
              </p>
              <CorrectionForm
                formId={formId}
                date={date}
                sessions={detail.data?.sessions ?? []}
                disabled={submit.isPending}
                onSubmit={(change, reason) => submit.mutateAsync({ change, reason })}
              />
              <div className="flex flex-wrap gap-2">
                <Button type="submit" form={formId} loading={submit.isPending}>
                  Send request
                </Button>
                <ButtonLink to="/me/corrections" variant="secondary">
                  Cancel
                </ButtonLink>
              </div>
            </>
          )}
        </CardBody>
      </Card>
    </div>
  );
}

/** Feature root, mounted at `/me/corrections/*`. */
export default function MyCorrectionsFeature() {
  return (
    <Routes>
      <Route index element={<MyCorrectionsListPage />} />
      <Route path="new" element={<NewCorrectionPage />} />
      <Route
        path="*"
        element={<NotFoundPage backTo="/me/corrections" backLabel="Back to correction requests" />}
      />
    </Routes>
  );
}

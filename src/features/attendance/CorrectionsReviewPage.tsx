import { useId, useMemo, useState } from 'react';
import { Check, ClipboardCheck, X } from 'lucide-react';
import { Link } from 'react-router';
import {
  Button,
  Card,
  DataTable,
  EmptyState,
  EntityStatusBadge,
  FilterBar,
  FilterField,
  FormError,
  FormField,
  Modal,
  Pagination,
  Select,
  Textarea,
  toast,
  type Column,
} from '@/components/ui';
import { useListQuery } from '@/hooks/useListQuery';
import { getErrorMessage, isApiError } from '@/services/api';
import { qk } from '@/services/query/queryKeys';
import { useCurrentUser, useOrgTime, usePermissions } from '@/state/auth';
import type { CorrectionRequest } from '@/types/api';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { attendanceApi } from './shared/api';
import { describeChange } from './shared/format';

const STATUS_OPTIONS = [
  { value: '', label: 'All statuses' },
  { value: 'PENDING', label: 'Pending' },
  { value: 'APPROVED', label: 'Approved' },
  { value: 'REJECTED', label: 'Rejected' },
  { value: 'CANCELLED', label: 'Cancelled' },
];

type Decision = 'approve' | 'reject';

function ReviewModal({
  target,
  onClose,
}: {
  target: { request: CorrectionRequest; decision: Decision } | null;
  onClose: () => void;
}) {
  const orgTime = useOrgTime();
  const queryClient = useQueryClient();
  const formId = useId();
  const [note, setNote] = useState('');
  const [noteError, setNoteError] = useState<string | null>(null);
  const [serverError, setServerError] = useState<string | null>(null);
  const [seen, setSeen] = useState(target);
  if (seen !== target) {
    setSeen(target);
    setNote('');
    setNoteError(null);
    setServerError(null);
  }

  const refresh = () =>
    Promise.all(
      [qk.corrections.all, qk.attendance.all, qk.dashboard.all, qk.reports.all].map((queryKey) =>
        queryClient.invalidateQueries({ queryKey }),
      ),
    );

  const review = useMutation({
    mutationFn: ({ request, decision }: { request: CorrectionRequest; decision: Decision }) =>
      decision === 'approve'
        ? attendanceApi.approveCorrection(request.id, note.trim() || undefined)
        : attendanceApi.rejectCorrection(request.id, note.trim()),
    onSuccess: async (_data, { decision }) => {
      await refresh();
      toast.success(decision === 'approve' ? 'Request approved and applied' : 'Request rejected');
      onClose();
    },
    onError: async (error) => {
      if (isApiError(error) && error.is('CONFLICT')) {
        // Someone else decided it first, or the record changed: show the latest state.
        await refresh();
        toast.error('This request could not be reviewed', {
          description: getErrorMessage(error),
          requestId: error.requestId,
        });
        onClose();
        return;
      }
      if (isApiError(error) && error.is('VALIDATION_ERROR') && error.fieldErrors().note) {
        setNoteError(error.fieldErrors().note ?? null);
        return;
      }
      setServerError(getErrorMessage(error));
    },
  });

  const approving = target?.decision === 'approve';
  const request = target?.request;

  return (
    <Modal
      open={target !== null}
      onOpenChange={(open) => {
        if (!open) onClose();
      }}
      dismissible={!review.isPending}
      size="sm"
      title={approving ? 'Approve correction' : 'Reject correction'}
      description={
        request
          ? approving
            ? `The change is applied to ${request.employee.firstName} ${request.employee.lastName}'s record and added to its history.`
            : `${request.employee.firstName} ${request.employee.lastName} will see your note with the rejection.`
          : undefined
      }
      footer={
        <>
          <Button variant="secondary" onClick={onClose} disabled={review.isPending}>
            Cancel
          </Button>
          <Button type="submit" form={formId} variant={approving ? 'primary' : 'danger'} loading={review.isPending}>
            {approving ? 'Approve' : 'Reject'}
          </Button>
        </>
      }
    >
      {request && (
        <form
          id={formId}
          noValidate
          className="flex flex-col gap-4"
          onSubmit={(event) => {
            event.preventDefault();
            setServerError(null);
            if (!approving && note.trim().length === 0) {
              setNoteError('Explain why the request is rejected');
              return;
            }
            if (note.trim().length > 500) {
              setNoteError('Use at most 500 characters');
              return;
            }
            setNoteError(null);
            review.mutate(target);
          }}
        >
          <FormError>{serverError}</FormError>
          <div className="rounded-control bg-surface-muted p-3 text-sm">
            <p className="font-medium text-text">{describeChange(request.requestedChange, orgTime)}</p>
            <p className="mt-1 text-text">“{request.reason}”</p>
            <p className="mt-1 text-xs text-muted">Work date {orgTime.calendarDate(request.localWorkDate)}</p>
          </div>
          <FormField
            label={approving ? 'Note (optional)' : 'Reason for rejecting'}
            error={noteError}
            required={!approving}
          >
            <Textarea rows={3} value={note} onChange={(event) => setNote(event.target.value)} />
          </FormField>
        </form>
      )}
    </Modal>
  );
}

/** `/attendance/corrections` — correction requests the caller may review. */
export function CorrectionsReviewPage() {
  const orgTime = useOrgTime();
  const user = useCurrentUser();
  const { can } = usePermissions();
  const list = useListQuery<CorrectionRequest, 'status'>({
    keys: qk.corrections,
    path: '/attendance/corrections',
    filters: ['status'],
    defaultFilters: { status: 'PENDING' },
    extraQuery: { scope: 'review' },
  });
  const [target, setTarget] = useState<{ request: CorrectionRequest; decision: Decision } | null>(null);
  const canOpenDays = can('attendance:read');

  const columns = useMemo<Column<CorrectionRequest>[]>(
    () => [
      {
        id: 'employee',
        header: 'Employee',
        rowHeader: true,
        cell: (request) => (
          <div>
            <span>
              {request.employee.firstName} {request.employee.lastName}
            </span>
            <p className="font-mono text-xs font-normal text-muted">{request.employee.employeeCode}</p>
          </div>
        ),
      },
      {
        id: 'date',
        header: 'Work date',
        cell: (request) =>
          request.attendanceDayId && canOpenDays ? (
            <Link to={`/attendance/days/${request.attendanceDayId}`} className="whitespace-nowrap text-primary hover:underline">
              {orgTime.calendarDate(request.localWorkDate, 'EEE, d MMM')}
            </Link>
          ) : (
            <span className="whitespace-nowrap">{orgTime.calendarDate(request.localWorkDate, 'EEE, d MMM')}</span>
          ),
      },
      {
        id: 'change',
        header: 'Requested change',
        cell: (request) => (
          <div className="max-w-md min-w-56 whitespace-normal">
            <p>{describeChange(request.requestedChange, orgTime)}</p>
            <p className="text-xs text-muted">“{request.reason}”</p>
          </div>
        ),
      },
      {
        id: 'requested',
        header: 'Requested',
        className: 'hidden lg:table-cell',
        cell: (request) => (
          <div>
            <span className="whitespace-nowrap">{orgTime.dateTime(request.createdAt)}</span>
            <p className="text-xs text-muted">by {request.requestedBy.fullName}</p>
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
        id: 'actions',
        header: <span className="sr-only">Actions</span>,
        align: 'right',
        cell: (request) => {
          if (request.status !== 'PENDING') return null;
          // Nobody reviews their own request; the API refuses it as well.
          const own = request.requestedBy.id === user.id || request.employee.id === user.employee?.id;
          if (own) return <span className="text-xs text-muted">Your own request</span>;
          const who = `${request.employee.firstName} ${request.employee.lastName}`;
          return (
            <div className="flex justify-end gap-2">
              <Button
                size="sm"
                leftIcon={<Check />}
                aria-label={`Approve request of ${who}`}
                onClick={() => setTarget({ request, decision: 'approve' })}
              >
                Approve
              </Button>
              <Button
                size="sm"
                variant="danger-outline"
                leftIcon={<X />}
                aria-label={`Reject request of ${who}`}
                onClick={() => setTarget({ request, decision: 'reject' })}
              >
                Reject
              </Button>
            </div>
          );
        },
      },
    ],
    [orgTime, user.id, user.employee?.id, canOpenDays],
  );

  return (
    <>
      <Card>
        <FilterBar label="Filter correction requests" hasActiveFilters={list.hasActiveFilters} onReset={list.reset}>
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
          caption="Correction requests to review"
          columns={columns}
          rows={list.rows}
          rowKey={(request) => request.id}
          isLoading={list.isInitialLoading}
          isFetching={list.isRefreshing}
          error={list.query.error}
          onRetry={() => void list.query.refetch()}
          empty={
            <EmptyState
              compact
              icon={<ClipboardCheck />}
              title={list.params.filters.status === 'PENDING' ? 'Nothing waiting for review' : 'No requests match this filter'}
              description="Correction requests from employees in your scope appear here."
            />
          }
        />
        <Pagination label="Correction requests" meta={list.meta} onPageChange={list.setPage} onPageSizeChange={list.setPageSize} />
      </Card>
      <ReviewModal target={target} onClose={() => setTarget(null)} />
    </>
  );
}

import { useId, useState } from 'react';
import { PencilLine } from 'lucide-react';
import { useParams } from 'react-router';
import { Button, Card, ErrorState, LoadingSkeleton, Modal, PageHeader, toast } from '@/components/ui';
import { useApiMutation } from '@/hooks/useApiMutation';
import { NotFoundPage } from '@/routes/pages/NotFoundPage';
import { isApiError } from '@/services/api';
import { qk } from '@/services/query/queryKeys';
import { Can, useOrgTime } from '@/state/auth';
import type { AttendanceDayDetail, CorrectionChange } from '@/types/api';
import { attendanceApi, useAttendanceDay } from './shared/api';
import { CorrectionForm } from './shared/CorrectionForm';
import { DayDetail } from './shared/DayDetail';

function AdjustModal({ day, open, onOpenChange }: { day: AttendanceDayDetail; open: boolean; onOpenChange: (open: boolean) => void }) {
  const formId = useId();
  const adjust = useApiMutation({
    mutationFn: ({ change, reason }: { change: CorrectionChange; reason: string }) =>
      attendanceApi.adjust({ employeeId: day.employeeId, change, reason }),
    errorMessage: false,
    invalidate: [qk.attendance.all, qk.dashboard.all, qk.reports.all, qk.corrections.all],
    onSuccess: () => {
      toast.success('Attendance record adjusted');
      onOpenChange(false);
    },
  });

  return (
    <Modal
      open={open}
      onOpenChange={onOpenChange}
      dismissible={!adjust.isPending}
      title="Adjust attendance"
      description={`Change the record of ${day.employee.firstName} ${day.employee.lastName} directly. The change, your name and the reason are added to the history and the audit log.`}
      footer={
        <>
          <Button variant="secondary" onClick={() => onOpenChange(false)} disabled={adjust.isPending}>
            Cancel
          </Button>
          <Button type="submit" form={formId} loading={adjust.isPending}>
            Apply adjustment
          </Button>
        </>
      }
    >
      {open && (
        <CorrectionForm
          formId={formId}
          date={day.localWorkDate}
          sessions={day.sessions}
          disabled={adjust.isPending}
          reasonLabel="Reason for the adjustment"
          reasonDescription="Required. Shown in the history of this day and in the audit log."
          onSubmit={(change, reason) => adjust.mutateAsync({ change, reason })}
        />
      )}
    </Modal>
  );
}

/** `/attendance/days/:attendanceId` — one attendance day with its full history. */
export function AttendanceDayPage() {
  const { attendanceId } = useParams();
  const orgTime = useOrgTime();
  const query = useAttendanceDay(attendanceId);
  const [adjustOpen, setAdjustOpen] = useState(false);
  const back = { to: '/attendance', label: 'Attendance' };

  if (query.isPending) {
    return (
      <>
        <PageHeader title="Attendance day" back={back} />
        <Card className="p-5">
          <LoadingSkeleton lines={6} label="Loading attendance day" />
        </Card>
      </>
    );
  }
  if (query.isError) {
    if (isApiError(query.error) && query.error.is('NOT_FOUND')) {
      return (
        <NotFoundPage
          title="Attendance record not found"
          description="This record does not exist or is outside the records you are allowed to see."
          backTo="/attendance"
          backLabel="Back to attendance"
        />
      );
    }
    return (
      <>
        <PageHeader title="Attendance day" back={back} />
        <Card>
          <ErrorState error={query.error} onRetry={() => void query.refetch()} />
        </Card>
      </>
    );
  }

  const day = query.data;
  const name = `${day.employee.firstName} ${day.employee.lastName}`;
  return (
    <>
      <PageHeader
        title={name}
        documentTitle={`${name} · ${orgTime.calendarDate(day.localWorkDate)}`}
        description={`${orgTime.calendarDate(day.localWorkDate, 'EEEE, d MMMM yyyy')} · ${day.employee.employeeCode}${day.employee.departmentName ? ` · ${day.employee.departmentName}` : ''}`}
        back={back}
        actions={
          <Can permission="attendance:manage">
            <Button leftIcon={<PencilLine />} onClick={() => setAdjustOpen(true)}>
              Adjust record
            </Button>
          </Can>
        }
      />
      <DayDetail day={day} />
      <Can permission="attendance:manage">
        <AdjustModal day={day} open={adjustOpen} onOpenChange={setAdjustOpen} />
      </Can>
    </>
  );
}

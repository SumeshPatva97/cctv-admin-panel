import { useMemo } from 'react';
import { useQuery } from '@tanstack/react-query';
import { CalendarClock, KeyRound, UserRound } from 'lucide-react';
import {
  ButtonLink,
  Card,
  CardBody,
  CardHeader,
  DataTable,
  DescriptionItem,
  DescriptionList,
  EmptyState,
  EntityStatusBadge,
  ErrorState,
  LoadingSkeleton,
  PageHeader,
  StatusBadge,
  type Column,
} from '@/components/ui';
import { api, isApiError } from '@/services/api';
import { qk } from '@/services/query/queryKeys';
import { useCurrentUser, useOrgTime } from '@/state/auth';
import type { Employee, ShiftAssignment } from '@/types/api';

/** `/me/profile` — the signed-in user's own employee record (read-only). */
export default function MyProfilePage() {
  const user = useCurrentUser();
  const orgTime = useOrgTime();
  const today = orgTime.today();

  const profile = useQuery({
    queryKey: qk.employees.custom('me'),
    queryFn: ({ signal }) => api.get<Employee>('/employees/me', { signal }),
  });
  const employeeId = profile.data?.id;
  const assignments = useQuery({
    queryKey: qk.employees.sub(employeeId ?? '', 'shift-assignments'),
    queryFn: ({ signal }) => api.get<ShiftAssignment[]>(`/employees/${employeeId}/shift-assignments`, { signal }),
    enabled: Boolean(employeeId),
  });

  const columns = useMemo<Column<ShiftAssignment>[]>(
    () => [
      {
        id: 'shift',
        header: 'Shift',
        rowHeader: true,
        cell: (assignment) => (
          <span>
            {assignment.shift.name}{' '}
            <span className="text-xs font-normal text-muted">
              {assignment.shift.startLocalTime}–{assignment.shift.endLocalTime}
            </span>
          </span>
        ),
      },
      { id: 'from', header: 'From', cell: (assignment) => orgTime.calendarDate(assignment.effectiveFrom) },
      {
        id: 'to',
        header: 'To',
        cell: (assignment) => (assignment.effectiveTo ? orgTime.calendarDate(assignment.effectiveTo) : 'Ongoing'),
      },
      {
        id: 'period',
        header: 'Period',
        cell: (assignment) =>
          assignment.effectiveFrom > today ? (
            <StatusBadge tone="info">Upcoming</StatusBadge>
          ) : assignment.effectiveTo !== null && assignment.effectiveTo < today ? (
            <StatusBadge tone="neutral">Ended</StatusBadge>
          ) : (
            <StatusBadge tone="success">Current</StatusBadge>
          ),
      },
    ],
    [orgTime, today],
  );

  const header = (
    <PageHeader
      title="My Profile"
      description="Your employee record. Ask HR or your manager if something needs to change."
      actions={
        <ButtonLink to="/account/security" variant="secondary" leftIcon={<KeyRound />}>
          Password and two-factor
        </ButtonLink>
      }
    />
  );

  if (profile.isPending) {
    return (
      <>
        {header}
        <Card className="p-5">
          <LoadingSkeleton lines={6} label="Loading your profile" />
        </Card>
      </>
    );
  }

  if (profile.isError) {
    return (
      <>
        {header}
        <Card>
          {isApiError(profile.error) && profile.error.is('NOT_FOUND') ? (
            <EmptyState
              icon={<UserRound />}
              title="No employee record is linked to your login"
              description="Ask an administrator to link your login to your employee record so you can record attendance."
            />
          ) : (
            <ErrorState error={profile.error} onRetry={() => void profile.refetch()} />
          )}
        </Card>
      </>
    );
  }

  const employee = profile.data;
  return (
    <>
      {header}
      <div className="grid grid-cols-1 gap-5 lg:grid-cols-2">
        <Card>
          <CardHeader
            title={`${employee.firstName} ${employee.lastName}`}
            description={employee.jobTitle ?? undefined}
            action={<EntityStatusBadge status={employee.status} />}
          />
          <CardBody>
            <DescriptionList>
              <DescriptionItem label="Employee code">
                <span className="font-mono text-xs">{employee.employeeCode}</span>
              </DescriptionItem>
              <DescriptionItem label="Work email">{employee.email ?? '—'}</DescriptionItem>
              <DescriptionItem label="Phone">{employee.phone ?? '—'}</DescriptionItem>
              <DescriptionItem label="Hire date">{orgTime.calendarDate(employee.hireDate)}</DescriptionItem>
              <DescriptionItem label="Sign-in email">{user.email}</DescriptionItem>
              <DescriptionItem label="Two-factor authentication">
                <StatusBadge tone={user.mfaEnabled ? 'success' : 'neutral'}>{user.mfaEnabled ? 'On' : 'Off'}</StatusBadge>
              </DescriptionItem>
            </DescriptionList>
          </CardBody>
        </Card>

        <Card>
          <CardHeader title="Organization" />
          <CardBody>
            <DescriptionList>
              <DescriptionItem label="Department">{employee.department?.name ?? '—'}</DescriptionItem>
              <DescriptionItem label="Site">{employee.site?.name ?? '—'}</DescriptionItem>
              <DescriptionItem label="Manager">
                {employee.manager ? `${employee.manager.firstName} ${employee.manager.lastName}` : '—'}
              </DescriptionItem>
              <DescriptionItem label="Current shift">
                {employee.currentShift
                  ? `${employee.currentShift.name} (${employee.currentShift.startLocalTime}–${employee.currentShift.endLocalTime})`
                  : 'Not assigned'}
              </DescriptionItem>
            </DescriptionList>
          </CardBody>
        </Card>

        <Card className="lg:col-span-2">
          <CardHeader title="Shift assignments" description="Which shift you are scheduled on, and when." />
          <DataTable
            caption="My shift assignments"
            columns={columns}
            rows={assignments.data}
            rowKey={(assignment) => assignment.id}
            isLoading={assignments.isPending}
            error={assignments.error}
            onRetry={() => void assignments.refetch()}
            skeletonRows={2}
            empty={
              <EmptyState
                compact
                icon={<CalendarClock />}
                title="No shift assigned yet"
                description="You can still check in; lateness and scheduled hours are calculated once a shift is assigned."
              />
            }
          />
        </Card>
      </div>
    </>
  );
}

import { useMemo, useState, type ReactNode } from 'react';
import {
  CalendarClock,
  ChevronDown,
  Link2,
  Pencil,
  Trash2,
  Unlink,
  UserCheck,
  UserMinus,
  UserX,
} from 'lucide-react';
import { Link, useParams } from 'react-router';
import {
  Button,
  Card,
  CardBody,
  CardHeader,
  ConfirmDialog,
  DataTable,
  DescriptionItem,
  DescriptionList,
  DropdownMenu,
  DropdownMenuItem,
  EmptyState,
  EntityStatusBadge,
  ErrorState,
  IconButton,
  LoadingSkeleton,
  PageHeader,
  StatusBadge,
  type Column,
} from '@/components/ui';
import { useApiMutation } from '@/hooks/useApiMutation';
import { NotFoundPage } from '@/routes/pages/NotFoundPage';
import { getErrorMessage, isApiError } from '@/services/api';
import { qk } from '@/services/query/queryKeys';
import { useOrgTime, usePermissions } from '@/state/auth';
import type { Employee, EmployeeStatus, ShiftAssignment } from '@/types/api';
import { employeesApi, useEmployee, useShiftAssignments } from './api';
import { AssignShiftDialog, EmployeeStatusDialog, LinkLoginDialog } from './EmployeeDialogs';
import { EmployeeFormDrawer } from './EmployeeFormDrawer';

type Period = 'current' | 'upcoming' | 'ended';

function periodOf(assignment: ShiftAssignment, today: string): Period {
  if (assignment.effectiveFrom > today) return 'upcoming';
  if (assignment.effectiveTo !== null && assignment.effectiveTo < today) return 'ended';
  return 'current';
}

const PERIOD_BADGE: Record<Period, { tone: 'success' | 'info' | 'neutral'; label: string }> = {
  current: { tone: 'success', label: 'Current' },
  upcoming: { tone: 'info', label: 'Upcoming' },
  ended: { tone: 'neutral', label: 'Ended' },
};

function ShiftCard({ employee, canManage }: { employee: Employee; canManage: boolean }) {
  const orgTime = useOrgTime();
  const today = orgTime.today();
  const assignments = useShiftAssignments(employee.id);
  const [assignOpen, setAssignOpen] = useState(false);
  const [removing, setRemoving] = useState<ShiftAssignment | null>(null);
  const [removeError, setRemoveError] = useState<string | null>(null);

  const remove = useApiMutation({
    mutationFn: (assignment: ShiftAssignment) =>
      employeesApi.removeShiftAssignment(employee.id, assignment.id),
    successMessage: 'Upcoming assignment removed',
    errorMessage: false,
    invalidate: [qk.employees.all, qk.shifts.all],
    onSuccess: () => setRemoving(null),
    onError: (error) => setRemoveError(getErrorMessage(error)),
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
        cell: (assignment) =>
          assignment.effectiveTo ? orgTime.calendarDate(assignment.effectiveTo) : 'Ongoing',
      },
      {
        id: 'period',
        header: 'Period',
        cell: (assignment) => {
          const badge = PERIOD_BADGE[periodOf(assignment, today)];
          return <StatusBadge tone={badge.tone}>{badge.label}</StatusBadge>;
        },
      },
      ...(canManage
        ? [
            {
              id: 'actions',
              header: <span className="sr-only">Actions</span>,
              align: 'right' as const,
              cell: (assignment: ShiftAssignment) =>
                // Only future-dated assignments can be removed (contract §5).
                periodOf(assignment, today) === 'upcoming' ? (
                  <IconButton
                    label={`Remove upcoming ${assignment.shift.name} assignment`}
                    icon={<Trash2 />}
                    size="sm"
                    variant="danger"
                    onClick={() => {
                      setRemoveError(null);
                      setRemoving(assignment);
                    }}
                  />
                ) : null,
            },
          ]
        : []),
    ],
    [canManage, orgTime, today],
  );

  return (
    <Card>
      <CardHeader
        title="Shift"
        description={
          employee.currentShift
            ? `Currently on ${employee.currentShift.name}, ${employee.currentShift.startLocalTime}–${employee.currentShift.endLocalTime}`
            : 'No shift is assigned for today'
        }
        action={
          canManage && employee.status !== 'TERMINATED' ? (
            <Button
              variant="secondary"
              size="sm"
              leftIcon={<CalendarClock />}
              onClick={() => setAssignOpen(true)}
            >
              Assign shift
            </Button>
          ) : undefined
        }
      />
      <DataTable
        caption="Shift assignment history"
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
            title="No shift assignments yet"
            description={
              canManage
                ? 'Assign a shift so lateness and scheduled hours can be calculated.'
                : 'This employee has not been assigned to a shift.'
            }
          />
        }
      />

      {canManage && <AssignShiftDialog employee={employee} open={assignOpen} onOpenChange={setAssignOpen} />}
      <ConfirmDialog
        open={removing !== null}
        onOpenChange={(open) => {
          if (!open) setRemoving(null);
        }}
        title="Remove upcoming assignment"
        description={
          removing
            ? `Remove the ${removing.shift.name} assignment starting ${orgTime.calendarDate(removing.effectiveFrom)}? The employee keeps their earlier assignments.`
            : ''
        }
        confirmLabel="Remove"
        tone="danger"
        loading={remove.isPending}
        error={removeError}
        onConfirm={() => removing && remove.mutate(removing)}
      />
    </Card>
  );
}

function LoginCard({ employee, canManage }: { employee: Employee; canManage: boolean }) {
  const { can } = usePermissions();
  const [linkOpen, setLinkOpen] = useState(false);
  const [unlinkOpen, setUnlinkOpen] = useState(false);
  const [unlinkError, setUnlinkError] = useState<string | null>(null);

  const unlink = useApiMutation({
    mutationFn: () => employeesApi.update(employee.id, { userId: null }),
    successMessage: 'Login unlinked',
    errorMessage: false,
    invalidate: [qk.employees.all, qk.users.all],
    onSuccess: () => setUnlinkOpen(false),
    onError: (error) => setUnlinkError(getErrorMessage(error)),
  });

  return (
    <Card>
      <CardHeader
        title="Login"
        description="The user account this person signs in with to record attendance."
        action={
          canManage ? (
            employee.user ? (
              <Button
                variant="secondary"
                size="sm"
                leftIcon={<Unlink />}
                onClick={() => {
                  setUnlinkError(null);
                  setUnlinkOpen(true);
                }}
              >
                Unlink
              </Button>
            ) : can('users:read') ? (
              <Button variant="secondary" size="sm" leftIcon={<Link2 />} onClick={() => setLinkOpen(true)}>
                Link login
              </Button>
            ) : undefined
          ) : undefined
        }
      />
      <CardBody>
        {employee.user ? (
          <DescriptionList>
            <DescriptionItem label="Email">{employee.user.email}</DescriptionItem>
            <DescriptionItem label="Account status">
              <EntityStatusBadge status={employee.user.status} />
            </DescriptionItem>
          </DescriptionList>
        ) : (
          <p className="text-sm text-muted">
            No login is linked. Without one this person cannot check in or out themselves
            {canManage && !can('users:read') ? ' — ask a user administrator to link an account.' : '.'}
          </p>
        )}
      </CardBody>

      {canManage && can('users:read') && (
        <LinkLoginDialog employee={employee} open={linkOpen} onOpenChange={setLinkOpen} />
      )}
      <ConfirmDialog
        open={unlinkOpen}
        onOpenChange={setUnlinkOpen}
        title="Unlink login"
        description={`${employee.user?.email ?? 'This login'} will no longer be able to record attendance for ${employee.firstName} ${employee.lastName}. The user account itself is not changed.`}
        confirmLabel="Unlink"
        tone="danger"
        loading={unlink.isPending}
        error={unlinkError}
        onConfirm={() => unlink.mutate()}
      />
    </Card>
  );
}

export function EmployeeDetailPage() {
  const { employeeId } = useParams();
  const { can } = usePermissions();
  const orgTime = useOrgTime();
  const canManage = can('employees:manage');
  const query = useEmployee(employeeId);
  const [editOpen, setEditOpen] = useState(false);
  const [statusTarget, setStatusTarget] = useState<EmployeeStatus | null>(null);

  if (query.isPending) {
    return (
      <>
        <PageHeader title="Employee" back={{ to: '/employees', label: 'Employees' }} />
        <Card className="p-5">
          <LoadingSkeleton lines={6} label="Loading employee" />
        </Card>
      </>
    );
  }

  if (query.isError) {
    if (isApiError(query.error) && query.error.is('NOT_FOUND')) {
      return (
        <NotFoundPage
          title="Employee not found"
          description="This employee does not exist or is outside the records you are allowed to see."
          backTo="/employees"
          backLabel="Back to employees"
        />
      );
    }
    return (
      <>
        <PageHeader title="Employee" back={{ to: '/employees', label: 'Employees' }} />
        <Card>
          <ErrorState error={query.error} onRetry={() => void query.refetch()} />
        </Card>
      </>
    );
  }

  const employee = query.data;
  const name = `${employee.firstName} ${employee.lastName}`;
  const statusActions: { status: EmployeeStatus; label: string; icon: ReactNode; danger?: boolean }[] = [
    { status: 'ACTIVE', label: 'Reactivate', icon: <UserCheck /> },
    { status: 'INACTIVE', label: 'Deactivate', icon: <UserMinus /> },
    { status: 'TERMINATED', label: 'Terminate', icon: <UserX />, danger: true },
  ];

  return (
    <>
      <PageHeader
        title={name}
        documentTitle={name}
        back={{ to: '/employees', label: 'Employees' }}
        meta={<EntityStatusBadge status={employee.status} />}
        description={[employee.employeeCode, employee.jobTitle].filter(Boolean).join(' · ')}
        actions={
          canManage ? (
            <>
              <Button variant="secondary" leftIcon={<Pencil />} onClick={() => setEditOpen(true)}>
                Edit
              </Button>
              <DropdownMenu
                trigger={
                  <Button variant="secondary" rightIcon={<ChevronDown />}>
                    Change status
                  </Button>
                }
              >
                {statusActions
                  .filter((action) => action.status !== employee.status)
                  .map((action) => (
                    <DropdownMenuItem
                      key={action.status}
                      icon={action.icon}
                      tone={action.danger ? 'danger' : 'default'}
                      onSelect={() => setStatusTarget(action.status)}
                    >
                      {action.label}
                    </DropdownMenuItem>
                  ))}
              </DropdownMenu>
            </>
          ) : undefined
        }
      />

      <div className="grid grid-cols-1 gap-5 lg:grid-cols-2">
        <Card>
          <CardHeader title="Profile" />
          <CardBody>
            <DescriptionList>
              <DescriptionItem label="Employee code">
                <span className="font-mono text-xs">{employee.employeeCode}</span>
              </DescriptionItem>
              <DescriptionItem label="Job title">{employee.jobTitle ?? '—'}</DescriptionItem>
              <DescriptionItem label="Work email">
                {employee.email ? (
                  <a href={`mailto:${employee.email}`} className="text-primary hover:underline">
                    {employee.email}
                  </a>
                ) : (
                  '—'
                )}
              </DescriptionItem>
              <DescriptionItem label="Phone">{employee.phone ?? '—'}</DescriptionItem>
              <DescriptionItem label="Hire date">{orgTime.calendarDate(employee.hireDate)}</DescriptionItem>
              {employee.terminationDate && (
                <DescriptionItem label="Termination date">
                  {orgTime.calendarDate(employee.terminationDate)}
                </DescriptionItem>
              )}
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
                {employee.manager ? (
                  <Link to={`/employees/${employee.manager.id}`} className="text-primary hover:underline">
                    {employee.manager.firstName} {employee.manager.lastName}
                  </Link>
                ) : (
                  '—'
                )}
              </DescriptionItem>
              <DescriptionItem label="Record updated">{orgTime.dateTime(employee.updatedAt)}</DescriptionItem>
            </DescriptionList>
          </CardBody>
        </Card>

        <div className="lg:col-span-2">
          <ShiftCard employee={employee} canManage={canManage} />
        </div>

        <div className="lg:col-span-2">
          <LoginCard employee={employee} canManage={canManage} />
        </div>
      </div>

      {canManage && (
        <>
          <EmployeeFormDrawer open={editOpen} onOpenChange={setEditOpen} employee={employee} />
          <EmployeeStatusDialog
            employee={employee}
            target={statusTarget}
            onClose={() => setStatusTarget(null)}
          />
        </>
      )}
    </>
  );
}

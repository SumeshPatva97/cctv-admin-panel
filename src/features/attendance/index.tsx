import { Navigate, Outlet, Route, Routes } from 'react-router';
import { NavTabs, PageHeader } from '@/components/ui';
import { NotFoundPage } from '@/routes/pages/NotFoundPage';
import { RequirePermission, usePermissions } from '@/state/auth';
import { AttendanceDayPage } from './AttendanceDayPage';
import { AttendanceListPage } from './AttendanceListPage';
import { CorrectionsReviewPage } from './CorrectionsReviewPage';

function Layout() {
  const { can } = usePermissions();
  const tabs = [
    ...(can('attendance:read') ? [{ to: '/attendance', label: 'Attendance days', end: true }] : []),
    ...(can('corrections:review') ? [{ to: '/attendance/corrections', label: 'Correction requests' }] : []),
  ];
  return (
    <>
      <PageHeader
        title="Attendance"
        description="Recorded work days of the people in your scope, and the correction requests waiting for review."
      />
      <NavTabs label="Attendance sections" items={tabs} className="mb-5" />
      <Outlet />
    </>
  );
}

/** Feature root, mounted at `/attendance/*` (needs `attendance:read` or `corrections:review`). */
export default function AttendanceFeature() {
  const { can } = usePermissions();
  return (
    <Routes>
      <Route element={<Layout />}>
        <Route
          index
          element={can('attendance:read') ? <AttendanceListPage /> : <Navigate to="corrections" replace />}
        />
        <Route
          path="corrections"
          element={
            <RequirePermission anyOf={['corrections:review']}>
              <CorrectionsReviewPage />
            </RequirePermission>
          }
        />
      </Route>
      <Route
        path="days/:attendanceId"
        element={
          <RequirePermission anyOf={['attendance:read']}>
            <AttendanceDayPage />
          </RequirePermission>
        }
      />
      <Route path="*" element={<NotFoundPage backTo="/attendance" backLabel="Back to attendance" />} />
    </Routes>
  );
}

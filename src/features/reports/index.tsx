import { Outlet, Route, Routes, useSearchParams } from 'react-router';
import { NavTabs, PageHeader } from '@/components/ui';
import { NotFoundPage } from '@/routes/pages/NotFoundPage';
import { RequirePermission, usePermissions } from '@/state/auth';
import { AttendanceReport, CameraHealthReport, WorkingHoursReport } from './ReportTables';

function Layout() {
  const { can } = usePermissions();
  const [searchParams] = useSearchParams();
  // Keep the chosen period when switching between reports.
  const carried = new URLSearchParams();
  for (const key of ['from', 'to']) {
    const value = searchParams.get(key);
    if (value) carried.set(key, value);
  }
  const suffix = carried.size > 0 ? `?${carried.toString()}` : '';
  const tabs = [
    { to: `/reports${suffix}`, label: 'Attendance', end: true },
    { to: `/reports/working-hours${suffix}`, label: 'Working hours' },
    ...(can('cameras:read') ? [{ to: `/reports/camera-health${suffix}`, label: 'Camera health' }] : []),
  ];
  return (
    <>
      <PageHeader
        title="Reports"
        description="Attendance, working hours and camera health for a period of up to 92 days. Exports use the filters you have applied."
      />
      <NavTabs label="Reports" items={tabs} className="mb-5" />
      <Outlet />
    </>
  );
}

/** Feature root, mounted at `/reports/*` (needs `reports:view`). */
export default function ReportsFeature() {
  return (
    <Routes>
      <Route element={<Layout />}>
        <Route index element={<AttendanceReport />} />
        <Route path="working-hours" element={<WorkingHoursReport />} />
        <Route
          path="camera-health"
          element={
            <RequirePermission anyOf={['cameras:read']}>
              <CameraHealthReport />
            </RequirePermission>
          }
        />
        <Route path="*" element={<NotFoundPage backTo="/reports" backLabel="Back to reports" />} />
      </Route>
    </Routes>
  );
}

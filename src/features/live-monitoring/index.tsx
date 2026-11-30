import { Route, Routes } from 'react-router';
import { NotFoundPage } from '@/routes/pages/NotFoundPage';
import { LiveMonitoringPage } from './LiveMonitoringPage';

/** Feature root, mounted at `/live-monitoring/*` behind `cameras:view_live`. */
export default function LiveMonitoringFeature() {
  return (
    <Routes>
      <Route index element={<LiveMonitoringPage />} />
      <Route
        path="*"
        element={<NotFoundPage backTo="/live-monitoring" backLabel="Back to live monitoring" />}
      />
    </Routes>
  );
}

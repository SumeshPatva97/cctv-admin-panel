import { Route, Routes } from 'react-router';
import { NotFoundPage } from '@/routes/pages/NotFoundPage';
import { CameraDetailPage } from './CameraDetailPage';
import { CamerasListPage } from './CamerasListPage';

/** Feature root, mounted at `/cameras/*` behind `cameras:read`. */
export default function CamerasFeature() {
  return (
    <Routes>
      <Route index element={<CamerasListPage />} />
      <Route path=":cameraId" element={<CameraDetailPage />} />
      <Route path="*" element={<NotFoundPage backTo="/cameras" backLabel="Back to cameras" />} />
    </Routes>
  );
}

import { Route, Routes } from 'react-router';
import { NotFoundPage } from '@/routes/pages/NotFoundPage';
import { EmployeeDetailPage } from './EmployeeDetailPage';
import { EmployeesListPage } from './EmployeesListPage';

/** Feature root, mounted at `/employees/*`. */
export default function EmployeesFeature() {
  return (
    <Routes>
      <Route index element={<EmployeesListPage />} />
      <Route path=":employeeId" element={<EmployeeDetailPage />} />
      <Route path="*" element={<NotFoundPage backTo="/employees" backLabel="Back to employees" />} />
    </Routes>
  );
}

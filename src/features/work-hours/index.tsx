import { PageHeader } from '@/components/ui';
import { WorkingHoursReport } from '@/features/reports/ReportTables';

/** Feature root, mounted at `/working-hours/*`: worked, scheduled and overtime hours per employee. */
export default function WorkHoursFeature() {
  return (
    <>
      <PageHeader
        title="Working Hours"
        description="Worked, scheduled and overtime hours per employee for a period of up to 92 days."
      />
      <WorkingHoursReport />
    </>
  );
}

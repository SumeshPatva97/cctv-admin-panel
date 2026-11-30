import { FeaturePlaceholder } from '@/components/layout/FeaturePlaceholder';

/**
 * Feature root for "Shifts", mounted by the central router at its navigation path with a
 * trailing `/*`. Replace this placeholder with the real screen(s); render nested
 * `<Routes>` here for sub-pages. Do not edit `src/routes` — the route, navigation entry
 * and permission guard already exist.
 */
export default function ShiftsFeature() {
  return (
    <FeaturePlaceholder
      title="Shifts"
      description="Define shifts, working days, grace periods and break policies."
    />
  );
}

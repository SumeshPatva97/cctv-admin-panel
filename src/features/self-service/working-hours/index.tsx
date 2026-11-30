import { FeaturePlaceholder } from '@/components/layout/FeaturePlaceholder';

/**
 * Feature root for "Working Hours", mounted by the central router at its navigation path with a
 * trailing `/*`. Replace this placeholder with the real screen(s); render nested
 * `<Routes>` here for sub-pages. Do not edit `src/routes` — the route, navigation entry
 * and permission guard already exist.
 */
export default function MyWorkingHoursFeature() {
  return <FeaturePlaceholder title="Working Hours" description="Your worked hours and totals." />;
}

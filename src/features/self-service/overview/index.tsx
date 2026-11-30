import { FeaturePlaceholder } from '@/components/layout/FeaturePlaceholder';

/**
 * Feature root for "Overview", mounted by the central router at its navigation path with a
 * trailing `/*`. Replace this placeholder with the real screen(s); render nested
 * `<Routes>` here for sub-pages. Do not edit `src/routes` — the route, navigation entry
 * and permission guard already exist.
 */
export default function MyOverviewFeature() {
  return (
    <FeaturePlaceholder
      title="Overview"
      description="Today's shift, your current status and check-in / check-out."
    />
  );
}

import { FeaturePlaceholder } from '@/components/layout/FeaturePlaceholder';

/**
 * Feature root for "Live Monitoring", mounted by the central router at its navigation path with a
 * trailing `/*`. Replace this placeholder with the real screen(s); render nested
 * `<Routes>` here for sub-pages. Do not edit `src/routes` — the route, navigation entry
 * and permission guard already exist.
 */
export default function LiveMonitoringFeature() {
  return (
    <FeaturePlaceholder
      title="Live Monitoring"
      description="Watch live video from the cameras you are authorised to view."
    />
  );
}

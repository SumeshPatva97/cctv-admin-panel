import { FeaturePlaceholder } from '@/components/layout/FeaturePlaceholder';

/**
 * Feature root for "Cameras", mounted by the central router at its navigation path with a
 * trailing `/*`. Replace this placeholder with the real screen(s); render nested
 * `<Routes>` here for sub-pages. Do not edit `src/routes` — the route, navigation entry
 * and permission guard already exist.
 */
export default function CamerasFeature() {
  return (
    <FeaturePlaceholder
      title="Cameras"
      description="Register cameras, check their health and manage who can view them."
    />
  );
}

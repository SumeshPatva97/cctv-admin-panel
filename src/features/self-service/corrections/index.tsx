import { FeaturePlaceholder } from '@/components/layout/FeaturePlaceholder';

/**
 * Feature root for "Correction Requests", mounted by the central router at its navigation path with a
 * trailing `/*`. Replace this placeholder with the real screen(s); render nested
 * `<Routes>` here for sub-pages. Do not edit `src/routes` — the route, navigation entry
 * and permission guard already exist.
 */
export default function MyCorrectionsFeature() {
  return (
    <FeaturePlaceholder
      title="Correction Requests"
      description="Request a correction to your attendance and track its review."
    />
  );
}

import { Navigate, Outlet, Route, Routes } from 'react-router';
import { NavTabs, PageHeader } from '@/components/ui';
import { NotFoundPage } from '@/routes/pages/NotFoundPage';
import { RequirePermission, usePermissions } from '@/state/auth';
import { OrganizationTab } from './OrganizationTab';
import { SitesTab } from './SitesTab';

function Layout() {
  const { can } = usePermissions();
  const tabs = [
    ...(can('settings:read') ? [{ to: '/settings/organization', label: 'Organization' }] : []),
    ...(can('sites:read') ? [{ to: '/settings/sites', label: 'Sites' }] : []),
  ];
  return (
    <>
      <PageHeader
        title="Settings"
        description="Organization profile, attendance defaults and the sites you operate."
      />
      <NavTabs label="Settings sections" items={tabs} className="mb-5" />
      <Outlet />
    </>
  );
}

/** Feature root, mounted at `/settings/*`. */
export default function SettingsFeature() {
  const { can } = usePermissions();
  return (
    <Routes>
      <Route element={<Layout />}>
        <Route index element={<Navigate to={can('settings:read') ? 'organization' : 'sites'} replace />} />
        <Route
          path="organization"
          element={
            <RequirePermission anyOf={['settings:read']}>
              <OrganizationTab />
            </RequirePermission>
          }
        />
        <Route
          path="sites"
          element={
            <RequirePermission anyOf={['sites:read']}>
              <SitesTab />
            </RequirePermission>
          }
        />
        <Route path="*" element={<NotFoundPage backTo="/settings" backLabel="Back to Settings" />} />
      </Route>
    </Routes>
  );
}

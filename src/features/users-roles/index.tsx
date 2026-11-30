import { Navigate, Outlet, Route, Routes, useLocation } from 'react-router';
import { NavTabs, PageHeader } from '@/components/ui';
import { NotFoundPage } from '@/routes/pages/NotFoundPage';
import { RequirePermission, usePermissions } from '@/state/auth';
import { RoleEditorPage } from './RoleEditorPage';
import { RolesTab } from './RolesTab';
import { UsersTab } from './UsersTab';

function Layout() {
  const { can } = usePermissions();
  const { pathname } = useLocation();
  const tabs = [
    ...(can('users:read') ? [{ to: '/users-roles/users', label: 'Users' }] : []),
    ...(can('roles:read') ? [{ to: '/users-roles/roles', label: 'Roles' }] : []),
  ];
  const onRoleEditor = /^\/users-roles\/roles\/.+/.test(pathname);

  return (
    <>
      <PageHeader
        title="Users & Roles"
        documentTitle={onRoleEditor ? false : 'Users & Roles'}
        description="Manage who can sign in and what each role is allowed to do."
        back={onRoleEditor ? { to: '/users-roles/roles', label: 'All roles' } : undefined}
      />
      {!onRoleEditor && <NavTabs label="Users and roles sections" items={tabs} className="mb-5" />}
      <Outlet />
    </>
  );
}

/** Feature root, mounted at `/users-roles/*`. */
export default function UsersRolesFeature() {
  const { can } = usePermissions();
  return (
    <Routes>
      <Route element={<Layout />}>
        <Route index element={<Navigate to={can('users:read') ? 'users' : 'roles'} replace />} />
        <Route
          path="users"
          element={
            <RequirePermission anyOf={['users:read']}>
              <UsersTab />
            </RequirePermission>
          }
        />
        <Route element={<RequirePermission anyOf={['roles:read']} />}>
          <Route path="roles" element={<RolesTab />} />
          <Route
            path="roles/new"
            element={
              <RequirePermission anyOf={['roles:manage']}>
                <RoleEditorPage mode="create" />
              </RequirePermission>
            }
          />
          <Route path="roles/:roleId" element={<RoleEditorPage mode="edit" />} />
        </Route>
        <Route path="*" element={<NotFoundPage backTo="/users-roles" backLabel="Back to Users & Roles" />} />
      </Route>
    </Routes>
  );
}

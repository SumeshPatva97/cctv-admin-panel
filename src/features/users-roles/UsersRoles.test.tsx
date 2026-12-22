import { screen, waitFor, within } from '@testing-library/react';
import { http } from 'msw';
import { describe, expect, it } from 'vitest';
import { ROLE_IDS, apiUrl, renderApp, server, signInAs } from '@/test';
import type { UpdateRoleRequest } from '@/types/api';
import { buildPermissionMatrix } from './permissionGroups';

const CUSTOM_ROLE = `/users-roles/roles/${ROLE_IDS.SITE_SUPERVISOR}`;
const SYSTEM_ROLE = `/users-roles/roles/${ROLE_IDS.MANAGER}`;

async function matrix() {
  return screen.findByRole('table', { name: 'Permissions granted by this role, by area' });
}

describe('role permission editor', () => {
  it('shows the current permissions of a custom role in the matrix', async () => {
    signInAs('superadmin');
    renderApp(CUSTOM_ROLE);
    const table = await matrix();

    expect(screen.getByRole('heading', { level: 2, name: 'Site Supervisor' })).toBeInTheDocument();
    expect(within(table).getByRole('checkbox', { name: 'Employees: View' })).toBeChecked();
    expect(within(table).getByRole('checkbox', { name: 'Employees: Manage' })).not.toBeChecked();
    expect(within(table).getByRole('checkbox', { name: 'Attendance: Record own' })).toBeChecked();
    expect(within(table).getByRole('checkbox', { name: 'Cameras: Watch live' })).not.toBeChecked();
    expect(
      screen.getByText('5 of 25 selected. The API enforces these on every request.'),
    ).toBeInTheDocument();
    // Nothing changed yet.
    expect(screen.getByRole('button', { name: 'Save changes' })).toBeDisabled();
  });

  it('saves toggled permissions with PATCH and reflects the server state', async () => {
    signInAs('superadmin');
    let patched: UpdateRoleRequest | undefined;
    server.use(
      http.patch(apiUrl('/roles/:roleId'), async ({ request }) => {
        patched = (await request.clone().json()) as UpdateRoleRequest;
        return undefined; // fall through to the real mock handler
      }),
    );
    const { user } = renderApp(CUSTOM_ROLE);
    const table = await matrix();

    await user.click(within(table).getByRole('checkbox', { name: 'Employees: Manage' }));
    await user.click(within(table).getByRole('checkbox', { name: 'Cameras: View' }));
    await user.click(screen.getByRole('button', { name: 'Save changes' }));

    expect(await screen.findByText('Site Supervisor saved')).toBeInTheDocument();
    expect(patched?.permissions).toEqual([
      'dashboard:view',
      'employees:read',
      'employees:manage',
      'attendance:self',
      'attendance:read',
    ]);
    await waitFor(() => expect(screen.getByRole('button', { name: 'Save changes' })).toBeDisabled());
    expect(within(await matrix()).getByRole('checkbox', { name: 'Employees: Manage' })).toBeChecked();
    expect(within(await matrix()).getByRole('checkbox', { name: 'Cameras: View' })).not.toBeChecked();
  });

  it('selects and clears a whole area, and can discard unsaved changes', async () => {
    signInAs('superadmin');
    const { user } = renderApp(CUSTOM_ROLE);
    const table = await matrix();

    await user.click(within(table).getByRole('button', { name: 'Select all Cameras permissions' }));
    expect(within(table).getByRole('checkbox', { name: 'Cameras: Manage' })).toBeChecked();
    expect(within(table).getByRole('checkbox', { name: 'Cameras: Watch live' })).toBeChecked();
    expect(screen.getByText(/^7 of 25 selected/)).toBeInTheDocument();

    await user.click(within(table).getByRole('button', { name: 'Clear all Cameras permissions' }));
    expect(within(table).getByRole('checkbox', { name: 'Cameras: View' })).not.toBeChecked();

    await user.click(screen.getByRole('button', { name: 'Discard changes' }));
    expect(within(table).getByRole('checkbox', { name: 'Cameras: View' })).toBeChecked();
    expect(screen.getByText(/^5 of 25 selected/)).toBeInTheDocument();
  });

  it('refuses to save a role without permissions', async () => {
    signInAs('superadmin');
    const { user } = renderApp(CUSTOM_ROLE);
    const table = await matrix();

    for (const name of [
      'Dashboard: View',
      'Employees: View',
      'Attendance: View',
      'Attendance: Record own',
      'Cameras: View',
    ]) {
      await user.click(within(table).getByRole('checkbox', { name }));
    }
    await user.click(screen.getByRole('button', { name: 'Save changes' }));

    expect(await screen.findByText('Select at least one permission')).toBeInTheDocument();
  });

  it('renders system roles read-only', async () => {
    signInAs('superadmin');
    renderApp(SYSTEM_ROLE);
    const table = await matrix();

    expect(screen.getByText('System role — read only.')).toBeInTheDocument();
    for (const checkbox of within(table).getAllByRole('checkbox')) expect(checkbox).toBeDisabled();
    expect(within(table).getByRole('checkbox', { name: 'Attendance: Review corrections' })).toBeChecked();
    expect(screen.getByLabelText(/^Name/)).toHaveAttribute('readonly');
    expect(screen.queryByRole('button', { name: 'Save changes' })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Delete role' })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /Select all/ })).not.toBeInTheDocument();
  });

  it('is read-only for users without roles:manage (admin, auditor)', async () => {
    signInAs('admin');
    renderApp(CUSTOM_ROLE);
    const table = await matrix();

    for (const checkbox of within(table).getAllByRole('checkbox')) expect(checkbox).toBeDisabled();
    expect(screen.getByText(/your own role does not allow changing it/)).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Save changes' })).not.toBeInTheDocument();
  });

  it('creates a custom role and opens it', async () => {
    signInAs('superadmin');
    const { user, router } = renderApp('/users-roles/roles');
    await user.click(await screen.findByRole('link', { name: 'Create role' }));

    const table = await matrix();
    await user.type(screen.getByLabelText(/^Name/), 'Report Viewer');
    await user.click(within(table).getByRole('checkbox', { name: 'Reports: View' }));
    await user.click(within(table).getByRole('checkbox', { name: 'Reports: Export CSV' }));
    await user.click(screen.getByRole('button', { name: 'Create role' }));

    expect(await screen.findByText('Report Viewer created')).toBeInTheDocument();
    await waitFor(() =>
      expect(router.state.location.pathname).toMatch(/^\/users-roles\/roles\/[0-9a-f-]{36}$/),
    );
    expect(await screen.findByRole('heading', { level: 2, name: 'Report Viewer' })).toBeInTheDocument();
    expect(screen.getByText('Assigned to 0 users')).toBeInTheDocument();
  });

  it('explains why a role that is still assigned cannot be deleted', async () => {
    signInAs('superadmin');
    const { user, router } = renderApp(CUSTOM_ROLE);
    await matrix();

    await user.click(screen.getByRole('button', { name: 'Delete role' }));
    const dialog = await screen.findByRole('alertdialog', { name: 'Delete role' });
    await user.click(within(dialog).getByRole('button', { name: 'Delete role' }));

    expect(await within(dialog).findByRole('alert')).toHaveTextContent('This role is assigned to 1 user.');
    expect(router.state.location.pathname).toBe(CUSTOM_ROLE);
  });
});

describe('permission matrix layout', () => {
  it('groups keys by area and folds corrections into attendance', () => {
    const rows = buildPermissionMatrix([
      { key: 'attendance:self', description: 'a' },
      { key: 'attendance:read', description: 'b' },
      { key: 'attendance:manage', description: 'c' },
      { key: 'corrections:review', description: 'd' },
      { key: 'reports:view', description: 'e' },
      { key: 'future:thing', description: 'f' },
    ]);
    expect(rows.map((row) => row.label)).toEqual(['Attendance', 'Reports', 'Future']);
    expect(rows[0]!.cells.view.map((cell) => cell.key)).toEqual(['attendance:read']);
    expect(rows[0]!.cells.manage.map((cell) => cell.key)).toEqual(['attendance:manage']);
    expect(rows[0]!.cells.additional.map((cell) => cell.key)).toEqual([
      'attendance:self',
      'corrections:review',
    ]);
    expect(rows[2]!.cells.additional[0]).toMatchObject({ key: 'future:thing', label: 'Thing' });
  });
});

describe('users', () => {
  it('lists users with their roles and offers management actions to admins', async () => {
    signInAs('admin');
    const { user } = renderApp('/users-roles');
    const table = await screen.findByRole('table', { name: 'Users' });
    await waitFor(() => expect(within(table).getAllByRole('rowheader').length).toBe(9));

    const row = within(table).getByRole('row', { name: /Dev Kapoor/ });
    expect(row).toHaveTextContent('Site Supervisor · Warehouse North');
    expect(row).toHaveTextContent('Disabled');

    await user.click(within(row).getByRole('button', { name: 'Actions for Dev Kapoor' }));
    expect(await screen.findByRole('menuitem', { name: 'Enable' })).toBeInTheDocument();
    expect(screen.getByRole('menuitem', { name: 'Reset password' })).toBeInTheDocument();
    expect(screen.getByRole('menuitem', { name: 'Reset two-factor' })).toHaveAttribute(
      'aria-disabled',
      'true',
    );
  });

  it('does not let you disable your own account', async () => {
    signInAs('admin');
    const { user } = renderApp('/users-roles/users?q=arjun');
    const row = await screen.findByRole('row', { name: /Arjun Mehta/ });
    await user.click(within(row).getByRole('button', { name: 'Actions for Arjun Mehta' }));

    expect(await screen.findByRole('menuitem', { name: 'Disable' })).toHaveAttribute('aria-disabled', 'true');
  });

  it('creates a user and maps a duplicate-email conflict onto the email field', async () => {
    signInAs('admin');
    const { user } = renderApp('/users-roles/users');
    await user.click(await screen.findByRole('button', { name: 'Add user' }));
    const drawer = await screen.findByRole('dialog', { name: 'Add user' });

    await user.type(within(drawer).getByLabelText(/^Email/), 'auditor@demo.local');
    await user.type(within(drawer).getByLabelText(/^Full name/), 'Second Auditor');
    await user.click(within(drawer).getByRole('button', { name: 'Generate' }));
    expect((within(drawer).getByLabelText(/^Temporary password/) as HTMLInputElement).value).toHaveLength(16);
    await user.click(within(drawer).getByRole('combobox', { name: 'Role 1' }));
    await user.click(await screen.findByRole('option', { name: 'Auditor' }));
    await user.click(within(drawer).getByRole('button', { name: 'Add user' }));

    const email = within(drawer).getByLabelText(/^Email/);
    await waitFor(() => expect(email).toHaveAccessibleDescription(/A user with this e-mail address already exists/));

    await user.clear(email);
    await user.type(email, 'auditor2@demo.local');
    await user.click(within(drawer).getByRole('button', { name: 'Add user' }));

    expect(await screen.findByText('Second Auditor created')).toBeInTheDocument();
    const created = await screen.findByRole('row', { name: /Second Auditor/ });
    expect(created).toHaveTextContent('Must change password');
  });

  it('shows the privilege-ceiling refusal in the form when an Admin grants Super Admin', async () => {
    signInAs('admin');
    const { user } = renderApp('/users-roles/users');
    await user.click(await screen.findByRole('button', { name: 'Add user' }));
    const drawer = await screen.findByRole('dialog', { name: 'Add user' });

    await user.type(within(drawer).getByLabelText(/^Email/), 'climber@example.test');
    await user.type(within(drawer).getByLabelText(/^Full name/), 'Climber');
    await user.click(within(drawer).getByRole('button', { name: 'Generate' }));
    await user.click(within(drawer).getByRole('combobox', { name: 'Role 1' }));
    await user.click(await screen.findByRole('option', { name: 'Super Admin' }));
    await user.click(within(drawer).getByRole('button', { name: 'Add user' }));

    expect(await within(drawer).findByRole('alert')).toHaveTextContent(
      'You cannot grant or revoke the role "Super Admin" because it exceeds your own permissions',
    );
    expect(screen.getByRole('dialog', { name: 'Add user' })).toBeInTheDocument();
  });

  it('hides management actions from read-only users', async () => {
    signInAs('auditor');
    renderApp('/users-roles/users');
    const table = await screen.findByRole('table', { name: 'Users' });
    await waitFor(() => expect(within(table).getAllByRole('rowheader').length).toBe(9));

    expect(screen.queryByRole('button', { name: 'Add user' })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /^Actions for/ })).not.toBeInTheDocument();
  });
});

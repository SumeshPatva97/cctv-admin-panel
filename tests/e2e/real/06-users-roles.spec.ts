import { ApiSession } from './support/api';
import { NEW_PASSWORD, createLogin, type RoleRecord } from './support/data';
import { API_BASE, RUN_ID, SEED_USERS, unique } from './support/env';
import { expect, expectToast, navLinks, signIn, signInWithForm, test, trackErrors } from './support/fixtures';

interface StoredUser {
  id: string;
  email: string;
  fullName: string;
  status: string;
  mustChangePassword: boolean;
  roles: { key: string | null; name: string; siteId: string | null }[];
}

/** What the API answers to a `fetch` made by the page itself (cookies included). */
async function fetchStatus(page: import('@playwright/test').Page, path: string): Promise<number> {
  return page.evaluate(
    async (url) => (await fetch(url, { credentials: 'include' })).status,
    `${API_BASE}${path}`,
  );
}

test.describe('users, roles and permissions', () => {
  test('an administrator creates a user with a role; the first sign-in forces a new password', async ({
    page,
    admin,
    secondBrowser,
  }) => {
    test.slow();
    const errors = trackErrors(page);
    const fullName = unique('Uma Newuser');
    const email = `e2e.ui.${RUN_ID.toLowerCase()}@example.test`;

    await signIn(page, 'admin', '/users-roles/users');
    const table = page.getByRole('table', { name: 'Users' });
    await expect(table).toBeVisible();

    await page.getByRole('button', { name: 'Add user' }).click();
    const drawer = page.getByRole('dialog', { name: 'Add user' });
    await drawer.getByLabel(/^Full name/).fill(fullName);
    await drawer.getByRole('button', { name: 'Generate' }).click();
    const temporary = await drawer.getByLabel(/^Temporary password/).inputValue();
    expect(temporary.length).toBeGreaterThanOrEqual(10);
    await drawer.getByRole('combobox', { name: 'Role 1', exact: true }).click();
    await page.getByRole('option', { name: 'Auditor' }).click();

    // An e-mail that is taken: the API's 409 is explained on the field.
    await drawer.getByLabel(/^Email/).fill(SEED_USERS.auditor);
    await drawer.getByRole('button', { name: 'Add user' }).click();
    await expect(drawer.getByLabel(/^Email/)).toHaveAccessibleDescription(/already exists/);

    await drawer.getByLabel(/^Email/).fill(email);
    await drawer.getByRole('button', { name: 'Add user' }).click();
    await expectToast(page, `${fullName} created`);
    await expect(drawer).toBeHidden();

    const stored = (await admin.list<StoredUser>('/users', { q: email })).data;
    expect(stored).toHaveLength(1);
    expect(stored[0]).toMatchObject({ email, fullName, status: 'ACTIVE', mustChangePassword: true });
    expect(stored[0]!.roles.map((role) => `${role.key}@${role.siteId ?? 'org'}`)).toEqual(['AUDITOR@org']);

    await page.getByRole('searchbox', { name: 'Search' }).fill(email);
    await expect(table.getByRole('rowheader')).toHaveCount(1);
    await expect(table.getByRole('row').nth(1)).toContainText('Auditor');

    // The new person signs in on their own device with the temporary password.
    const device = await secondBrowser();
    await device.page.goto('/login');
    await signInWithForm(device.page, email, temporary);
    await expect(device.page).toHaveURL(/\/account\/security$/);
    // Until the password is changed the API refuses everything else, whatever the role.
    expect(await fetchStatus(device.page, '/audit-logs')).toBe(403);

    const form = device.page.getByRole('form', { name: 'Password' });
    await form.getByLabel('Current password').fill(temporary);
    await form.getByLabel(/^New password/).fill(NEW_PASSWORD);
    await form.getByLabel('Confirm new password').fill(NEW_PASSWORD);
    await form.getByRole('button', { name: 'Change password' }).click();
    await expectToast(device.page, 'Password changed. Other devices have been signed out.');

    // Now the granted role applies: an auditor reads the audit log and cannot manage users.
    await device.page
      .getByRole('navigation', { name: 'Main' })
      .getByRole('link', { name: 'Audit Logs' })
      .click();
    await expect(device.page.getByRole('table', { name: 'Audit log entries' })).toBeVisible();
    await device.page.goto('/users-roles/users');
    await expect(device.page.getByRole('table', { name: 'Users' })).toBeVisible();
    await expect(device.page.getByRole('button', { name: 'Add user' })).toHaveCount(0);

    expect((await admin.get<StoredUser>(`/users/${stored[0]!.id}`)).mustChangePassword).toBe(false);
    expect(errors).toEqual([]);
  });

  test('the privilege ceiling is explained in the form instead of failing silently', async ({
    page,
    admin,
  }) => {
    const errors = trackErrors(page);
    const email = `e2e.ceiling.${RUN_ID.toLowerCase()}@example.test`;
    await signIn(page, 'admin', '/users-roles/users');
    const table = page.getByRole('table', { name: 'Users' });
    await expect(table).toBeVisible();

    // An Admin may not hand out the Super Admin role…
    await page.getByRole('button', { name: 'Add user' }).click();
    const add = page.getByRole('dialog', { name: 'Add user' });
    await add.getByLabel(/^Email/).fill(email);
    await add.getByLabel(/^Full name/).fill('Ceiling Attempt');
    await add.getByRole('button', { name: 'Generate' }).click();
    await add.getByRole('combobox', { name: 'Role 1', exact: true }).click();
    await page.getByRole('option', { name: 'Super Admin' }).click();
    await add.getByRole('button', { name: 'Add user' }).click();
    await expect(add.getByRole('alert')).toContainText(
      'You cannot grant or revoke the role "Super Admin" because it exceeds your own permissions',
    );
    await expect(add).toBeVisible();
    await add.getByRole('button', { name: 'Cancel' }).click();
    expect((await admin.list<StoredUser>('/users', { q: email })).data).toHaveLength(0);

    // …nor change a user who has more privileges than they have.
    await page.getByRole('searchbox', { name: 'Search' }).fill(SEED_USERS.superadmin);
    await expect(table.getByRole('rowheader')).toHaveCount(1);
    await page.getByRole('button', { name: 'Actions for Demo Super Admin' }).click();
    await page.getByRole('menuitem', { name: 'Edit' }).click();
    const edit = page.getByRole('dialog', { name: 'Edit user' });
    await edit.getByLabel(/^Full name/).fill('Demo Super Admin Renamed');
    await edit.getByRole('button', { name: 'Save changes' }).click();
    await expect(edit.getByRole('alert')).toContainText(
      'You cannot manage a user who has more privileges than you',
    );
    await edit.getByRole('button', { name: 'Cancel' }).click();
    const superadmin = (await admin.list<StoredUser>('/users', { q: SEED_USERS.superadmin })).data[0]!;
    expect(superadmin.fullName).toBe('Demo Super Admin');

    // Roles are visible to an Admin but not editable (no roles:manage).
    await page.goto('/users-roles/roles');
    await expect(page.getByRole('table', { name: 'Roles' })).toBeVisible();
    await expect(page.getByRole('link', { name: 'Create role' })).toHaveCount(0);
    expect(errors).toEqual([]);
  });

  test('a role edit takes effect on the affected user’s next request', async ({
    page,
    admin,
    secondBrowser,
  }) => {
    test.slow();
    const errors = trackErrors(page);
    const name = unique('Role');

    // Super Admin builds a custom role in the permission matrix.
    await signIn(page, 'superadmin', '/users-roles/roles');
    await expect(page.getByRole('table', { name: 'Roles' })).toBeVisible();
    await page.getByRole('link', { name: 'Create role' }).click();
    const create = page.getByRole('form', { name: 'Create role' });
    await create.getByLabel(/^Name/).fill(name);
    await create.getByLabel(/^Description/).fill('Created by the end-to-end suite');
    // The whole catalog is on offer, grouped by area.
    const catalog = await admin.get<{ key: string }[]>('/permissions');
    await expect(create.getByRole('checkbox')).toHaveCount(catalog.length);
    // Nothing selected yet: the form says so itself.
    await create.getByRole('button', { name: 'Create role' }).click();
    await expect(create.getByText('Select at least one permission')).toBeVisible();
    await create.getByRole('checkbox', { name: 'Employees: View' }).check();
    await create.getByRole('button', { name: 'Create role' }).click();
    await expectToast(page, `${name} created`);
    await expect(page).toHaveURL(/\/users-roles\/roles\/[0-9a-f-]{36}$/);

    const role = (await admin.list<RoleRecord>('/roles', { q: name })).data[0]!;
    expect(role.permissions).toEqual(['employees:read']);
    const login = await createLogin(admin, { roleId: role.id, fullName: `Holder of ${name}` });

    // The holder works with what the role allows.
    const holder = await secondBrowser();
    const holderErrors = trackErrors(holder.page);
    await signIn(holder.page, login, '/employees');
    await expect(holder.page.getByRole('table', { name: 'Employees' })).toBeVisible();
    expect(await navLinks(holder.page, 'Administration')).toEqual(['Employees']);
    expect(await fetchStatus(holder.page, '/audit-logs')).toBe(403);

    // The role is changed while the holder stays signed in: employees out, audit log in.
    const editor = page.getByRole('form', { name: `Role ${name}` });
    await expect(editor.getByRole('checkbox', { name: 'Employees: View' })).toBeChecked();
    await editor.getByRole('checkbox', { name: 'Employees: View' }).uncheck();
    await editor.getByRole('checkbox', { name: 'Audit log: View' }).check();
    await editor.getByRole('button', { name: 'Save changes' }).click();
    await expectToast(page, `${name} saved`);
    expect((await admin.get<RoleRecord>(`/roles/${role.id}`)).permissions).toEqual(['audit:read']);

    // No new sign-in: the very next request of the holder is judged by the new permissions…
    expect(await fetchStatus(holder.page, '/employees')).toBe(403);
    expect(await fetchStatus(holder.page, '/audit-logs')).toBe(200);
    // …and the app catches up as soon as it notices: the screen it may no longer use is
    // replaced by the "no access" page and the menu shows the new permissions.
    await holder.page.getByRole('searchbox', { name: 'Search' }).fill('a');
    await expectToast(holder.page, 'Your access has changed. The menu now shows what you can use.');
    await expect(holder.page.getByText('Error 403')).toBeVisible();
    expect(await navLinks(holder.page, 'Administration')).toEqual(['Audit Logs']);
    await holder.page
      .getByRole('navigation', { name: 'Main' })
      .getByRole('link', { name: 'Audit Logs' })
      .click();
    await expect(holder.page.getByRole('table', { name: 'Audit log entries' })).toBeVisible();
    expect(holderErrors).toEqual([]);

    // A role that is still granted cannot be deleted; the API's reason is shown in the dialog.
    await page.getByRole('button', { name: 'Delete role' }).click();
    const confirm = page.getByRole('alertdialog', { name: 'Delete role' });
    await confirm.getByRole('button', { name: 'Delete role' }).click();
    await expect(confirm).toContainText('This role is still assigned to users; remove the grants first');
    await confirm.getByRole('button', { name: 'Cancel' }).click();

    // Once the grant is gone the role can be deleted.
    const employeeRole = (await admin.list<RoleRecord>('/roles', { pageSize: 100 })).data.find(
      (candidate) => candidate.key === 'EMPLOYEE',
    )!;
    await admin.patch(`/users/${login.userId}`, { roles: [{ roleId: employeeRole.id, siteId: null }] });
    await page.getByRole('button', { name: 'Delete role' }).click();
    await confirm.getByRole('button', { name: 'Delete role' }).click();
    await expectToast(page, `${name} deleted`);
    await expect(page).toHaveURL(/\/users-roles\/roles$/);
    expect((await admin.refusal('GET', `/roles/${role.id}`)).status).toBe(404);
    expect(errors).toEqual([]);
  });

  test('system roles are read-only and an administrator manages a user’s access', async ({ page, admin }) => {
    const errors = trackErrors(page);
    const login = await createLogin(admin, { roleKey: 'AUDITOR', fullName: unique('Managed User') });

    await signIn(page, 'superadmin', '/users-roles/roles');
    await page.getByRole('searchbox', { name: 'Search' }).fill('Super Admin');
    await page.getByRole('table', { name: 'Roles' }).getByRole('link', { name: 'Super Admin' }).click();
    await expect(page.getByText('System role — read only.')).toBeVisible();
    const form = page.getByRole('form', { name: 'Role Super Admin' });
    await expect(form.getByRole('checkbox', { name: 'Users: Manage' })).toBeDisabled();
    await expect(form.getByRole('button', { name: 'Save changes' })).toHaveCount(0);
    // And the API agrees, whatever the screen offers.
    const superRole = (await admin.list<RoleRecord>('/roles', { pageSize: 100 })).data.find(
      (candidate) => candidate.key === 'SUPER_ADMIN',
    )!;
    expect(await admin.refusal('PATCH', `/roles/${superRole.id}`, { body: { name: 'Renamed' } })).toEqual({
      status: 409,
      code: 'CONFLICT',
    });

    // Change the user's role, then disable and enable the account.
    await page.goto(`/users-roles/users?q=${encodeURIComponent(login.email)}`);
    const table = page.getByRole('table', { name: 'Users' });
    await expect(table.getByRole('rowheader')).toHaveCount(1);
    await page.getByRole('button', { name: `Actions for ${login.fullName}` }).click();
    await page.getByRole('menuitem', { name: 'Edit' }).click();
    const edit = page.getByRole('dialog', { name: 'Edit user' });
    await edit.getByRole('combobox', { name: 'Role 1', exact: true }).click();
    await page.getByRole('option', { name: 'Security Operator' }).click();
    await edit.getByRole('button', { name: 'Save changes' }).click();
    await expectToast(page, `${login.fullName} updated`);
    await expect(table.getByRole('row').nth(1)).toContainText('Security Operator');

    // Changing roles revoked the user's sessions (contract §4); a new sign-in sees the new role.
    const session = await ApiSession.login(login.email, login.password);
    const me = await session.get<{ roles: { key: string | null }[] }>('/auth/me');
    expect(me.roles.map((role) => role.key)).toEqual(['SECURITY_OPERATOR']);

    await page.getByRole('button', { name: `Actions for ${login.fullName}` }).click();
    await page.getByRole('menuitem', { name: 'Disable' }).click();
    await page
      .getByRole('alertdialog', { name: 'Disable user' })
      .getByRole('button', { name: 'Disable' })
      .click();
    await expectToast(page, `${login.fullName} disabled`);
    // The open session is cut off and the password no longer signs in.
    expect((await session.refusal('GET', '/auth/me')).status).toBe(401);
    await session.dispose();
    const refused = await ApiSession.anonymous();
    expect(
      (
        await refused.refusal('POST', '/auth/login', {
          body: { email: login.email, password: login.password },
        })
      ).status,
    ).toBe(401);
    await refused.dispose();

    await page.getByRole('button', { name: `Actions for ${login.fullName}` }).click();
    await page.getByRole('menuitem', { name: 'Enable' }).click();
    await page
      .getByRole('alertdialog', { name: 'Enable user' })
      .getByRole('button', { name: 'Enable' })
      .click();
    await expectToast(page, `${login.fullName} enabled`);
    const again = await ApiSession.login(login.email, login.password);
    await again.dispose();
    expect(errors).toEqual([]);
  });
});

import { createLogin, localDate, me } from './support/data';
import { RUN_ID, unique } from './support/env';
import { expect, expectToast, signIn, test, trackErrors } from './support/fixtures';

interface Named {
  id: string;
  name: string;
  status: string;
}

test.describe('an administrator maintains the workforce records', () => {
  test('department: create, rename, archive and restore', async ({ page, admin }) => {
    const errors = trackErrors(page);
    const name = unique('Dept');
    const renamed = `${name} B`;
    await signIn(page, 'admin', '/departments');
    const table = page.getByRole('table', { name: 'Departments' });
    await expect(table).toBeVisible();

    await page.getByRole('button', { name: 'Add department' }).first().click();
    const dialog = page.getByRole('dialog', { name: 'Add department' });
    // Server-side validation is mapped onto the field: this name is taken (seed department).
    await dialog.getByLabel(/^Name/).fill('Operations');
    await dialog.getByRole('button', { name: 'Add department' }).click();
    await expect(dialog.getByLabel(/^Name/)).toHaveAccessibleDescription(/already/i);
    await dialog.getByLabel(/^Name/).fill(name);
    await dialog.getByLabel(/^Description/).fill('Created by the end-to-end suite');
    await dialog.getByRole('button', { name: 'Add department' }).click();
    await expectToast(page, `${name} created`);
    await expect(dialog).toBeHidden();

    await page.getByRole('searchbox', { name: 'Search' }).fill(name);
    await expect(table.getByRole('rowheader')).toHaveCount(1);
    await page.getByRole('button', { name: `Actions for ${name}` }).click();
    await page.getByRole('menuitem', { name: 'Edit' }).click();
    const edit = page.getByRole('dialog', { name: 'Edit department' });
    await edit.getByLabel(/^Name/).fill(renamed);
    await edit.getByRole('button', { name: 'Save changes' }).click();
    await expectToast(page, `${renamed} updated`);
    await expect(table.getByRole('rowheader', { name: new RegExp(renamed) })).toBeVisible();

    await page.getByRole('button', { name: `Actions for ${renamed}` }).click();
    await page.getByRole('menuitem', { name: 'Archive' }).click();
    await page.getByRole('alertdialog', { name: 'Archive department' }).getByRole('button', { name: 'Archive' }).click();
    await expectToast(page, `${renamed} archived`);

    const stored = await admin.list<Named>('/departments', { q: renamed, status: 'ARCHIVED' });
    expect(stored.data).toHaveLength(1);
    expect(stored.data[0]).toMatchObject({ name: renamed, status: 'ARCHIVED' });

    await page.goto(`/departments?status=ARCHIVED&q=${encodeURIComponent(renamed)}`);
    await page.getByRole('button', { name: `Actions for ${renamed}` }).click();
    await page.getByRole('menuitem', { name: 'Restore' }).click();
    await expectToast(page, `${renamed} restored`);
    expect((await admin.get<Named>(`/departments/${stored.data[0]!.id}`)).status).toBe('ACTIVE');
    expect(errors).toEqual([]);
  });

  test('shift: create with working days, edit and archive', async ({ page, admin }) => {
    const errors = trackErrors(page);
    const name = unique('Shift');
    await signIn(page, 'admin', '/shifts');
    await expect(page.getByRole('table', { name: 'Shifts' })).toBeVisible();

    await page.getByRole('button', { name: 'Add shift' }).first().click();
    const dialog = page.getByRole('dialog', { name: 'Add shift' });
    await dialog.getByLabel(/^Name/).fill(name);
    await dialog.getByLabel(/^Start time/).fill('10:00');
    await dialog.getByLabel(/^End time/).fill('18:30');
    await dialog.getByLabel(/^Late grace period/).fill('15');
    if (!(await dialog.getByRole('checkbox', { name: 'Saturday' }).isChecked())) {
      await dialog.getByRole('checkbox', { name: 'Saturday' }).check();
    }
    await dialog.getByRole('button', { name: 'Add shift' }).click();
    await expectToast(page, `${name} created`);

    const created = (await admin.list<Named & Record<string, unknown>>('/shifts', { q: name })).data[0]!;
    expect(created).toMatchObject({ name, startLocalTime: '10:00', endLocalTime: '18:30', lateGraceMinutes: 15 });
    expect(created.workDays).toContain(6);

    const row = page.getByRole('table', { name: 'Shifts' }).getByRole('row', { name: new RegExp(name) });
    await expect(row).toContainText('10:00');
    await page.getByRole('button', { name: `Actions for ${name}` }).click();
    await page.getByRole('menuitem', { name: 'Edit' }).click();
    const edit = page.getByRole('dialog', { name: 'Edit shift' });
    await edit.getByLabel(/^End time/).fill('19:00');
    await edit.getByRole('button', { name: 'Save changes' }).click();
    await expectToast(page, `${name} updated`);
    await expect(row).toContainText('19:00');

    await page.getByRole('button', { name: `Actions for ${name}` }).click();
    await page.getByRole('menuitem', { name: 'Archive' }).click();
    await page.getByRole('alertdialog', { name: 'Archive shift' }).getByRole('button', { name: 'Archive' }).click();
    await expectToast(page, `${name} archived`);
    expect((await admin.get<Named>(`/shifts/${created.id}`)).status).toBe('ARCHIVED');
    expect(errors).toEqual([]);
  });

  test('employee: create with server-side validation, assign a shift, link a login', async ({ page, admin }) => {
    test.slow();
    const errors = trackErrors(page);
    const timezone = (await me(admin)).organization.timezone;
    const code = `E2E-UI-${RUN_ID}`;
    const lastName = `Crud${RUN_ID}`;
    const fullName = `Zara ${lastName}`;
    const login = await createLogin(admin, { roleKey: 'EMPLOYEE', fullName: `Login ${lastName}` });

    await signIn(page, 'admin', '/employees');
    await page.getByRole('button', { name: 'Add employee' }).click();
    const dialog = page.getByRole('dialog', { name: 'Add employee' });
    // A code that exists already: the API's 409 lands on the field.
    await dialog.getByLabel(/^Employee code/).fill('EMP-0001');
    await dialog.getByLabel(/^First name/).fill('Zara');
    await dialog.getByLabel(/^Last name/).fill(lastName);
    await dialog.getByLabel(/^Job title/).fill('Analyst');
    await dialog.getByRole('combobox', { name: 'Department' }).click();
    await page.getByRole('option', { name: 'Operations' }).click();
    await dialog.getByRole('button', { name: 'Add employee' }).click();
    await expect(dialog.getByLabel(/^Employee code/)).toHaveAccessibleDescription(/already|in use|taken/i);
    await expect(dialog).toBeVisible();

    await dialog.getByLabel(/^Employee code/).fill(code);
    // A phone number only the server rejects.
    await dialog.getByLabel(/^Phone/).fill('+91 98765 43210');
    await dialog.getByRole('button', { name: 'Add employee' }).click();
    await expectToast(page, `${fullName} added`);

    const created = (await admin.list<{ id: string; employeeCode: string; department: { name: string } | null }>(
      '/employees',
      { q: code },
    )).data[0]!;
    expect(created).toMatchObject({ employeeCode: code, department: { name: 'Operations' } });

    // Found by search, opened from the list.
    await page.getByRole('searchbox', { name: 'Search' }).fill(code);
    const table = page.getByRole('table', { name: 'Employees' });
    await expect(table.getByRole('rowheader')).toHaveCount(1);
    await table.getByRole('link', { name: fullName }).click();
    await expect(page.getByRole('heading', { level: 1, name: fullName })).toBeVisible();
    await expect(page.getByText('No shift assignments yet')).toBeVisible();

    // Shift assignment.
    await page.getByRole('button', { name: 'Assign shift' }).first().click();
    const assign = page.getByRole('dialog', { name: 'Assign shift' });
    await assign.getByRole('combobox', { name: /Shift/ }).click();
    await page.getByRole('option', { name: /Day Shift/ }).click();
    await assign.getByLabel(/^Effective from/).fill(localDate(timezone));
    await assign.getByRole('button', { name: 'Assign shift' }).click();
    await expectToast(page, `Day Shift assigned to ${fullName}`);
    const history = page.getByRole('table', { name: 'Shift assignment history' });
    await expect(history.getByRole('row').nth(1)).toContainText('Day Shift');
    await expect(history.getByText('Current')).toBeVisible();

    // A second assignment for the same period is refused by the API and explained in the dialog.
    await page.getByRole('button', { name: 'Assign shift' }).first().click();
    await assign.getByRole('combobox', { name: /Shift/ }).click();
    await page.getByRole('option', { name: /Night Shift/ }).click();
    await assign.getByLabel(/^Effective from/).fill(localDate(timezone));
    await assign.getByRole('button', { name: 'Assign shift' }).click();
    await expect(assign.getByRole('alert').or(assign.getByText(/overlap/i)).first()).toBeVisible();
    await assign.getByRole('button', { name: 'Cancel' }).click();
    const assignments = await admin.get<unknown[]>(`/employees/${created.id}/shift-assignments`);
    expect(assignments).toHaveLength(1);

    // Link the login.
    await page.getByRole('button', { name: 'Link login' }).click();
    const link = page.getByRole('dialog', { name: 'Link a login' });
    await link.getByRole('combobox', { name: /User/ }).click();
    await page.getByRole('option', { name: new RegExp(`Login ${lastName}`) }).click();
    await link.getByRole('button', { name: 'Link login' }).click();
    await expectToast(page, 'Login linked');
    await expect(page.getByText(login.email)).toBeVisible();
    expect((await admin.get<{ userId: string | null }>(`/employees/${created.id}`)).userId).toBe(login.userId);

    expect(errors).toEqual([]);
  });
});

import { randomUUID } from 'node:crypto';
import { ApiSession } from './support/api';
import { addDays, createEmployeeLogin, localDate, me } from './support/data';
import { expect, expectToast, signIn, test, trackErrors } from './support/fixtures';

interface Correction {
  id: string;
  status: string;
  attendanceDayId: string | null;
  reviewedBy: { fullName: string } | null;
}

const checkIn = (api: ApiSession) => api.post('/attendance/check-in', {}, { 'Idempotency-Key': randomUUID() });

test.describe('a manager works with their own team only', () => {
  test('sees team members, not other employees — in lists, by address and live', async ({ page, admin }) => {
    const managerApi = await ApiSession.as('manager');
    const manager = await me(managerApi);
    const timezone = manager.organization.timezone;
    const member = await createEmployeeLogin(admin, { managerId: manager.employee!.id, firstName: 'Teamy' });
    const outsider = await createEmployeeLogin(admin, { firstName: 'Outsy' });
    const errors = trackErrors(page);

    // Employees: the list is the manager's team as the API scopes it.
    const team = await managerApi.list<{ id: string }>('/employees', { pageSize: 100 });
    const everyone = await admin.list<{ id: string }>('/employees', { pageSize: 100 });
    expect(team.meta.total).toBeLessThan(everyone.meta.total);
    expect(team.data.map((employee) => employee.id)).toContain(member.employee.id);
    expect(team.data.map((employee) => employee.id)).not.toContain(outsider.employee.id);

    await signIn(page, 'manager', '/employees?pageSize=100');
    const table = page.getByRole('table', { name: 'Employees' });
    await expect(table.getByRole('rowheader')).toHaveCount(team.meta.total);
    await expect(table.getByRole('link', { name: `Teamy ${member.employee.lastName}` })).toBeVisible();
    await expect(table.getByRole('link', { name: `Outsy ${outsider.employee.lastName}` })).toHaveCount(0);
    // A manager reads, but does not manage.
    await expect(page.getByRole('button', { name: 'Add employee' })).toHaveCount(0);

    await page.getByRole('searchbox', { name: 'Search' }).fill(outsider.employee.employeeCode);
    await expect(page.getByText('No employees match these filters')).toBeVisible();

    // Knowing the address does not help: outside the scope is "not found", never "forbidden".
    await page.goto(`/employees/${outsider.employee.id}`);
    await expect(page.getByRole('heading', { level: 1, name: 'Employee not found' })).toBeVisible();
    expect(await managerApi.refusal('GET', `/employees/${outsider.employee.id}`)).toEqual({
      status: 404,
      code: 'NOT_FOUND',
    });
    await page.goto(`/employees/${member.employee.id}`);
    await expect(page.getByRole('heading', { level: 1, name: `Teamy ${member.employee.lastName}` })).toBeVisible();

    // Attendance: today's list is open; both people check in on their own devices.
    const today = localDate(timezone);
    await page.goto(`/attendance?from=${today}&to=${today}&pageSize=100`);
    const days = page.getByRole('table', { name: 'Attendance days' });
    await expect(page.getByRole('heading', { level: 1, name: 'Attendance' })).toBeVisible();
    await expect(page.getByRole('main').getByRole('progressbar')).toHaveCount(0);
    await expect(page.getByText(`Teamy ${member.employee.lastName}`)).toHaveCount(0);

    const outsiderApi = await ApiSession.login(outsider.email, outsider.password);
    const memberApi = await ApiSession.login(member.email, member.password);
    await checkIn(outsiderApi);
    await checkIn(memberApi);

    // The team member's row appears by itself (realtime `attendance.updated`), the other never does.
    await expect(days.getByRole('row', { name: new RegExp(`Teamy ${member.employee.lastName}`) })).toBeVisible({
      timeout: 20_000,
    });
    await expect(page.getByText(`Outsy ${outsider.employee.lastName}`)).toHaveCount(0);
    const scoped = await managerApi.list<{ employeeId: string }>('/attendance', { from: today, to: today, pageSize: 100 });
    expect(scoped.data.map((day) => day.employeeId)).toContain(member.employee.id);
    expect(scoped.data.map((day) => day.employeeId)).not.toContain(outsider.employee.id);

    expect(errors).toEqual([]);
    await Promise.all([managerApi.dispose(), outsiderApi.dispose(), memberApi.dispose()]);
  });
});

test.describe('correcting attendance', () => {
  test('employee asks for a missing day, the manager approves, everyone sees who changed what and why', async ({
    page,
    admin,
    secondBrowser,
  }) => {
    test.slow();
    const managerApi = await ApiSession.as('manager');
    const manager = await me(managerApi);
    const timezone = manager.organization.timezone;
    const member = await createEmployeeLogin(admin, { managerId: manager.employee!.id, firstName: 'Corry' });
    const memberApi = await ApiSession.login(member.email, member.password);
    const memberName = `Corry ${member.employee.lastName}`;
    const yesterday = addDays(localDate(timezone), -1);
    const reason = `Badge reader was offline (${member.employee.employeeCode}).`;
    const errors = trackErrors(page);

    // Employee: nothing recorded yesterday — ask for the work session to be added.
    await signIn(page, member, `/me/corrections/new?date=${yesterday}`);
    await expect(page.getByRole('heading', { level: 1, name: 'New correction request' })).toBeVisible();
    await expect(page.getByText(/^Nothing is recorded on/)).toBeVisible();
    await page.getByLabel('Start time').fill('09:00');
    await page.getByLabel('End time').fill('17:00');
    await page.getByRole('button', { name: 'Send request' }).click();
    await expect(page.getByText('Explain the reason in at least 5 characters')).toBeVisible();
    await page.getByLabel(/^Reason/).fill(reason);
    await page.getByRole('button', { name: 'Send request' }).click();
    await expectToast(page, 'Correction request sent for review');
    await expect(page).toHaveURL(/\/me\/corrections$/);
    const mine = page.getByRole('table', { name: 'My correction requests' });
    await expect(mine.getByRole('row').nth(1)).toContainText('Pending');

    const pending = await memberApi.list<Correction>('/attendance/corrections', { status: 'PENDING' });
    expect(pending.data).toHaveLength(1);
    const requestId = pending.data[0]!.id;
    // Nobody reviews their own request.
    expect((await memberApi.refusal('POST', `/attendance/corrections/${requestId}/approve`, { body: {} })).status).toBe(403);

    // Manager, on another device: the request is in the review queue; approve it with a note.
    const managerBrowser = await secondBrowser();
    await signIn(managerBrowser.page, 'manager', '/attendance/corrections');
    const queue = managerBrowser.page.getByRole('table', { name: 'Correction requests to review' });
    await expect(queue.getByRole('row', { name: new RegExp(memberName) })).toContainText(reason);
    await managerBrowser.page.getByRole('button', { name: `Approve request of ${memberName}` }).click();
    const dialog = managerBrowser.page.getByRole('dialog', { name: 'Approve correction' });
    await dialog.getByLabel('Note (optional)').fill('Confirmed with the site log.');
    await dialog.getByRole('button', { name: 'Approve', exact: true }).click();
    await expectToast(managerBrowser.page, 'Request approved and applied');

    // Employee: the open list updates by itself (realtime `correction.updated`), no reload.
    await expect(mine.getByRole('row').nth(1)).toContainText('Approved', { timeout: 20_000 });
    const approved = await memberApi.get<Correction>(`/attendance/corrections/${requestId}`);
    expect(approved).toMatchObject({ status: 'APPROVED', reviewedBy: { fullName: manager.fullName } });
    const dayId = approved.attendanceDayId!;
    expect(dayId).toBeTruthy();

    // Employee sees the corrected day: 09:00–17:00, eight hours, marked as adjusted.
    await page.goto(`/me/attendance?from=${yesterday}&to=${yesterday}`);
    const myDays = page.getByRole('table', { name: 'My attendance days' });
    await expect(myDays.getByRole('rowheader')).toHaveCount(1);
    await expect(myDays.getByRole('row').nth(1)).toContainText('8h 00m');
    await expect(myDays.getByRole('row').nth(1)).toContainText('Adjusted');
    await myDays.getByRole('link').first().click();
    await expect(page).toHaveURL(new RegExp(`/me/attendance/${dayId}$`));
    const session = page.getByRole('table', { name: 'Work sessions and breaks' }).getByRole('row').nth(1);
    await expect(session.getByRole('cell').nth(0)).toHaveText('09:00');
    await expect(session.getByRole('cell').nth(1)).toHaveText('17:00');

    // Administrator: the day detail records the adjustment with who and why.
    const adminBrowser = await secondBrowser();
    await signIn(adminBrowser.page, 'admin', `/attendance/days/${dayId}`);
    await expect(adminBrowser.page.getByRole('heading', { level: 1, name: memberName })).toBeVisible();
    const history = adminBrowser.page.getByRole('list', { name: 'Attendance events' });
    const adjustment = history.getByRole('listitem').filter({ hasText: 'Before' });
    await expect(adjustment).toHaveCount(1);
    await expect(adjustment).toContainText(`By ${manager.fullName}`);
    await expect(adjustment).toContainText('Nothing (new record)');
    await expect(adjustment).toContainText(reason);
    await expect(adminBrowser.page.getByText(`approved by ${manager.fullName}`)).toBeVisible();
    await expect(adminBrowser.page.getByText(/Confirmed with the site log\./)).toBeVisible();

    // …and the administrator adjusts the record once more, with a reason of their own.
    await adminBrowser.page.getByRole('button', { name: 'Adjust record' }).click();
    const adjust = adminBrowser.page.getByRole('dialog', { name: 'Adjust attendance' });
    await adjust.getByRole('combobox', { name: 'What needs to change?' }).click();
    await adminBrowser.page.getByRole('option', { name: 'Change a work session' }).click();
    await adjust.getByRole('combobox', { name: /Work session/ }).click();
    await adminBrowser.page.getByRole('option', { name: /^Session 1/ }).click();
    await adjust.getByLabel('End time').fill('17:30');
    await adjust.getByLabel(/^Reason for the adjustment/).fill('Stayed for the handover.');
    await adjust.getByRole('button', { name: 'Apply adjustment' }).click();
    await expectToast(adminBrowser.page, 'Attendance record adjusted');
    await expect(history.getByRole('listitem').filter({ hasText: 'Before' })).toHaveCount(2);
    await expect(history.getByRole('listitem').filter({ hasText: 'Stayed for the handover.' })).toContainText(
      'By Demo Admin',
    );
    const after = await admin.get<{ netWorkSeconds: number; hasAdjustments: boolean }>(`/attendance/${dayId}`);
    expect(after).toMatchObject({ netWorkSeconds: 8.5 * 3600, hasAdjustments: true });

    expect(errors).toEqual([]);
    await Promise.all([managerApi.dispose(), memberApi.dispose()]);
  });

  test('a rejected request leaves the record alone and tells the employee why', async ({ page, admin, secondBrowser }) => {
    const managerApi = await ApiSession.as('manager');
    const manager = await me(managerApi);
    const timezone = manager.organization.timezone;
    const member = await createEmployeeLogin(admin, { managerId: manager.employee!.id, firstName: 'Rejy' });
    const memberApi = await ApiSession.login(member.email, member.password);
    const day = addDays(localDate(timezone), -2);
    await memberApi.post('/attendance/corrections', {
      localWorkDate: day,
      change: { type: 'ADD_SESSION', startedAt: `${day}T04:30:00.000Z`, endedAt: `${day}T12:30:00.000Z` },
      reason: 'Forgot to check in all day.',
    });

    await signIn(page, member, '/me/corrections');
    const mine = page.getByRole('table', { name: 'My correction requests' });
    await expect(mine.getByRole('row').nth(1)).toContainText('Pending');

    const managerBrowser = await secondBrowser();
    await signIn(managerBrowser.page, 'manager', '/attendance/corrections');
    await managerBrowser.page.getByRole('button', { name: `Reject request of Rejy ${member.employee.lastName}` }).click();
    const dialog = managerBrowser.page.getByRole('dialog', { name: 'Reject correction' });
    await dialog.getByRole('button', { name: 'Reject', exact: true }).click();
    // The reason is mandatory.
    await expect(dialog.getByRole('button', { name: 'Reject', exact: true })).toBeVisible();
    await dialog.getByLabel(/^Reason for rejecting/).fill('No entry in the gate log for that day.');
    await dialog.getByRole('button', { name: 'Reject', exact: true }).click();
    await expectToast(managerBrowser.page, 'Request rejected');

    await expect(mine.getByRole('row').nth(1)).toContainText('Rejected', { timeout: 20_000 });
    await expect(mine.getByRole('row').nth(1)).toContainText('No entry in the gate log for that day.');
    const days = await memberApi.list('/attendance/me', { from: day, to: day });
    expect(days.meta.total).toBe(0);
    await Promise.all([managerApi.dispose(), memberApi.dispose()]);
  });
});

test('an employee outside every team cannot be reviewed by the manager', async ({ admin }) => {
  const managerApi = await ApiSession.as('manager');
  const timezone = (await me(managerApi)).organization.timezone;
  const outsider = await createEmployeeLogin(admin);
  const outsiderApi = await ApiSession.login(outsider.email, outsider.password);
  const day = addDays(localDate(timezone), -1);
  const request = await outsiderApi.post<Correction>('/attendance/corrections', {
    localWorkDate: day,
    change: { type: 'ADD_SESSION', startedAt: `${day}T04:30:00.000Z`, endedAt: `${day}T12:30:00.000Z` },
    reason: 'Outside the team.',
  });
  const queue = await managerApi.list<Correction>('/attendance/corrections', { scope: 'review', pageSize: 100 });
  expect(queue.data.map((entry) => entry.id)).not.toContain(request.id);
  expect((await managerApi.refusal('POST', `/attendance/corrections/${request.id}/approve`, { body: {} })).status).toBe(404);
  expect(outsider.employee.managerId).toBeNull();
  await Promise.all([managerApi.dispose(), outsiderApi.dispose()]);
});

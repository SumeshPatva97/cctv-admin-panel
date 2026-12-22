import { randomUUID } from 'node:crypto';
import { ApiSession } from './support/api';
import { createEmployeeLogin, localDate, localTime } from './support/data';
import { expect, signIn, test, trackErrors } from './support/fixtures';

interface Today {
  state: 'NOT_STARTED' | 'WORKING' | 'ON_BREAK' | 'COMPLETED';
  timezone: string;
  localDate: string;
  day: {
    id: string;
    status: string;
    firstCheckInAt: string;
    lastCheckOutAt: string | null;
    grossWorkSeconds: number;
    breakSeconds: number;
    deductedBreakSeconds: number;
    netWorkSeconds: number;
  } | null;
  allowedActions: string[];
}
interface DayDetail {
  id: string;
  localWorkDate: string;
  sessions: { id: string; startedAt: string; endedAt: string | null; breaks: { breakType: string }[] }[];
  events: { eventType: string }[];
}

test.describe('an employee records the working day', () => {
  test('works a full day from a phone: check in, break, back to work, check out @mobile', async ({ page, admin }) => {
    const person = await createEmployeeLogin(admin);
    const api = await ApiSession.login(person.email, person.password);
    const errors = trackErrors(page);

    await signIn(page, person, '/');
    await expect(page).toHaveURL(/\/me\/overview$/);
    await expect(page.getByRole('heading', { level: 1, name: 'Overview' })).toBeVisible();
    await expect(page.getByText('Not checked in')).toBeVisible();
    await expect(page.getByRole('button', { name: 'Check out' })).toHaveCount(0);

    // Check in.
    await page.getByRole('button', { name: 'Check in', exact: true }).click();
    await expect(page.getByText('Working', { exact: true })).toBeVisible();
    let today = await api.get<Today>('/attendance/me/today');
    expect(today.state).toBe('WORKING');
    await expect(
      page.getByText(`Checked in at ${localTime(today.timezone, today.day!.firstCheckInAt)}`, { exact: true }),
    ).toBeVisible();
    await expect(page.getByRole('timer', { name: 'Worked today' })).toBeVisible();

    // Meal break, long enough to be counted.
    await page.getByRole('combobox', { name: 'Break type' }).click();
    await page.getByRole('option', { name: 'Meal break' }).click();
    await page.getByRole('button', { name: 'Start break' }).click();
    await expect(page.getByText('On break', { exact: true })).toBeVisible();
    await expect(page.getByText(/^Meal break since \d{2}:\d{2}$/)).toBeVisible();
    await expect(page.getByRole('timer', { name: 'This break' })).toBeVisible();
    await expect(page.getByRole('button', { name: 'Start break' })).toHaveCount(0);
    await page.waitForTimeout(2_500);

    await page.getByRole('button', { name: 'End break' }).click();
    await expect(page.getByText('Working', { exact: true })).toBeVisible();
    await expect(page.getByRole('timer', { name: 'This break' })).toHaveCount(0);
    await page.waitForTimeout(1_500);

    // Check out.
    await page.getByRole('button', { name: 'Check out' }).click();
    await expect(page.getByText('Checked out', { exact: true })).toBeVisible();
    await expect(page.getByRole('button', { name: 'Check in again' })).toBeVisible();

    // What the server stored: one closed session with one meal break, and totals that add up.
    today = await api.get<Today>('/attendance/me/today');
    expect(today.state).toBe('COMPLETED');
    const day = today.day!;
    expect(day.status).toBe('COMPLETED');
    expect(day.breakSeconds).toBeGreaterThanOrEqual(2);
    expect(day.grossWorkSeconds).toBeGreaterThanOrEqual(day.breakSeconds + 1);
    expect(day.netWorkSeconds).toBe(day.grossWorkSeconds - day.deductedBreakSeconds);
    await expect(
      page.getByText(`Checked out at ${localTime(today.timezone, day.lastCheckOutAt!)}`, { exact: true }),
    ).toBeVisible();
    const detail = await api.get<DayDetail>(`/attendance/${day.id}`);
    expect(detail.localWorkDate).toBe(localDate(today.timezone, new Date(day.firstCheckInAt)));
    expect(detail.sessions).toHaveLength(1);
    expect(detail.sessions[0]!.breaks.map((item) => item.breakType)).toEqual(['MEAL']);
    expect(detail.events.map((event) => event.eventType)).toEqual(['CHECK_IN', 'BREAK_START', 'BREAK_END', 'CHECK_OUT']);

    // The day shows up in My Attendance (reached through the phone's navigation drawer).
    await page.getByRole('button', { name: 'Open navigation' }).click();
    await page.getByRole('dialog', { name: /Navigation/ }).getByRole('link', { name: 'My Attendance' }).click();
    const days = page.getByRole('table', { name: 'My attendance days' });
    await expect(days.getByRole('rowheader')).toHaveCount(1);
    await days.getByRole('link').first().click();
    await expect(page).toHaveURL(new RegExp(`/me/attendance/${day.id}$`));
    const sessions = page.getByRole('table', { name: 'Work sessions and breaks' });
    await expect(sessions.getByRole('rowheader', { name: /Session 1/ })).toBeVisible();
    await expect(sessions.getByText(/Meal break: \d{2}:\d{2}–\d{2}:\d{2}/)).toBeVisible();
    await expect(page.getByRole('list', { name: 'Attendance events' }).getByRole('listitem')).toHaveCount(4);

    // Nothing scrolls sideways on the phone.
    const overflow = await page.evaluate(
      () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
    );
    expect(overflow).toBeLessThanOrEqual(1);
    expect(errors).toEqual([]);
    await api.dispose();
  });

  test('a double click on "Check in" starts exactly one work session', async ({ page, admin }) => {
    const person = await createEmployeeLogin(admin);
    const api = await ApiSession.login(person.email, person.password);
    const checkIns: number[] = [];
    page.on('response', (response) => {
      if (response.url().endsWith('/attendance/check-in')) checkIns.push(response.status());
    });

    await signIn(page, person, '/me/overview');
    await page.getByRole('button', { name: 'Check in', exact: true }).dblclick();
    await expect(page.getByText(/^Checked in at \d{2}:\d{2}$/)).toBeVisible();
    await expect(page.getByRole('alert')).toHaveCount(0);

    const today = await api.get<Today>('/attendance/me/today');
    const detail = await api.get<DayDetail>(`/attendance/${today.day!.id}`);
    expect(detail.sessions).toHaveLength(1);
    expect(detail.events.filter((event) => event.eventType === 'CHECK_IN')).toHaveLength(1);
    expect(checkIns.filter((status) => status === 201)).toHaveLength(1);
    await api.dispose();
  });

  test('a replayed check-in request is answered once; a second one is refused', async ({ admin }) => {
    const person = await createEmployeeLogin(admin);
    const api = await ApiSession.login(person.email, person.password);
    const key = randomUUID();

    // The same request twice (a retry after a lost answer): same key, same result, one session.
    const [first, replay] = await Promise.all([
      api.raw('POST', '/attendance/check-in', { body: {}, headers: { 'Idempotency-Key': key } }),
      api.raw('POST', '/attendance/check-in', { body: {}, headers: { 'Idempotency-Key': key } }),
    ]);
    const statuses = [first.status(), replay.status()].sort();
    expect(statuses[0]).toBe(201);
    expect([201, 409]).toContain(statuses[1]);
    const later = await api.raw('POST', '/attendance/check-in', { body: {}, headers: { 'Idempotency-Key': key } });
    expect(later.status()).toBe(201);

    // A different request while already checked in is a conflict, not a second session.
    const again = await api.refusal('POST', '/attendance/check-in', {
      body: {},
      headers: { 'Idempotency-Key': randomUUID() },
    });
    expect(again.status).toBe(409);
    const today = await api.get<Today>('/attendance/me/today');
    const detail = await api.get<DayDetail>(`/attendance/${today.day!.id}`);
    expect(detail.sessions).toHaveLength(1);
    await api.dispose();
  });
});

test.describe('self-service pages show the server data', () => {
  test('My Attendance, Working Hours and My Profile of a seeded employee', async ({ page }) => {
    const api = await ApiSession.as('employee');
    const errors = trackErrors(page);
    const profile = await api.get<{ employee: { employeeCode: string; firstName: string; lastName: string } }>(
      '/auth/me',
    );
    const today = await api.get<Today>('/attendance/me/today');
    const from = new Date(`${today.localDate}T00:00:00Z`);
    from.setUTCDate(from.getUTCDate() - 13);
    const range = { from: from.toISOString().slice(0, 10), to: today.localDate };
    const list = await api.list<{ id: string; localWorkDate: string }>('/attendance/me', { ...range, pageSize: 20 });
    const summary = await api.get<{ daysWorked: number; lateDays: number }>('/attendance/me/summary', range);
    expect(list.meta.total).toBeGreaterThan(0);

    await signIn(page, 'employee', `/me/attendance?from=${range.from}&to=${range.to}`);
    const table = page.getByRole('table', { name: 'My attendance days' });
    await expect(table.getByRole('rowheader')).toHaveCount(list.data.length);
    // Newest day first, as the API returns it.
    await expect(table.getByRole('link').first()).toHaveAttribute('href', `/me/attendance/${list.data[0]!.id}`);

    await page.goto(`/me/working-hours?from=${range.from}&to=${range.to}`);
    const totals = page.getByRole('region', { name: 'Totals' });
    await expect(totals).toBeVisible();
    await expect(totals).toContainText(String(summary.daysWorked));
    await expect(page.getByRole('table', { name: 'Worked time per day' })).toBeVisible();

    await page.goto('/me/profile');
    const person = profile.employee;
    await expect(page.getByRole('heading', { level: 2, name: `${person.firstName} ${person.lastName}` })).toBeVisible();
    await expect(page.getByText(person.employeeCode).first()).toBeVisible();
    await expect(page.getByRole('table', { name: 'My shift assignments' }).getByText('Current')).toBeVisible();

    expect(errors).toEqual([]);
    await api.dispose();
  });
});

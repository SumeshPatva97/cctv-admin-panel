import { readFile } from 'node:fs/promises';
import type { Page } from '@playwright/test';
import type { ApiSession } from './support/api';
import { addDays, localDate, localTime, me } from './support/data';
import { unique } from './support/env';
import { expect, expectToast, signIn, test, trackErrors } from './support/fixtures';

interface ReportRow {
  localWorkDate: string;
  employeeId: string;
  employeeCode: string;
  status: 'PRESENT' | 'LATE' | 'ABSENT' | 'IN_PROGRESS';
  netWorkSeconds: number;
}
interface ReportSummary {
  present: number;
  late: number;
  absent: number;
  totalNetWorkSeconds: number;
}
interface DayRow {
  employeeId: string;
  localWorkDate: string;
  isLate: boolean;
  netWorkSeconds: number;
}
interface HoursRow {
  employeeId: string;
  employeeName: string;
  employeeCode: string;
  daysWorked: number;
  daysAbsent: number;
  lateDays: number;
  netWorkSeconds: number;
}
interface Named {
  id: string;
  name: string;
  status: string;
}
interface AuditEntry {
  id: string;
  action: string;
  entityType: string;
  entityId: string | null;
  actor: { fullName: string; email: string } | null;
  metadata: Record<string, unknown> | null;
  createdAt: string;
}

type Filters = Record<string, string>;

/** Every row of a list endpoint for these filters (the API caps a page at 100 rows). */
async function everyRow<T>(
  api: ApiSession,
  path: string,
  filters: Filters,
): Promise<{ rows: T[]; meta: Record<string, unknown> & { total: number } }> {
  const rows: T[] = [];
  for (let page = 1; ; page += 1) {
    const result = await api.list<T>(path, { ...filters, page, pageSize: 100 });
    rows.push(...result.data);
    if (page >= result.meta.totalPages) return { rows, meta: result.meta };
  }
}

/** Same rendering as the app's `formatDuration` (`127h 25m`, `45m`). */
function duration(seconds: number): string {
  const minutes = Math.floor(seconds / 60);
  const hours = Math.floor(minutes / 60);
  const rest = minutes % 60;
  return hours > 0 ? `${hours}h ${String(rest).padStart(2, '0')}m` : `${rest}m`;
}

const escape = (text: string) => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
/** A stat card: label, then its value, then its hint. */
const card = (label: string, value: string | number) =>
  new RegExp(`${escape(label)}\\s*${escape(String(value))}(?!\\d)`);
const sum = (values: number[]) => values.reduce((total, value) => total + value, 0);

async function downloadCsv(page: Page): Promise<{ filename: string; header: string; rows: string[] }> {
  const [download] = await Promise.all([
    page.waitForEvent('download'),
    page.getByRole('button', { name: 'Export CSV' }).click(),
  ]);
  const text = (await readFile(await download.path(), 'utf8')).replace(/^\uFEFF/, '');
  const lines = text.split(/\r?\n/).filter((line) => line !== '');
  return { filename: download.suggestedFilename(), header: lines[0] ?? '', rows: lines.slice(1) };
}

test.describe('reports, exports, audit log and settings', () => {
  test('the attendance report reconciles with the attendance list and with its CSV export', async ({
    page,
    admin,
  }) => {
    test.slow();
    const errors = trackErrors(page);
    const timezone = (await me(admin)).organization.timezone;
    const to = localDate(timezone);
    const from = addDays(to, -20);
    const operations = (await admin.list<Named>('/departments', { q: 'Operations' })).data.find(
      (department) => department.name === 'Operations',
    )!;
    const filters = { from, to, departmentId: operations.id };

    // The API first: report, attendance list and working-hours report describe the same days.
    const report = await everyRow<ReportRow>(admin, '/reports/attendance', filters);
    const summary = report.meta.summary as ReportSummary;
    const days = await everyRow<DayRow>(admin, '/attendance', filters);
    const hours = await everyRow<HoursRow>(admin, '/reports/working-hours', filters);
    const attended = report.rows.filter((row) => row.status !== 'ABSENT');
    expect(days.meta.total, 'the seed has attendance in this period').toBeGreaterThan(0);
    expect(summary.present).toBe(days.meta.total);
    expect(attended).toHaveLength(days.meta.total);
    expect(summary.late).toBe(days.rows.filter((day) => day.isLate).length);
    expect(summary.absent).toBe(report.rows.filter((row) => row.status === 'ABSENT').length);
    expect(summary.totalNetWorkSeconds).toBe(sum(days.rows.map((day) => day.netWorkSeconds)));
    const key = (row: { employeeId: string; localWorkDate: string }) =>
      `${row.employeeId}/${row.localWorkDate}`;
    expect(new Map(attended.map((row) => [key(row), row.netWorkSeconds]))).toEqual(
      new Map(days.rows.map((day) => [key(day), day.netWorkSeconds])),
    );
    expect(sum(hours.rows.map((row) => row.daysWorked))).toBe(summary.present);
    expect(sum(hours.rows.map((row) => row.daysAbsent))).toBe(summary.absent);
    expect(sum(hours.rows.map((row) => row.lateDays))).toBe(summary.late);
    expect(sum(hours.rows.map((row) => row.netWorkSeconds))).toBe(summary.totalNetWorkSeconds);

    // The report screen shows exactly those figures.
    const query = new URLSearchParams(filters).toString();
    await signIn(page, 'admin', `/reports?${query}`);
    const figures = page.getByRole('region', { name: 'Attendance summary' });
    await expect(figures).toContainText(card('Present', summary.present));
    await expect(figures).toContainText(card('Late', summary.late));
    await expect(figures).toContainText(card('Absent', summary.absent));
    await expect(figures).toContainText(card('Total worked', duration(summary.totalNetWorkSeconds)));
    const table = page.getByRole('table', { name: 'Attendance report' });
    await expect(table.getByRole('rowheader')).toHaveCount(Math.min(25, report.meta.total));
    await expect(page.getByRole('navigation', { name: 'Attendance report pagination' })).toContainText(
      `of ${report.meta.total}`,
    );

    // The CSV export uses the same filters: one line per report row, under the documented header.
    const csv = await downloadCsv(page);
    await expectToast(page, 'Export downloaded');
    expect(csv.filename).toBe(`attendance_${from}_${to}.csv`);
    expect(csv.header).toBe(
      `Date,Employee code,Employee,Department,Shift,Status,First check-in (${timezone}),Last check-out (${timezone}),` +
        'Late (min),Gross work (h:mm),Breaks (h:mm),Net work (h:mm),Adjusted',
    );
    expect(csv.rows).toHaveLength(report.meta.total);
    expect(csv.rows.map((line) => line.split(',').slice(0, 2).join('/')).sort()).toEqual(
      report.rows.map((row) => `${row.localWorkDate}/${row.employeeCode}`).sort(),
    );
    expect(csv.rows.every((line) => line.split(',')[3] === 'Operations')).toBe(true);

    // Narrowed to the late days, screen and API still agree.
    await page.getByRole('combobox', { name: 'Status' }).click();
    await page.getByRole('option', { name: 'Late', exact: true }).click();
    await expect(page).toHaveURL(/status=LATE/);
    await expect(figures).toContainText(card('Present', summary.late));
    await expect(table.getByRole('rowheader')).toHaveCount(Math.min(25, summary.late));

    // The attendance list for the same filter has the same number of days…
    await page.goto(`/attendance?${query}`);
    await expect(page.getByRole('table', { name: 'Attendance days' })).toBeVisible();
    await expect(page.getByRole('navigation', { name: 'Attendance pagination' })).toContainText(
      `of ${days.meta.total}`,
    );
    // …and the same number of late ones.
    await page.getByRole('combobox', { name: 'Lateness' }).click();
    await page.getByRole('option', { name: 'Late only' }).click();
    await expect(page).toHaveURL(/isLate=true/);
    if (summary.late > 0) {
      await expect(page.getByRole('navigation', { name: 'Attendance pagination' })).toContainText(
        `of ${summary.late}`,
      );
    } else {
      await expect(page.getByText('No attendance matches these filters')).toBeVisible();
    }
    expect(errors).toEqual([]);
  });

  test('the working-hours report and page show the API totals and export them', async ({ page, admin }) => {
    const errors = trackErrors(page);
    const timezone = (await me(admin)).organization.timezone;
    const to = localDate(timezone);
    const from = addDays(to, -20);
    const operations = (await admin.list<Named>('/departments', { q: 'Operations' })).data.find(
      (department) => department.name === 'Operations',
    )!;
    const filters = { from, to, departmentId: operations.id };
    const hours = await everyRow<HoursRow>(admin, '/reports/working-hours', filters);
    expect(hours.meta.total).toBeGreaterThan(0);
    const first = hours.rows[0]!;

    await signIn(page, 'admin', `/reports/working-hours?${new URLSearchParams(filters).toString()}`);
    const table = page.getByRole('table', { name: 'Working hours report' });
    await expect(table.getByRole('rowheader')).toHaveCount(Math.min(25, hours.meta.total));
    const row = table.getByRole('row').filter({ hasText: first.employeeCode });
    await expect(row).toContainText(first.employeeName);
    await expect(row).toContainText(duration(first.netWorkSeconds));

    const csv = await downloadCsv(page);
    expect(csv.filename).toBe(`working-hours_${from}_${to}.csv`);
    expect(csv.header).toBe(
      'Employee code,Employee,Department,Days scheduled,Days worked,Days absent,Late days,Gross work (h:mm),' +
        'Breaks (h:mm),Net work (h:mm),Scheduled (h:mm),Overtime (h:mm),Average net per day (h:mm)',
    );
    expect(csv.rows).toHaveLength(hours.meta.total);
    expect(csv.rows.map((line) => line.split(',')[0]).sort()).toEqual(
      hours.rows.map((entry) => entry.employeeCode).sort(),
    );

    // A range the API would refuse (more than 92 days) is explained without sending the request.
    await page.goto(`/reports/working-hours?from=${addDays(to, -120)}&to=${to}`);
    await expect(page.getByRole('alert').filter({ hasText: 'Adjust the date range' })).toBeVisible();
    await expect(page.getByRole('button', { name: 'Export CSV' })).toBeDisabled();

    // The Working Hours page of the administration menu is the same report.
    await page.goto(`/working-hours?${new URLSearchParams(filters).toString()}`);
    await expect(page.getByRole('heading', { level: 1, name: 'Working Hours' })).toBeVisible();
    await expect(
      page.getByRole('table', { name: 'Working hours report' }).getByRole('rowheader'),
    ).toHaveCount(Math.min(25, hours.meta.total));
    expect(errors).toEqual([]);
  });

  test('the dashboard shows the figures of the API summary', async ({ page, admin }) => {
    const errors = trackErrors(page);
    await signIn(page, 'admin', '/dashboard');
    const figures = page.getByRole('region', { name: 'Key figures' });
    await expect(figures).toContainText('Present today');
    const summary = await admin.get<{
      attendance: {
        scheduled: number;
        present: number;
        absent: number;
        late: number;
        onBreak: number;
        working: number;
        completed: number;
      };
    }>('/dashboard/summary');
    await expect(figures).toContainText(card('Present today', summary.attendance.present));
    await expect(figures).toContainText(`of ${summary.attendance.scheduled} scheduled`);
    await expect(figures).toContainText(card('Absent today', summary.attendance.absent));
    await expect(figures).toContainText(card('Late arrivals', summary.attendance.late));
    await expect(figures).toContainText(
      `On break${summary.attendance.onBreak}${summary.attendance.working} working · ${summary.attendance.completed} finished`,
    );
    expect(errors).toEqual([]);
  });

  test('sites: create, edit, archive and restore, with the API’s validation on the field', async ({
    page,
    admin,
  }) => {
    const errors = trackErrors(page);
    const name = unique('Site');
    await signIn(page, 'admin', '/settings/sites');
    const table = page.getByRole('table', { name: 'Sites' });
    await expect(table).toBeVisible();

    await page.getByRole('button', { name: 'Add site' }).first().click();
    const dialog = page.getByRole('dialog', { name: 'Add site' });
    await dialog.getByLabel(/^Name/).fill('Head Office');
    await dialog.getByRole('button', { name: 'Add site' }).click();
    await expect(dialog.getByLabel(/^Name/)).toHaveAccessibleDescription(/already exists/);
    await dialog.getByLabel(/^Name/).fill(name);
    await dialog.getByLabel(/^Address/).fill('1 Test Street');
    await dialog.getByRole('button', { name: 'Add site' }).click();
    await expectToast(page, `${name} created`);

    await page.getByRole('searchbox', { name: 'Search' }).fill(name);
    await expect(table.getByRole('rowheader')).toHaveCount(1);
    await page.getByRole('button', { name: `Actions for ${name}` }).click();
    await page.getByRole('menuitem', { name: 'Edit' }).click();
    const edit = page.getByRole('dialog', { name: 'Edit site' });
    await edit.getByLabel(/^Address/).fill('2 Test Street');
    await edit.getByRole('button', { name: 'Save changes' }).click();
    await expectToast(page, `${name} updated`);
    const stored = (await admin.list<Named & { address: string | null }>('/sites', { q: name })).data[0]!;
    expect(stored).toMatchObject({ name, address: '2 Test Street', status: 'ACTIVE' });

    await page.getByRole('button', { name: `Actions for ${name}` }).click();
    await page.getByRole('menuitem', { name: 'Archive' }).click();
    await page
      .getByRole('alertdialog', { name: 'Archive site' })
      .getByRole('button', { name: 'Archive' })
      .click();
    await expectToast(page, `${name} archived`);
    expect((await admin.get<Named>(`/sites/${stored.id}`)).status).toBe('ARCHIVED');

    await page.goto(`/settings/sites?status=ARCHIVED&q=${encodeURIComponent(name)}`);
    await page.getByRole('button', { name: `Actions for ${name}` }).click();
    await page.getByRole('menuitem', { name: 'Restore' }).click();
    await page
      .getByRole('alertdialog', { name: 'Restore site' })
      .getByRole('button', { name: 'Restore' })
      .click();
    await expectToast(page, `${name} restored`);
    expect((await admin.get<Named>(`/sites/${stored.id}`)).status).toBe('ACTIVE');
    expect(errors).toEqual([]);
  });

  test('organization settings: saved by a Super Admin, read-only for an Admin', async ({
    page,
    admin,
    secondBrowser,
  }) => {
    const errors = trackErrors(page);
    interface Organization {
      name: string;
      timezone: string;
      settings: { defaultLateGraceMinutes: number; auditRetentionDays: number; cameraNoticeText: string };
    }
    const before = await admin.get<Organization>('/organization');
    const grace = before.settings.defaultLateGraceMinutes === 7 ? 8 : 7;
    const notice = `Cameras are monitored for safety (${unique('notice')}).`;

    await signIn(page, 'superadmin', '/settings/organization');
    const form = page.getByRole('form', { name: 'Organization settings' });
    await expect(form.getByLabel(/^Organization name/)).toHaveValue(before.name);
    await form.getByLabel(/^Default late grace period/).fill(String(grace));
    await form.getByLabel(/^Camera notice text/).fill(notice);
    // Out of range: stopped by the form with the same bounds the API enforces (30–3650).
    await form.getByLabel(/^Audit log retention/).fill('5');
    await form.getByRole('button', { name: /^Save/ }).click();
    await expect(form.getByLabel(/^Audit log retention/)).toHaveAccessibleDescription(/between 30 and 3650/);
    expect((await admin.get<Organization>('/organization')).settings).toEqual(before.settings);
    await form.getByLabel(/^Audit log retention/).fill(String(before.settings.auditRetentionDays));
    await form.getByRole('button', { name: /^Save/ }).click();
    await expectToast(page, 'Organization settings saved');

    const after = await admin.get<Organization>('/organization');
    expect(after).toMatchObject({ name: before.name, timezone: before.timezone });
    expect(after.settings).toMatchObject({ defaultLateGraceMinutes: grace, cameraNoticeText: notice });
    // What the API itself refuses comes back on the nested path the form maps to its fields.
    expect(
      await admin.refusal('PATCH', '/organization', { body: { settings: { auditRetentionDays: 5 } } }),
    ).toEqual({
      status: 400,
      code: 'VALIDATION_ERROR',
    });

    // An Admin sees the same values but cannot change them.
    const other = await secondBrowser();
    await signIn(other.page, 'admin', '/settings/organization');
    const readOnly = other.page.getByRole('form', { name: 'Organization settings' });
    await expect(readOnly.getByLabel(/^Default late grace period/)).toHaveValue(String(grace));
    await expect(other.page.getByText('your role does not allow changing them')).toBeVisible();
    await expect(readOnly.getByRole('button', { name: /^Save/ })).toHaveCount(0);

    await admin.patch('/organization', { settings: before.settings });
    expect(errors).toEqual([]);
  });

  test('the audit log shows what was just done: who, when, on what, with the details', async ({
    page,
    admin,
    secondBrowser,
  }) => {
    test.slow();
    const errors = trackErrors(page);
    const timezone = (await me(admin)).organization.timezone;
    const siteName = unique('Audited Site');
    const startedAt = Date.now();

    // An Admin does three things through the screens: adds a site, renames it, exports a report.
    await signIn(page, 'admin', '/settings/sites');
    await page.getByRole('button', { name: 'Add site' }).first().click();
    const dialog = page.getByRole('dialog', { name: 'Add site' });
    await dialog.getByLabel(/^Name/).fill(siteName);
    await dialog.getByRole('button', { name: 'Add site' }).click();
    await expectToast(page, `${siteName} created`);
    const site = (await admin.list<Named>('/sites', { q: siteName })).data[0]!;
    await page.getByRole('searchbox', { name: 'Search' }).fill(siteName);
    await page.getByRole('button', { name: `Actions for ${siteName}` }).click();
    await page.getByRole('menuitem', { name: 'Edit' }).click();
    const edit = page.getByRole('dialog', { name: 'Edit site' });
    await edit.getByLabel(/^Address/).fill('9 Audit Lane');
    await edit.getByRole('button', { name: 'Save changes' }).click();
    await expectToast(page, `${siteName} updated`);
    await page.goto('/reports');
    await downloadCsv(page);
    await expectToast(page, 'Export downloaded');

    // The API recorded each of them against the Admin.
    const recorded = (
      await admin.list<AuditEntry>('/audit-logs', { entityId: site.id, sort: 'createdAt:asc' })
    ).data;
    expect(recorded.map((entry) => entry.action)).toEqual(['site.created', 'site.updated']);
    expect(recorded.every((entry) => entry.actor?.email === 'admin@demo.local')).toBe(true);
    expect(Date.parse(recorded[0]!.createdAt)).toBeGreaterThanOrEqual(startedAt - 5_000);
    const exported = (await admin.list<AuditEntry>('/audit-logs', { action: 'report.exported', pageSize: 1 }))
      .data[0]!;
    expect(exported.actor?.email).toBe('admin@demo.local');
    expect(Date.parse(exported.createdAt)).toBeGreaterThanOrEqual(startedAt - 5_000);

    // An Auditor finds them in the audit log screen.
    const auditor = await secondBrowser();
    const auditorErrors = trackErrors(auditor.page);
    await signIn(auditor.page, 'auditor', '/audit-logs');
    const table = auditor.page.getByRole('table', { name: 'Audit log entries' });
    await expect(table).toBeVisible();
    // Newest first: this sign-in on top, the Admin's export just below it.
    await expect(table.getByRole('row').nth(1)).toContainText('auth.login_succeeded');
    await expect(table.getByRole('row').nth(1)).toContainText('Demo Auditor');
    await expect(table.getByRole('row').filter({ hasText: 'report.exported' }).first()).toContainText(
      'Demo Admin',
    );

    // Filtered by action and by actor.
    await auditor.page.getByRole('searchbox', { name: 'Action' }).fill('site.created');
    await expect(auditor.page).toHaveURL(/action=site\.created/);
    await auditor.page.getByRole('combobox', { name: 'Actor' }).click();
    await auditor.page.getByRole('option', { name: /Demo Admin \(admin@demo\.local\)/ }).click();
    await expect(auditor.page).toHaveURL(/actorUserId=/);
    const created = table.getByRole('row').filter({ hasText: site.id.slice(0, 8) });
    await expect(created).toHaveCount(1);
    await expect(created).toContainText('Site created');
    await expect(created).toContainText('Demo Admin');
    // The time is the organization's, not the browser's (the browser runs in another timezone).
    await expect(created).toContainText(localTime(timezone, recorded[0]!.createdAt));
    await expect(table.getByRole('rowheader').filter({ hasNotText: 'site.created' })).toHaveCount(0);

    // The details carry the entity id, the request id and what was stored.
    await created.getByRole('button', { name: /^Show details for Site created/ }).click();
    const details = auditor.page.getByLabel('Audit entry details (JSON)');
    await expect(details).toContainText(siteName);
    await expect(table).toContainText(site.id);
    await expect(table).toContainText('admin@demo.local');

    // Searching by the entity finds both entries of the site; today's date range keeps them.
    await auditor.page.goto(`/audit-logs?q=${site.id}&from=${localDate(timezone)}&to=${localDate(timezone)}`);
    await expect(table.getByRole('rowheader')).toHaveCount(2);
    await expect(table.getByRole('rowheader').first()).toContainText('site.updated');
    await expect(table.getByRole('rowheader').last()).toContainText('site.created');
    // Yesterday only: nothing of it.
    const yesterday = addDays(localDate(timezone), -1);
    await auditor.page.goto(`/audit-logs?q=${site.id}&from=${yesterday}&to=${yesterday}`);
    await expect(auditor.page.getByText('No audit entries match these filters')).toBeVisible();

    expect(auditorErrors).toEqual([]);
    expect(errors).toEqual([]);
  });
});

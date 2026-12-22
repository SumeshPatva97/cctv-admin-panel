import { screen, waitFor, within } from '@testing-library/react';
import { http, HttpResponse } from 'msw';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { addCalendarDays, todayInTimeZone } from '@/lib/datetime';
import { apiErrorResponse, apiUrl, renderApp, server, signInAs } from '@/test';
import type { ReportExportRequest } from '@/types/api';

const today = () => todayInTimeZone('Asia/Kolkata');

async function table(name: string) {
  const element = await screen.findByRole('table', { name });
  await waitFor(() => expect(element).not.toHaveAttribute('aria-busy'));
  return element;
}

// jsdom has no object URLs; the download helper needs them to hand the file to the browser.
beforeEach(() => {
  URL.createObjectURL = vi.fn(() => 'blob:mock');
  URL.revokeObjectURL = vi.fn();
  vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => undefined);
});
afterEach(() => vi.restoreAllMocks());

describe('reports — attendance', () => {
  it('shows the summary and rows for the default 30-day period', async () => {
    signInAs('admin');
    renderApp('/reports');

    const summary = await screen.findByRole('region', { name: 'Attendance summary' });
    await waitFor(() => expect(within(summary).queryByRole('status')).not.toBeInTheDocument());
    for (const label of ['Present', 'Late', 'Absent', 'Total worked']) {
      expect(within(summary).getByText(label)).toBeInTheDocument();
    }
    const rows = await table('Attendance report');
    expect(within(rows).getAllByRole('rowheader')).toHaveLength(25);
    expect(screen.getByLabelText('Date range (up to 92 days): from')).toHaveValue(
      addCalendarDays(today(), -29),
    );
  });

  it('filters by status including ABSENT, in the URL', async () => {
    signInAs('admin');
    const { user, router } = renderApp('/reports');
    await table('Attendance report');

    await user.click(screen.getByRole('combobox', { name: 'Status' }));
    await user.click(await screen.findByRole('option', { name: 'Absent' }));

    await waitFor(() => expect(router.state.location.search).toBe('?status=ABSENT'));
    await waitFor(async () => {
      const rows = within(await table('Attendance report'))
        .getAllByRole('row')
        .slice(1);
      expect(rows.length).toBeGreaterThan(0);
      for (const row of rows) expect(row).toHaveTextContent('Absent');
    });
    // With only absences selected, nothing was worked.
    const summary = screen.getByRole('region', { name: 'Attendance summary' });
    await waitFor(() => expect(within(summary).getByText('0m')).toBeInTheDocument());
  });

  it('enforces the 92-day limit before calling the API', async () => {
    signInAs('admin');
    let requests = 0;
    server.use(http.get(apiUrl('/reports/attendance'), () => void requests++));
    const from = addCalendarDays(today(), -120);
    renderApp(`/reports?from=${from}&to=${today()}`);

    expect(await screen.findByRole('alert')).toHaveTextContent('Choose a range of at most 92 days.');
    expect(screen.queryByRole('table', { name: 'Attendance report' })).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Export CSV' })).toBeDisabled();
    expect(requests).toBe(0);
    // The pickers themselves do not allow going past the limit.
    expect(screen.getByLabelText('Date range (up to 92 days): to')).toHaveAttribute(
      'max',
      addCalendarDays(from, 91),
    );
    expect(screen.getByLabelText('Date range (up to 92 days): from')).toHaveAttribute(
      'min',
      addCalendarDays(today(), -91),
    );
  });

  it('accepts exactly 92 days', async () => {
    signInAs('admin');
    renderApp(`/reports?from=${addCalendarDays(today(), -91)}&to=${today()}`);
    expect(await table('Attendance report')).toBeInTheDocument();
  });
});

describe('reports — CSV export', () => {
  it('exports the current filters and confirms the download', async () => {
    signInAs('admin');
    let exported: ReportExportRequest | undefined;
    server.use(
      http.post(apiUrl('/reports/exports'), async ({ request }) => {
        exported = (await request.clone().json()) as ReportExportRequest;
        return undefined;
      }),
    );
    const from = addCalendarDays(today(), -9);
    const { user } = renderApp(`/reports?from=${from}&status=LATE`);
    await table('Attendance report');

    await user.click(screen.getByRole('button', { name: 'Export CSV' }));

    expect(await screen.findByText('Export downloaded')).toBeInTheDocument();
    expect(exported).toEqual({ report: 'attendance', filters: { from, to: today(), status: 'LATE' } });
    expect(URL.createObjectURL).toHaveBeenCalledTimes(1);
    const blob = vi.mocked(URL.createObjectURL).mock.calls[0]![0] as Blob;
    const csv = await blob.text();
    expect(csv.split('\r\n')[0]).toContain(
      'Date,Employee code,Employee,Department,Shift,Status,First check-in (Asia/Kolkata)',
    );
    expect(csv).toContain(',LATE,');
  });

  it('explains a 422 (too many rows)', async () => {
    signInAs('admin');
    server.use(
      http.post(apiUrl('/reports/exports'), () =>
        apiErrorResponse(422, 'UNPROCESSABLE', 'Export exceeds 50000 rows'),
      ),
    );
    const { user } = renderApp('/reports/working-hours');
    await table('Working hours report');
    await user.click(screen.getByRole('button', { name: 'Export CSV' }));

    expect(await screen.findByText('Export failed')).toBeInTheDocument();
    expect(
      screen.getAllByText(/This export is too large \(more than 50,000 rows\)\. Shorten the date range/)
        .length,
    ).toBeGreaterThan(0);
    expect(URL.createObjectURL).not.toHaveBeenCalled();
    // The button is usable again.
    expect(screen.getByRole('button', { name: 'Export CSV' })).toBeEnabled();
  });

  it('explains a 429 using Retry-After', async () => {
    signInAs('admin');
    server.use(
      http.post(apiUrl('/reports/exports'), () =>
        apiErrorResponse(429, 'RATE_LIMITED', 'Too many requests', undefined, { 'Retry-After': '75' }),
      ),
    );
    const { user } = renderApp('/reports');
    await table('Attendance report');
    await user.click(screen.getByRole('button', { name: 'Export CSV' }));

    expect(
      await screen.findByText('Too many exports in a short time. Try again in 75 seconds.'),
    ).toBeInTheDocument();
  });

  it('sends the report name of the active tab', async () => {
    signInAs('admin');
    let report: string | undefined;
    server.use(
      http.post(apiUrl('/reports/exports'), async ({ request }) => {
        report = ((await request.clone().json()) as ReportExportRequest).report;
        return new HttpResponse('a,b\r\n', { headers: { 'Content-Type': 'text/csv' } });
      }),
    );
    const { user } = renderApp('/reports/camera-health');
    await table('Camera health report');
    await user.click(screen.getByRole('button', { name: 'Export CSV' }));
    await screen.findByText('Export downloaded');
    expect(report).toBe('camera-health');
  });
});

describe('reports — visibility by role', () => {
  it('hides the camera-health tab and the route from a manager (no cameras:read)', async () => {
    signInAs('manager');
    const first = renderApp('/reports');
    await table('Attendance report');
    const tabs = screen.getByRole('navigation', { name: 'Reports' });
    expect(
      within(tabs)
        .getAllByRole('link')
        .map((link) => link.textContent),
    ).toEqual(['Attendance', 'Working hours']);
    // Managers may export.
    expect(screen.getByRole('button', { name: 'Export CSV' })).toBeInTheDocument();
    first.unmount();

    renderApp('/reports/camera-health');
    expect(await screen.findByText('Error 403')).toBeInTheDocument();
  });

  it('shows camera health to an auditor but no export button (no reports:export)', async () => {
    signInAs('auditor');
    renderApp('/reports/camera-health');
    const rows = await table('Camera health report');
    expect(within(rows).getAllByRole('rowheader').length).toBeGreaterThan(3);
    expect(screen.getByRole('navigation', { name: 'Reports' })).toHaveTextContent('Camera health');
    expect(screen.queryByRole('button', { name: 'Export CSV' })).not.toBeInTheDocument();
  });

  it('scopes a manager’s report to their team', async () => {
    signInAs('manager');
    renderApp('/reports/working-hours?pageSize=100');
    const rows = await table('Working hours report');
    const names = within(rows)
      .getAllByRole('rowheader')
      .map((cell) => cell.textContent ?? '');
    expect(names.some((name) => name.includes('Elena Dsouza'))).toBe(true);
    expect(names.some((name) => name.includes('Farhan Ali'))).toBe(false);
  });

  it('refuses employees', async () => {
    signInAs('employee');
    renderApp('/reports');
    expect(await screen.findByText('Error 403')).toBeInTheDocument();
  });
});

describe('admin working hours page', () => {
  it('shows per-employee totals from the working-hours report', async () => {
    signInAs('admin');
    renderApp('/working-hours');

    expect(await screen.findByRole('heading', { level: 1, name: 'Working Hours' })).toBeInTheDocument();
    const rows = await table('Working hours report');
    const elena = within(rows).getByRole('row', { name: /Elena Dsouza/ });
    expect(elena).toHaveTextContent(/\d+h \d{2}m/);
    expect(within(rows).getByRole('columnheader', { name: 'Overtime' })).toBeInTheDocument();
  });
});

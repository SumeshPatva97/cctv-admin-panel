import { screen, waitFor, within } from '@testing-library/react';
import type { UserEvent } from '@testing-library/user-event';
import { http } from 'msw';
import { describe, expect, it } from 'vitest';
import { addCalendarDays, todayInTimeZone } from '@/lib/datetime';
import { attendanceDays, attendanceEvents, corrections, workSessions } from '@/mocks/db/seeds/attendance';
import { apiErrorResponse, apiUrl, employeeId, renderApp, server, signInAs } from '@/test';

const today = () => todayInTimeZone('Asia/Kolkata');

/** The most recent fully completed day of a seed employee. */
function latestCompletedDay(employeeNumber: number) {
  const id = employeeId(employeeNumber);
  const day = attendanceDays
    .filter((row) => row.employeeId === id && row.localWorkDate < today())
    .filter((row) => workSessions.filter((session) => session.dayId === row.id).every((session) => session.endedAt))
    .sort((a, b) => b.localWorkDate.localeCompare(a.localWorkDate))[0];
  if (!day) throw new Error(`No completed day for employee ${employeeNumber}`);
  return day;
}

async function table(name: string) {
  const element = await screen.findByRole('table', { name });
  await waitFor(() => expect(element).not.toHaveAttribute('aria-busy'));
  return element;
}

async function choose(user: UserEvent, label: string | RegExp, option: string | RegExp, scope: ReturnType<typeof within> = screen) {
  await user.click(scope.getByRole('combobox', { name: label }));
  await user.click(await screen.findByRole('option', { name: option }));
}

describe('admin attendance — list and URL-synced filters', () => {
  it('defaults to the last 7 days and lists days of everyone in scope', async () => {
    signInAs('admin');
    const { router } = renderApp('/attendance');
    const list = await table('Attendance days');

    expect(within(list).getAllByRole('rowheader').length).toBeGreaterThan(5);
    expect(screen.getByLabelText('Date range: from')).toHaveValue(addCalendarDays(today(), -6));
    expect(screen.getByLabelText('Date range: to')).toHaveValue(today());
    // Defaults are not written to the URL.
    expect(router.state.location.search).toBe('');
    expect(screen.getByRole('link', { name: 'Correction requests' })).toBeInTheDocument();
  });

  it('writes filters to the URL and restores them from it', async () => {
    signInAs('admin');
    const { user, router } = renderApp('/attendance');
    await table('Attendance days');

    await choose(user, 'Lateness', 'Late only');
    await waitFor(() => expect(router.state.location.search).toBe('?isLate=true'));
    await waitFor(async () => {
      const rows = within(await table('Attendance days')).getAllByRole('row').slice(1);
      expect(rows.length).toBeGreaterThan(0);
      for (const row of rows) expect(row).toHaveTextContent(/Late \d+ min/);
    });

    await choose(user, 'Department', 'Security');
    await waitFor(() => expect(new URLSearchParams(router.state.location.search).get('departmentId')).toMatch(/^0{8}-/));
    await waitFor(async () => {
      for (const cell of within(await table('Attendance days')).getAllByRole('rowheader')) {
        expect(cell).toHaveTextContent('Security');
      }
    });

    await user.click(screen.getAllByRole('button', { name: 'Clear filters' })[0]!);
    await waitFor(() => expect(router.state.location.search).toBe(''));
  });

  it('applies every filter found in the URL', async () => {
    signInAs('admin');
    const from = addCalendarDays(today(), -20);
    const to = addCalendarDays(today(), -1);
    renderApp(`/attendance?from=${from}&to=${to}&employeeId=${employeeId(12)}&status=COMPLETED&sort=netWorkSeconds%3Aasc`);
    const list = await table('Attendance days');

    expect(screen.getByLabelText('Date range: from')).toHaveValue(from);
    expect(screen.getByRole('combobox', { name: 'Employee' })).toHaveTextContent('Leela Menon');
    expect(screen.getByRole('combobox', { name: 'Status' })).toHaveTextContent('Completed');
    for (const cell of within(list).getAllByRole('rowheader')) expect(cell).toHaveTextContent('Leela Menon');
    expect(within(list).getByRole('columnheader', { name: /Worked/ })).toHaveAttribute('aria-sort', 'ascending');
  });

  it('asks for a valid range instead of calling the API with a broken one', async () => {
    signInAs('admin');
    renderApp(`/attendance?from=${today()}&to=${addCalendarDays(today(), -3)}`);
    expect(await screen.findByText('The start date must not be after the end date.')).toBeInTheDocument();
    expect(screen.queryByRole('table', { name: 'Attendance days' })).not.toBeInTheDocument();
  });
});

describe('admin attendance — role-based visibility', () => {
  it('scopes a manager to their team and offers the review queue', async () => {
    signInAs('manager');
    renderApp(`/attendance?from=${addCalendarDays(today(), -20)}&to=${today()}&pageSize=100`);
    const list = await table('Attendance days');

    const names = within(list)
      .getAllByRole('rowheader')
      .map((cell) => cell.textContent ?? '');
    expect(names.some((name) => name.includes('Elena Dsouza'))).toBe(true);
    // Security staff are outside Maya's team.
    expect(names.some((name) => name.includes('Omar Sheikh') || name.includes('Farhan Ali'))).toBe(false);
    expect(screen.getByRole('link', { name: 'Correction requests' })).toBeInTheDocument();
  });

  it('lets an auditor read but neither review nor adjust', async () => {
    signInAs('auditor');
    const day = latestCompletedDay(12);
    const { user } = renderApp(`/attendance?from=${addCalendarDays(today(), -30)}&employeeId=${employeeId(12)}`);
    await table('Attendance days');

    expect(screen.queryByRole('link', { name: 'Correction requests' })).not.toBeInTheDocument();
    await user.click(screen.getAllByRole('link', { name: /^\w{3}, \d+ \w{3}$/ })[0]!);
    expect(await screen.findByRole('heading', { level: 1, name: 'Leela Menon' })).toBeInTheDocument();
    expect(await screen.findByRole('table', { name: 'Work sessions and breaks' })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Adjust record' })).not.toBeInTheDocument();
    expect(day.employeeId).toBe(employeeId(12));
  });

  it('sends an auditor who opens the review queue a 403, and refuses employees entirely', async () => {
    signInAs('auditor');
    const first = renderApp('/attendance/corrections');
    expect(await screen.findByText('Error 403')).toBeInTheDocument();
    first.unmount();

    signInAs('employee');
    renderApp('/attendance');
    expect(await screen.findByText('Error 403')).toBeInTheDocument();
  });

  it('hides a day outside the caller scope behind a 404', async () => {
    signInAs('manager');
    renderApp(`/attendance/days/${latestCompletedDay(13).id}`); // Farhan, Security
    expect(await screen.findByRole('heading', { level: 1, name: 'Attendance record not found' })).toBeInTheDocument();
  });
});

describe('admin attendance — day detail and adjustment', () => {
  it('shows sessions, breaks and the event history of a day', async () => {
    signInAs('admin');
    // The day Leela's seeded correction request refers to.
    const dayId = corrections.find((row) => row.employeeId === employeeId(12) && row.status === 'PENDING')!.attendanceDayId;
    renderApp(`/attendance/days/${dayId}`);

    expect(await screen.findByRole('heading', { level: 1, name: 'Leela Menon' })).toBeInTheDocument();
    const sessions = await screen.findByRole('table', { name: 'Work sessions and breaks' });
    expect(within(sessions).getByRole('rowheader', { name: /Session 1/ })).toBeInTheDocument();
    expect(within(sessions).getByText(/Meal break: \d{2}:\d{2}–\d{2}:\d{2}/)).toBeInTheDocument();

    const history = within(screen.getByRole('list', { name: 'Attendance events' })).getAllByRole('listitem');
    expect(history[0]).toHaveTextContent('Checked in');
    expect(history.at(-1)).toHaveTextContent('Checked out');
    // A pending correction request for this day is listed with it.
    expect(screen.getByText('“Covered the evening delivery; forgot to check out at the gate.”')).toBeInTheDocument();
  });

  it('requires a reason for an adjustment, applies it and records who, why, before and after', async () => {
    signInAs('admin');
    const day = latestCompletedDay(11);
    const { user } = renderApp(`/attendance/days/${day.id}`);
    await user.click(await screen.findByRole('button', { name: 'Adjust record' }));
    const dialog = await screen.findByRole('dialog', { name: 'Adjust attendance' });

    await choose(user, 'What needs to change?', 'Remove a work session', within(dialog));
    await choose(user, /Work session/, /^Session 1/, within(dialog));
    await user.click(within(dialog).getByRole('button', { name: 'Apply adjustment' }));

    const reason = within(dialog).getByLabelText(/^Reason for the adjustment/);
    await waitFor(() => expect(reason).toHaveAccessibleDescription(/Explain the reason in at least 5 characters/));
    expect(reason).toHaveAttribute('aria-invalid', 'true');
    expect(attendanceEvents.filter((event) => event.dayId === day.id && event.eventType === 'ADMIN_ADJUSTMENT')).toHaveLength(0);

    await user.type(reason, 'Checked in by mistake on a day off');
    await user.click(within(dialog).getByRole('button', { name: 'Apply adjustment' }));

    expect(await screen.findByText('Attendance record adjusted')).toBeInTheDocument();
    await waitFor(() => expect(screen.queryByRole('dialog', { name: 'Adjust attendance' })).not.toBeInTheDocument());

    const history = screen.getByRole('list', { name: 'Attendance events' });
    const adjustment = await within(history).findByText('Record adjusted');
    const item = adjustment.closest('li')!;
    expect(item).toHaveTextContent('By Arjun Mehta');
    expect(item).toHaveTextContent('Remove a work session');
    expect(item).toHaveTextContent('Removed (voided)');
    expect(item).toHaveTextContent('Checked in by mistake on a day off');
    expect(within(screen.getByRole('table', { name: 'Work sessions and breaks' })).getByText('Removed')).toBeInTheDocument();
    expect(screen.getAllByText('Adjusted').length).toBeGreaterThan(0);
  });

  it('shows an overlap reported by the API on the time field and keeps the dialog open', async () => {
    signInAs('admin');
    const day = latestCompletedDay(14);
    server.use(
      http.post(apiUrl('/attendance/adjustments'), () =>
        apiErrorResponse(409, 'CONFLICT', 'This would overlap another work session of the same employee', [
          { path: 'change.startedAt', message: 'Overlaps a session on the previous day' },
        ]),
      ),
    );
    const { user } = renderApp(`/attendance/days/${day.id}`);
    await user.click(await screen.findByRole('button', { name: 'Adjust record' }));
    const dialog = await screen.findByRole('dialog', { name: 'Adjust attendance' });

    await choose(user, 'What needs to change?', 'Add a work session', within(dialog));
    await user.type(within(dialog).getByLabelText('Start time'), '01:00');
    await user.type(within(dialog).getByLabelText('End time'), '02:00');
    await user.type(within(dialog).getByLabelText(/^Reason for the adjustment/), 'Night call-out');
    await user.click(within(dialog).getByRole('button', { name: 'Apply adjustment' }));

    await waitFor(() =>
      expect(within(dialog).getByLabelText('Start time')).toHaveAccessibleDescription(/Overlaps a session on the previous day/),
    );
    expect(screen.getByRole('dialog', { name: 'Adjust attendance' })).toBeInTheDocument();
  });
});

describe('correction review queue', () => {
  const pendingFor = (employeeNumber: number) =>
    corrections.find((row) => row.employeeId === employeeId(employeeNumber) && row.status === 'PENDING')!;

  it('lists pending requests in scope and never offers the reviewer their own request', async () => {
    signInAs('manager');
    renderApp('/attendance/corrections');
    const queue = await table('Correction requests to review');

    const names = within(queue)
      .getAllByRole('rowheader')
      .map((cell) => cell.textContent ?? '');
    expect(names.some((name) => name.includes('Leela Menon'))).toBe(true);
    expect(names.some((name) => name.includes('Elena Dsouza'))).toBe(true);
    // Farhan (Security) is outside the manager's team.
    expect(names.some((name) => name.includes('Farhan Ali'))).toBe(false);

    const own = within(queue).getByRole('row', { name: /Maya Fernandes/ });
    expect(own).toHaveTextContent('Your own request');
    expect(within(own).queryByRole('button', { name: /Approve/ })).not.toBeInTheDocument();
    expect(within(own).queryByRole('button', { name: /Reject/ })).not.toBeInTheDocument();
    expect(within(queue).getByRole('button', { name: 'Approve request of Leela Menon' })).toBeInTheDocument();
  });

  it('approves a request with an optional note and applies the change', async () => {
    signInAs('manager');
    const request = pendingFor(12);
    const { user } = renderApp('/attendance/corrections');
    const queue = await table('Correction requests to review');

    await user.click(within(queue).getByRole('button', { name: 'Approve request of Leela Menon' }));
    const dialog = await screen.findByRole('dialog', { name: 'Approve correction' });
    expect(dialog).toHaveTextContent('Covered the evening delivery');
    await user.type(within(dialog).getByLabelText('Note (optional)'), 'Confirmed with the gate log');
    await user.click(within(dialog).getByRole('button', { name: 'Approve' }));

    expect(await screen.findByText('Request approved and applied')).toBeInTheDocument();
    await waitFor(() => expect(screen.queryByRole('row', { name: /Leela Menon/ })).not.toBeInTheDocument());
    expect(corrections.get(request.id)).toMatchObject({ status: 'APPROVED', reviewNote: 'Confirmed with the gate log' });
    expect(
      attendanceEvents.filter((event) => event.dayId === request.attendanceDayId && event.eventType === 'ADMIN_ADJUSTMENT'),
    ).toHaveLength(1);
  });

  it('requires a note to reject', async () => {
    signInAs('manager');
    const request = pendingFor(10);
    const { user } = renderApp('/attendance/corrections');
    const queue = await table('Correction requests to review');

    await user.click(within(queue).getByRole('button', { name: 'Reject request of Tara Bose' }));
    const dialog = await screen.findByRole('dialog', { name: 'Reject correction' });
    await user.click(within(dialog).getByRole('button', { name: 'Reject' }));

    const note = within(dialog).getByLabelText(/^Reason for rejecting/);
    await waitFor(() => expect(note).toHaveAccessibleDescription(/Explain why the request is rejected/));
    expect(corrections.get(request.id)!.status).toBe('PENDING');

    await user.type(note, 'The roster shows this was a working day.');
    await user.click(within(dialog).getByRole('button', { name: 'Reject' }));

    expect(await screen.findByText('Request rejected')).toBeInTheDocument();
    expect(corrections.get(request.id)).toMatchObject({
      status: 'REJECTED',
      reviewNote: 'The roster shows this was a working day.',
    });
  });

  it('handles a concurrent decision (409) by explaining and refetching', async () => {
    signInAs('manager');
    const request = pendingFor(12);
    const { user } = renderApp('/attendance/corrections');
    const queue = await table('Correction requests to review');
    await user.click(within(queue).getByRole('button', { name: 'Approve request of Leela Menon' }));
    const dialog = await screen.findByRole('dialog', { name: 'Approve correction' });

    // Another reviewer rejects it while this dialog is open.
    corrections.update(request.id, { status: 'REJECTED', reviewNote: 'Duplicate request' });
    await user.click(within(dialog).getByRole('button', { name: 'Approve' }));

    expect(await screen.findByText('This request could not be reviewed')).toBeInTheDocument();
    expect(screen.getByText('This request has already been rejected')).toBeInTheDocument();
    await waitFor(() => expect(screen.queryByRole('dialog', { name: 'Approve correction' })).not.toBeInTheDocument());
    // The refreshed pending list no longer contains it.
    await waitFor(() => expect(screen.queryByRole('row', { name: /Leela Menon/ })).not.toBeInTheDocument());
  });

  it('shows an admin every pending request, including other teams', async () => {
    signInAs('admin');
    renderApp('/attendance/corrections');
    const queue = await table('Correction requests to review');
    expect(within(queue).getAllByRole('rowheader')).toHaveLength(5);
    expect(within(queue).getByRole('row', { name: /Farhan Ali/ })).toBeInTheDocument();
  });
});

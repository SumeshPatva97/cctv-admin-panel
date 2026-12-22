import { screen, waitFor, within } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { addCalendarDays, todayInTimeZone } from '@/lib/datetime';
import { attendanceDays, corrections, workSessions } from '@/mocks/db/seeds/attendance';
import { employeeId, renderApp, signInAs } from '@/test';

const ELENA = employeeId(4);
const today = () => todayInTimeZone('Asia/Kolkata');

async function table(name: string) {
  const element = await screen.findByRole('table', { name });
  await waitFor(() => expect(element).not.toHaveAttribute('aria-busy'));
  return element;
}

/** A recent scheduled weekday on which Elena has no attendance record. */
function dayWithoutAttendance(): string {
  const recorded = new Set(attendanceDays.filter((day) => day.employeeId === ELENA).map((day) => day.localWorkDate));
  for (let back = 1; back < 30; back++) {
    const date = addCalendarDays(today(), -back);
    if (!recorded.has(date)) return date;
  }
  throw new Error('Elena has attendance on every recent day');
}

describe('my attendance', () => {
  it('lists only the signed-in employee, newest first, for the last 30 days', async () => {
    signInAs('employee');
    renderApp('/me/attendance');
    const list = await table('My attendance days');

    const mine = attendanceDays.filter(
      (day) => day.employeeId === ELENA && day.localWorkDate >= addCalendarDays(today(), -29),
    ).length;
    expect(mine).toBeGreaterThan(5);
    expect(screen.getByRole('navigation', { name: 'My attendance pagination' })).toHaveTextContent(`of ${mine}`);
    // Newest first — the API's fixed order for this list (it cannot be sorted).
    const dates = within(list)
      .getAllByRole('link')
      .map((link) => attendanceDays.get(link.getAttribute('href')!.split('/').pop())!.localWorkDate);
    expect(dates).toEqual([...dates].sort().reverse());
    expect(within(list).getByRole('columnheader', { name: /Date/ })).not.toHaveAttribute('aria-sort');
    expect(screen.getByLabelText('Date range: from')).toHaveValue(addCalendarDays(today(), -29));
  });

  it('opens a day with sessions, breaks and history, and offers a correction for that date', async () => {
    signInAs('employee');
    const { user } = renderApp('/me/attendance');
    const list = await table('My attendance days');
    const firstLink = within(list).getAllByRole('link')[0]!;
    const date = attendanceDays.get(firstLink.getAttribute('href')!.split('/').pop())!.localWorkDate;

    await user.click(firstLink);

    expect(await screen.findByRole('table', { name: 'Work sessions and breaks' })).toBeInTheDocument();
    expect(screen.getByRole('list', { name: 'Attendance events' })).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Request a correction' })).toHaveAttribute(
      'href',
      `/me/corrections/new?date=${date}`,
    );
  });

  it('does not reveal another employee’s day', async () => {
    signInAs('employee');
    const other = attendanceDays.find((day) => day.employeeId === employeeId(13))!;
    renderApp(`/me/attendance/${other.id}`);
    expect(await screen.findByRole('heading', { level: 1, name: 'Attendance day not found' })).toBeInTheDocument();
  });
});

describe('my working hours', () => {
  it('summarises the period and lists the daily totals', async () => {
    signInAs('employee');
    renderApp('/me/working-hours');

    const totals = await screen.findByRole('region', { name: 'Totals' });
    await waitFor(() => expect(within(totals).queryByRole('status')).not.toBeInTheDocument());
    for (const label of ['Worked', 'Scheduled', 'Days worked', 'Late days', 'Breaks']) {
      expect(within(totals).getByText(label)).toBeInTheDocument();
    }
    // Durations use the shared "7h 45m" format.
    expect(within(totals).getAllByText(/^\d+h \d{2}m$/).length).toBeGreaterThanOrEqual(2);

    const daily = await screen.findByRole('table', { name: 'Worked time per day' });
    expect(within(daily).getAllByRole('rowheader').length).toBeGreaterThan(5);
  });

  it('shows an empty state for a period without attendance', async () => {
    signInAs('employee');
    renderApp('/me/working-hours?from=2025-01-01&to=2025-01-31');
    expect(await screen.findByText('No attendance in this period')).toBeInTheDocument();
  });
});

describe('my correction requests', () => {
  it('lists my requests with their status and review note', async () => {
    signInAs('employee');
    renderApp('/me/corrections');
    const list = await table('My correction requests');

    const rows = within(list).getAllByRole('row').slice(1);
    expect(rows).toHaveLength(2);
    expect(list).toHaveTextContent('Pending');
    expect(list).toHaveTextContent('Rejected');
    expect(list).toHaveTextContent('The door log shows the original time is correct.');
    // Only the pending request can be cancelled.
    expect(within(list).getAllByRole('button', { name: /^Cancel request for/ })).toHaveLength(1);
  });

  it('cancels a pending request after confirmation', async () => {
    signInAs('employee');
    const pending = corrections.find((row) => row.employeeId === ELENA && row.status === 'PENDING')!;
    const { user } = renderApp('/me/corrections');
    const list = await table('My correction requests');

    await user.click(within(list).getByRole('button', { name: /^Cancel request for/ }));
    const dialog = await screen.findByRole('alertdialog', { name: 'Cancel this request?' });
    await user.click(within(dialog).getByRole('button', { name: 'Cancel request' }));

    expect(await screen.findByText('Request cancelled')).toBeInTheDocument();
    expect(corrections.get(pending.id)!.status).toBe('CANCELLED');
    await waitFor(() => expect(screen.queryByRole('button', { name: /^Cancel request for/ })).not.toBeInTheDocument());
  });

  it('validates a new request in the browser, then submits a missing session for review', async () => {
    signInAs('employee');
    const date = dayWithoutAttendance();
    const { user, router } = renderApp(`/me/corrections/new?date=${date}`);

    expect(await screen.findByText(/^Nothing is recorded on/)).toBeInTheDocument();
    // Without sessions only "add" is possible.
    await user.click(screen.getByRole('combobox', { name: 'What needs to change?' }));
    expect(await screen.findByRole('option', { name: 'Change a work session' })).toHaveAttribute('aria-disabled', 'true');
    await user.click(screen.getByRole('option', { name: 'Add a work session' }));

    await user.click(screen.getByRole('button', { name: 'Send request' }));
    expect(await screen.findByText('Enter the start time')).toBeInTheDocument();
    expect(screen.getByText('Enter the end time')).toBeInTheDocument();
    expect(screen.getByText('Explain the reason in at least 5 characters')).toBeInTheDocument();

    await user.type(screen.getByLabelText('Start time'), '17:00');
    await user.type(screen.getByLabelText('End time'), '09:00');
    await user.type(screen.getByLabelText(/^Reason/), 'Badge reader was offline all day.');
    await user.click(screen.getByRole('button', { name: 'Send request' }));
    expect(await screen.findByText('The end must be after the start')).toBeInTheDocument();
    expect(corrections.filter((row) => row.employeeId === ELENA)).toHaveLength(2);

    await user.clear(screen.getByLabelText('Start time'));
    await user.type(screen.getByLabelText('Start time'), '09:00');
    await user.clear(screen.getByLabelText('End time'));
    await user.type(screen.getByLabelText('End time'), '17:30');
    await user.click(screen.getByRole('button', { name: 'Send request' }));

    expect(await screen.findByText('Correction request sent for review')).toBeInTheDocument();
    await waitFor(() => expect(router.state.location.pathname).toBe('/me/corrections'));
    const created = corrections.filter((row) => row.employeeId === ELENA).at(-1)!;
    expect(created).toMatchObject({
      status: 'PENDING',
      localWorkDate: date,
      reason: 'Badge reader was offline all day.',
      requestedChange: { type: 'ADD_SESSION' },
    });
    const list = await table('My correction requests');
    await waitFor(() => expect(within(list).getAllByRole('row').slice(1)).toHaveLength(3));
  });

  it('prefills the chosen session and sends only the changed time', async () => {
    signInAs('employee');
    const day = attendanceDays
      .filter((row) => row.employeeId === ELENA && row.localWorkDate < today())
      .sort((a, b) => b.localWorkDate.localeCompare(a.localWorkDate))[4]!;
    const session = workSessions.find((row) => row.dayId === day.id)!;
    const { user } = renderApp(`/me/corrections/new?date=${day.localWorkDate}`);

    expect(await screen.findByText(/^1 work session\(s\) recorded on/)).toBeInTheDocument();
    await user.click(screen.getByRole('combobox', { name: /Work session/ }));
    await user.click(await screen.findByRole('option', { name: /^Session 1/ }));

    const end = screen.getByLabelText('End time') as HTMLInputElement;
    expect(end.value).toMatch(/^\d{2}:\d{2}$/);
    expect((screen.getByLabelText('Start time') as HTMLInputElement).value).toMatch(/^\d{2}:\d{2}$/);

    // Submitting without changing anything is refused.
    await user.type(screen.getByLabelText(/^Reason/), 'Stayed late for the stock count.');
    await user.click(screen.getByRole('button', { name: 'Send request' }));
    expect(await screen.findByText('Change the start or the end time')).toBeInTheDocument();

    await user.clear(end);
    await user.type(end, '23:10');
    await user.click(screen.getByRole('button', { name: 'Send request' }));

    expect(await screen.findByText('Correction request sent for review')).toBeInTheDocument();
    const created = corrections.filter((row) => row.employeeId === ELENA).at(-1)!;
    expect(created.requestedChange).toMatchObject({ type: 'EDIT_SESSION', workSessionId: session.id });
    expect(created.requestedChange).not.toHaveProperty('startedAt');
    expect(created.attendanceDayId).toBe(day.id);
  });
});

describe('my profile', () => {
  it('shows the employee record, shift history and a link to account security', async () => {
    signInAs('employee');
    renderApp('/me/profile');

    expect(await screen.findByRole('heading', { level: 2, name: 'Elena Dsouza' })).toBeInTheDocument();
    expect(screen.getByText('EMP-0004')).toBeInTheDocument();
    expect(screen.getByText('Maya Fernandes')).toBeInTheDocument();
    expect(screen.getByText('Day Shift (09:00–17:30)')).toBeInTheDocument();
    const history = await table('My shift assignments');
    expect(within(history).getByText('Current')).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Password and two-factor' })).toHaveAttribute('href', '/account/security');
  });
});

describe('self-service visibility by role', () => {
  it.each([
    ['manager', true],
    ['operator', true],
    ['admin', true],
    ['auditor', false],
    ['superadmin', false],
  ] as const)('%s can open the self-service pages: %s', async (who, allowed) => {
    signInAs(who);
    renderApp('/me/attendance');
    if (allowed) expect(await screen.findByRole('heading', { level: 1, name: 'My Attendance' })).toBeInTheDocument();
    else expect(await screen.findByText('Error 403')).toBeInTheDocument();
  });
});

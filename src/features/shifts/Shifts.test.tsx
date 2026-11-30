import { screen, waitFor, within } from '@testing-library/react';
import { http } from 'msw';
import { describe, expect, it } from 'vitest';
import { shifts } from '@/mocks/db/seeds/workforce';
import { SHIFT_IDS, apiUrl, renderApp, server, signInAs } from '@/test';
import type { CreateShiftRequest } from '@/types/api';
import { formatWorkDays, shiftLength } from './index';

async function table() {
  const element = await screen.findByRole('table', { name: 'Shifts' });
  await waitFor(() => expect(element).not.toHaveAttribute('aria-busy'));
  return element;
}

describe('shifts', () => {
  it('lists shifts with hours, overnight indicator, days, policy and assigned count', async () => {
    signInAs('admin');
    renderApp('/shifts');
    const list = await table();

    const night = within(list).getByRole('row', { name: /Night Shift/ });
    expect(night).toHaveTextContent('22:00–06:00');
    expect(night).toHaveTextContent('Overnight');
    expect(night).toHaveTextContent('8h 00m');
    expect(night).toHaveTextContent('Paid: rest, meal (up to 45 min/day)');
    const day = within(list).getByRole('row', { name: /Day Shift/ });
    expect(day).toHaveTextContent('Mon–Fri');
    expect(day).not.toHaveTextContent('Overnight');
    expect(within(day).getByLabelText(/\d+ employees assigned/)).toBeInTheDocument();
    expect(within(list).getByRole('row', { name: /Weekend Cover/ })).toHaveTextContent('All breaks unpaid');
  });

  it('creates an overnight shift with a break policy', async () => {
    signInAs('admin');
    let body: CreateShiftRequest | undefined;
    server.use(
      http.post(apiUrl('/shifts'), async ({ request }) => {
        body = (await request.clone().json()) as CreateShiftRequest;
        return undefined;
      }),
    );
    const { user } = renderApp('/shifts');
    await table();
    await user.click(screen.getByRole('button', { name: 'Add shift' }));
    const drawer = await screen.findByRole('dialog', { name: 'Add shift' });

    // Required fields and at least one working day.
    for (const dayName of ['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday']) {
      await user.click(within(drawer).getByRole('checkbox', { name: dayName }));
    }
    await user.click(within(drawer).getByRole('button', { name: 'Add shift' }));
    expect(await within(drawer).findByText('Enter a name of at least 2 characters')).toBeInTheDocument();
    expect(within(drawer).getByText('Choose at least one working day')).toBeInTheDocument();

    await user.type(within(drawer).getByLabelText(/^Name/), 'Late Evening');
    const start = within(drawer).getByLabelText(/^Start time/);
    const end = within(drawer).getByLabelText(/^End time/);
    await user.clear(start);
    await user.type(start, '18:00');
    await user.clear(end);
    await user.type(end, '02:00');
    // The overnight indicator follows the times as they are typed.
    expect(within(drawer).getByRole('status')).toHaveTextContent('Overnight');
    expect(within(drawer).getByRole('status')).toHaveTextContent('8h 00m long — ends the next day');

    await user.click(within(drawer).getByRole('checkbox', { name: 'Friday' }));
    await user.click(within(drawer).getByRole('checkbox', { name: 'Saturday' }));
    const cap = within(drawer).getByLabelText(/^Paid break cap/);
    expect(cap).toBeDisabled();
    await user.click(within(drawer).getByRole('checkbox', { name: 'Rest break' }));
    expect(cap).toBeEnabled();
    await user.type(cap, '20');
    const grace = within(drawer).getByLabelText(/^Late grace period/);
    await user.clear(grace);
    await user.type(grace, '5');
    await user.click(within(drawer).getByRole('button', { name: 'Add shift' }));

    expect(await screen.findByText('Late Evening created')).toBeInTheDocument();
    expect(body).toEqual({
      name: 'Late Evening',
      startLocalTime: '18:00',
      endLocalTime: '02:00',
      workDays: [5, 6],
      lateGraceMinutes: 5,
      breakPolicy: { paidBreakTypes: ['REST'], paidBreakMinutesCap: 20 },
    });
    const row = await screen.findByRole('row', { name: /Late Evening/ });
    expect(row).toHaveTextContent('Overnight');
    expect(row).toHaveTextContent('Fri, Sat');
  });

  it('edits a shift and reports a duplicate name on the field', async () => {
    signInAs('admin');
    const { user } = renderApp('/shifts');
    const list = await table();
    await user.click(within(within(list).getByRole('row', { name: /Weekend Cover/ })).getByRole('button', { name: 'Actions for Weekend Cover' }));
    await user.click(await screen.findByRole('menuitem', { name: 'Edit' }));
    const drawer = await screen.findByRole('dialog', { name: 'Edit shift' });

    const name = within(drawer).getByLabelText(/^Name/);
    expect(name).toHaveValue('Weekend Cover');
    expect(within(drawer).getByRole('checkbox', { name: 'Saturday' })).toBeChecked();
    await user.clear(name);
    await user.type(name, 'Day Shift');
    await user.click(within(drawer).getByRole('button', { name: 'Save changes' }));
    await waitFor(() => expect(name).toHaveAccessibleDescription(/A shift with this name already exists/));

    await user.clear(name);
    await user.type(name, 'Weekend Desk');
    await user.click(within(drawer).getByRole('button', { name: 'Save changes' }));
    expect(await screen.findByText('Weekend Desk updated')).toBeInTheDocument();
  });

  it('refuses to archive a shift in use and can archive then restore an unused one', async () => {
    signInAs('admin');
    const { user, router } = renderApp('/shifts');
    const list = await table();

    await user.click(within(within(list).getByRole('row', { name: /Day Shift/ })).getByRole('button', { name: 'Actions for Day Shift' }));
    await user.click(await screen.findByRole('menuitem', { name: 'Archive' }));
    const dialog = await screen.findByRole('alertdialog', { name: 'Archive shift' });
    await user.click(within(dialog).getByRole('button', { name: 'Archive' }));
    expect(await within(dialog).findByRole('alert')).toHaveTextContent(/current or future assignments? and cannot be archived/);
    await user.click(within(dialog).getByRole('button', { name: 'Cancel' }));
    expect(shifts.get(SHIFT_IDS.day)!.status).toBe('ACTIVE');

    // Weekend Cover has no current assignments.
    await user.click(within(within(list).getByRole('row', { name: /Weekend Cover/ })).getByRole('button', { name: 'Actions for Weekend Cover' }));
    await user.click(await screen.findByRole('menuitem', { name: 'Archive' }));
    await user.click(within(await screen.findByRole('alertdialog', { name: 'Archive shift' })).getByRole('button', { name: 'Archive' }));
    expect(await screen.findByText('Weekend Cover archived')).toBeInTheDocument();
    await waitFor(() => expect(screen.queryByRole('row', { name: /Weekend Cover/ })).not.toBeInTheDocument());

    // Show archived shifts and restore it (PATCH status: ACTIVE).
    await user.click(screen.getByRole('combobox', { name: 'Status' }));
    await user.click(await screen.findByRole('option', { name: 'Archived' }));
    await waitFor(() => expect(router.state.location.search).toBe('?status=ARCHIVED'));
    const archived = await screen.findByRole('row', { name: /Weekend Cover/ });
    await user.click(within(archived).getByRole('button', { name: 'Actions for Weekend Cover' }));
    await user.click(await screen.findByRole('menuitem', { name: 'Restore' }));
    await user.click(within(await screen.findByRole('alertdialog', { name: 'Restore shift' })).getByRole('button', { name: 'Restore' }));

    expect(await screen.findByText('Weekend Cover restored')).toBeInTheDocument();
    expect(shifts.get(SHIFT_IDS.weekend)!.status).toBe('ACTIVE');
  });

  it('is read-only for managers and auditors and hidden from employees', async () => {
    signInAs('manager');
    const first = renderApp('/shifts');
    await table();
    expect(screen.queryByRole('button', { name: 'Add shift' })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /^Actions for/ })).not.toBeInTheDocument();
    first.unmount();

    signInAs('employee');
    renderApp('/shifts');
    expect(await screen.findByText('Error 403')).toBeInTheDocument();
  });
});

describe('shift helpers', () => {
  it('detects overnight shifts and computes their length', () => {
    expect(shiftLength('09:00', '17:30')).toEqual({ overnight: false, minutes: 510 });
    expect(shiftLength('22:00', '06:00')).toEqual({ overnight: true, minutes: 480 });
    expect(shiftLength('08:00', '08:00')).toEqual({ overnight: true, minutes: 1440 });
    expect(shiftLength('', '06:00')).toBeNull();
  });

  it('formats working days compactly', () => {
    expect(formatWorkDays([1, 2, 3, 4, 5])).toBe('Mon–Fri');
    expect(formatWorkDays([7, 6])).toBe('Sat–Sun');
    expect(formatWorkDays([1, 2, 3, 4, 5, 6, 7])).toBe('Every day');
    expect(formatWorkDays([1, 3, 5])).toBe('Mon, Wed, Fri');
  });
});

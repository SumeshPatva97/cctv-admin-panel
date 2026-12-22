import { screen, waitFor, within } from '@testing-library/react';
import type { UserEvent } from '@testing-library/user-event';
import { http } from 'msw';
import { describe, expect, it } from 'vitest';
import { apiErrorResponse, apiUrl, renderApp, server, signInAs } from '@/test';

async function employeesTable() {
  const table = await screen.findByRole('table', { name: 'Employees' });
  await waitFor(() => expect(table).not.toHaveAttribute('aria-busy'));
  return table;
}

function rowNames(table: HTMLElement): string[] {
  return within(table)
    .getAllByRole('rowheader')
    .map((cell) => within(cell).getByRole('link').textContent ?? '');
}

async function choose(user: UserEvent, label: string, option: string) {
  await user.click(screen.getByRole('combobox', { name: label }));
  await user.click(await screen.findByRole('option', { name: option }));
}

async function openAddDrawer(user: UserEvent) {
  await user.click(await screen.findByRole('button', { name: 'Add employee' }));
  return screen.findByRole('dialog', { name: 'Add employee' });
}

describe('employees list', () => {
  it('lists employees with pagination from the API', async () => {
    signInAs('admin');
    renderApp('/employees');
    const table = await employeesTable();

    expect(rowNames(table)).toHaveLength(20);
    expect(rowNames(table)[0]).toBe('Arjun Mehta');
    const pagination = screen.getByRole('navigation', { name: 'Employees pagination' });
    expect(pagination).toHaveTextContent('Showing 1–20 of 26');
    expect(within(pagination).getByRole('button', { name: 'Previous' })).toBeDisabled();
  });

  it('filters by search text and keeps the filter in the URL', async () => {
    signInAs('admin');
    const { user, router } = renderApp('/employees');
    await employeesTable();

    await user.type(screen.getByRole('searchbox', { name: 'Search' }), 'elena');

    await waitFor(async () => expect(rowNames(await employeesTable())).toEqual(['Elena Dsouza']));
    expect(router.state.location.search).toBe('?q=elena');
  });

  it('filters by status and department, resets to page 1, and clears filters', async () => {
    signInAs('admin');
    const { user, router } = renderApp('/employees?page=2');
    await waitFor(async () => expect(rowNames(await employeesTable())).toHaveLength(6));

    await choose(user, 'Status', 'Terminated');
    await waitFor(async () => expect(rowNames(await employeesTable())).toEqual(['Dev Malhotra']));
    expect(router.state.location.search).toBe('?status=TERMINATED');

    await choose(user, 'Department', 'IT');
    expect(await screen.findByText('No employees match these filters')).toBeInTheDocument();

    await user.click(screen.getAllByRole('button', { name: 'Clear filters' })[0]!);
    await waitFor(async () => expect(rowNames(await employeesTable())).toHaveLength(20));
    expect(router.state.location.search).toBe('');
  });

  it('restores filters, sort and page from the URL', async () => {
    signInAs('admin');
    renderApp('/employees?status=ACTIVE&sort=lastName%3Adesc&pageSize=10');
    const table = await employeesTable();

    expect(rowNames(table)).toHaveLength(10);
    expect(rowNames(table)[0]).toBe('Nikhil Verma');
    expect(screen.getByRole('combobox', { name: 'Status' })).toHaveTextContent('Active');
    expect(within(table).getByRole('columnheader', { name: /Name/ })).toHaveAttribute(
      'aria-sort',
      'descending',
    );
  });

  it('sorts when a sortable header is activated', async () => {
    signInAs('admin');
    const { user, router } = renderApp('/employees');
    const table = await employeesTable();

    await user.click(within(table).getByRole('button', { name: /Name/ }));

    await waitFor(async () => expect(rowNames(await employeesTable())[0]).toBe('Farhan Ali'));
    expect(router.state.location.search).toBe('?sort=lastName%3Aasc');
  });

  it('scopes a manager to their own team and hides management actions', async () => {
    signInAs('manager');
    renderApp('/employees');
    const names = rowNames(await employeesTable());

    // Maya manages Operations: herself, her direct reports and the department's members.
    expect(names).toContain('Maya Fernandes');
    expect(names).toContain('Elena Dsouza');
    expect(names).not.toContain('Omar Sheikh');
    expect(screen.queryByRole('button', { name: 'Add employee' })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /^Edit / })).not.toBeInTheDocument();
  });

  it('shows the API error with its request id and a retry button', async () => {
    signInAs('admin');
    let fail = true;
    server.use(
      http.get(apiUrl('/employees'), ({ request }) => {
        // Let the picker request through; fail only the list.
        if (!fail || new URL(request.url).searchParams.get('pageSize') === '100') return undefined;
        return apiErrorResponse(500, 'INTERNAL_ERROR', 'db exploded: connection refused');
      }),
    );
    const { user } = renderApp('/employees');

    const alert = await screen.findByRole('alert');
    expect(alert).toHaveTextContent('The server ran into a problem. Please try again.');
    expect(alert).not.toHaveTextContent('db exploded');
    expect(alert).toHaveTextContent(/Reference: req_mock\d+/);

    fail = false;
    await user.click(within(alert).getByRole('button', { name: 'Try again' }));
    await waitFor(async () => expect(rowNames(await employeesTable())).toHaveLength(20));
  });
});

describe('create employee', () => {
  it('validates required fields in the browser', async () => {
    signInAs('admin');
    const { user } = renderApp('/employees');
    const drawer = await openAddDrawer(user);

    await user.click(within(drawer).getByRole('button', { name: 'Add employee' }));

    expect(await within(drawer).findByText('Enter an employee code')).toBeInTheDocument();
    expect(within(drawer).getByText('Enter a first name')).toBeInTheDocument();
    expect(within(drawer).getByLabelText(/^Employee code/)).toHaveAttribute('aria-invalid', 'true');
  });

  it('maps a server conflict onto the offending field and keeps the drawer open', async () => {
    signInAs('admin');
    const { user } = renderApp('/employees');
    const drawer = await openAddDrawer(user);

    await user.type(within(drawer).getByLabelText(/^Employee code/), 'EMP-0001');
    await user.type(within(drawer).getByLabelText(/^First name/), 'Test');
    await user.type(within(drawer).getByLabelText(/^Last name/), 'Person');
    await user.click(within(drawer).getByRole('button', { name: 'Add employee' }));

    const code = within(drawer).getByLabelText(/^Employee code/);
    await waitFor(() =>
      expect(code).toHaveAccessibleDescription(/An employee with this code already exists/),
    );
    expect(code).toHaveAttribute('aria-invalid', 'true');
    expect(code).toHaveFocus();
    expect(screen.getByRole('dialog', { name: 'Add employee' })).toBeInTheDocument();
  });

  it('maps VALIDATION_ERROR details onto fields and shows unmatched details as a form error', async () => {
    signInAs('admin');
    server.use(
      http.post(apiUrl('/employees'), () =>
        apiErrorResponse(400, 'VALIDATION_ERROR', 'Request validation failed', [
          { path: 'email', message: 'Email domain is not allowed' },
          { path: 'phone', message: 'Phone number is not valid' },
          { path: 'costCentre', message: 'Cost centre is required for this site' },
        ]),
      ),
    );
    const { user } = renderApp('/employees');
    const drawer = await openAddDrawer(user);

    await user.type(within(drawer).getByLabelText(/^Employee code/), 'EMP-9001');
    await user.type(within(drawer).getByLabelText(/^First name/), 'Test');
    await user.type(within(drawer).getByLabelText(/^Last name/), 'Person');
    await user.type(within(drawer).getByLabelText(/^Work email/), 'test@blocked.example');
    await user.click(within(drawer).getByRole('button', { name: 'Add employee' }));

    expect(await within(drawer).findByText('Email domain is not allowed')).toBeInTheDocument();
    expect(within(drawer).getByText('Phone number is not valid')).toBeInTheDocument();
    expect(within(drawer).getByLabelText(/^Work email/)).toHaveAttribute('aria-invalid', 'true');
    expect(within(drawer).getByLabelText(/^Phone/)).toHaveAttribute('aria-invalid', 'true');
    // A detail for a field the form does not have is not lost.
    expect(within(drawer).getByRole('alert')).toHaveTextContent('Cost centre is required for this site');
  });

  it('creates the employee, closes the drawer, confirms and refreshes the list', async () => {
    signInAs('admin');
    const { user } = renderApp('/employees?q=zara');
    expect(await screen.findByText('No employees match these filters')).toBeInTheDocument();
    const drawer = await openAddDrawer(user);

    await user.type(within(drawer).getByLabelText(/^Employee code/), 'EMP-9002');
    await user.type(within(drawer).getByLabelText(/^First name/), 'Zara');
    await user.type(within(drawer).getByLabelText(/^Last name/), 'Thomas');
    await user.type(within(drawer).getByLabelText(/^Job title/), 'Analyst');
    await user.click(within(drawer).getByRole('combobox', { name: 'Department' }));
    await user.click(await screen.findByRole('option', { name: 'IT' }));
    await user.click(within(drawer).getByRole('button', { name: 'Add employee' }));

    await waitFor(() =>
      expect(screen.queryByRole('dialog', { name: 'Add employee' })).not.toBeInTheDocument(),
    );
    expect(await screen.findByText('Zara Thomas added')).toBeInTheDocument();
    await waitFor(async () => expect(rowNames(await employeesTable())).toEqual(['Zara Thomas']));
    const row = screen.getByRole('row', { name: /Zara Thomas/ });
    expect(row).toHaveTextContent('IT');
    expect(row).toHaveTextContent('Active');
    expect(row).toHaveTextContent('Not assigned');
  });
});

describe('employee detail', () => {
  it('shows the profile, shift history and linked login', async () => {
    signInAs('admin');
    const { user } = renderApp('/employees?q=elena');
    await user.click(await screen.findByRole('link', { name: 'Elena Dsouza' }));

    expect(await screen.findByRole('heading', { level: 1, name: 'Elena Dsouza' })).toBeInTheDocument();
    expect(screen.getByText('EMP-0004 · Operations Associate')).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Maya Fernandes' })).toBeInTheDocument();
    expect(screen.getByText('employee@demo.local')).toBeInTheDocument();

    const history = await screen.findByRole('table', { name: 'Shift assignment history' });
    await waitFor(() => expect(within(history).getAllByRole('rowheader').length).toBeGreaterThan(0));
    expect(within(history).getByText('Current')).toBeInTheDocument();
    expect(within(history).getByText('Ended')).toBeInTheDocument();
  });

  it('assigns a shift and reports an overlap from the API on the date field', async () => {
    signInAs('admin');
    const { user } = renderApp('/employees/00000000-0000-4000-8007-000000000009');
    expect(await screen.findByRole('heading', { level: 1, name: 'Rohan Pillai' })).toBeInTheDocument();
    expect(await screen.findByText('No shift assignments yet')).toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: 'Assign shift' }));
    const dialog = await screen.findByRole('dialog', { name: 'Assign shift' });
    await user.click(within(dialog).getByRole('combobox', { name: /Shift/ }));
    await user.click(await screen.findByRole('option', { name: /Day Shift/ }));
    await user.click(within(dialog).getByRole('button', { name: 'Assign shift' }));

    await waitFor(() =>
      expect(screen.queryByRole('dialog', { name: 'Assign shift' })).not.toBeInTheDocument(),
    );
    expect(await screen.findByText('Day Shift assigned to Rohan Pillai')).toBeInTheDocument();
    const history = screen.getByRole('table', { name: 'Shift assignment history' });
    expect(await within(history).findByText('Current')).toBeInTheDocument();

    // A second assignment starting the same day overlaps the one just created.
    await user.click(screen.getByRole('button', { name: 'Assign shift' }));
    const again = await screen.findByRole('dialog', { name: 'Assign shift' });
    await user.click(within(again).getByRole('combobox', { name: /Shift/ }));
    await user.click(await screen.findByRole('option', { name: /Night Shift/ }));
    await user.click(within(again).getByRole('button', { name: 'Assign shift' }));

    expect(
      await within(again).findByText('The assignment overlaps another shift assignment of this employee'),
    ).toBeInTheDocument();
    expect(within(again).getByLabelText(/^Effective from/)).toHaveAttribute('aria-invalid', 'true');
  });

  it('changes status with a confirmation', async () => {
    signInAs('admin');
    const { user } = renderApp('/employees/00000000-0000-4000-8007-000000000010');
    expect(await screen.findByRole('heading', { level: 1, name: 'Tara Bose' })).toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: 'Change status' }));
    await user.click(await screen.findByRole('menuitem', { name: 'Deactivate' }));
    const dialog = await screen.findByRole('alertdialog', { name: 'Deactivate employee' });
    await user.click(within(dialog).getByRole('button', { name: 'Deactivate' }));

    expect(await screen.findByText('Tara Bose is now inactive')).toBeInTheDocument();
    await waitFor(() => expect(screen.getAllByText('Inactive').length).toBeGreaterThan(0));
  });

  it('answers 404 for an employee outside the caller scope without revealing it exists', async () => {
    signInAs('manager');
    renderApp('/employees/00000000-0000-4000-8007-000000000003'); // Omar, Security — not in Maya's team

    expect(await screen.findByRole('heading', { level: 1, name: 'Employee not found' })).toBeInTheDocument();
    expect(screen.queryByText('Omar Sheikh')).not.toBeInTheDocument();
  });
});

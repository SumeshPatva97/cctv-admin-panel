import { screen, waitFor, within } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { renderApp, signInAs } from '@/test';

/** Departments, Settings, Audit Logs and Account security against the mock API. */

describe('departments', () => {
  it('lists active departments by default and refuses to archive one with active employees', async () => {
    signInAs('admin');
    const { user } = renderApp('/departments');
    const table = await screen.findByRole('table', { name: 'Departments' });
    await waitFor(() => expect(within(table).getAllByRole('rowheader')).toHaveLength(5));
    expect(within(table).queryByText('Legacy Projects')).not.toBeInTheDocument();

    const row = within(table).getByRole('row', { name: /Operations/ });
    await user.click(within(row).getByRole('button', { name: 'Actions for Operations' }));
    await user.click(await screen.findByRole('menuitem', { name: 'Archive' }));
    const dialog = await screen.findByRole('alertdialog', { name: 'Archive department' });
    await user.click(within(dialog).getByRole('button', { name: 'Archive' }));

    // 409 CONFLICT is explained in the dialog, which stays open.
    expect(await within(dialog).findByRole('alert')).toHaveTextContent(/still has \d+ active employees/);
    await user.click(within(dialog).getByRole('button', { name: 'Cancel' }));
    expect(within(table).getByRole('row', { name: /Operations/ })).toHaveTextContent('Active');
  });

  it('creates a department and reports a duplicate name on the name field', async () => {
    signInAs('admin');
    const { user } = renderApp('/departments');
    await user.click(await screen.findByRole('button', { name: 'Add department' }));
    const dialog = await screen.findByRole('dialog', { name: 'Add department' });

    await user.type(within(dialog).getByLabelText(/^Name/), 'Security');
    await user.click(within(dialog).getByRole('button', { name: 'Add department' }));
    const name = within(dialog).getByLabelText(/^Name/);
    await waitFor(() =>
      expect(name).toHaveAccessibleDescription(/A department with this name already exists/),
    );

    await user.clear(name);
    await user.type(name, 'Logistics');
    await user.click(within(dialog).getByRole('button', { name: 'Add department' }));

    expect(await screen.findByText('Logistics created')).toBeInTheDocument();
    expect(await screen.findByRole('row', { name: /Logistics/ })).toHaveTextContent('Active');
  });

  it('archives an empty department', async () => {
    signInAs('admin');
    const { user } = renderApp('/departments');
    await user.click(await screen.findByRole('button', { name: 'Add department' }));
    const form = await screen.findByRole('dialog', { name: 'Add department' });
    await user.type(within(form).getByLabelText(/^Name/), 'Temporary Team');
    await user.click(within(form).getByRole('button', { name: 'Add department' }));

    const row = await screen.findByRole('row', { name: /Temporary Team/ });
    await user.click(within(row).getByRole('button', { name: 'Actions for Temporary Team' }));
    await user.click(await screen.findByRole('menuitem', { name: 'Archive' }));
    const dialog = await screen.findByRole('alertdialog', { name: 'Archive department' });
    await user.click(within(dialog).getByRole('button', { name: 'Archive' }));

    expect(await screen.findByText('Temporary Team archived')).toBeInTheDocument();
    // The default filter is "Active", so the archived department leaves the list.
    await waitFor(() =>
      expect(screen.queryByRole('row', { name: /Temporary Team/ })).not.toBeInTheDocument(),
    );
  });

  it('restores an archived department', async () => {
    signInAs('admin');
    const { user } = renderApp('/departments?status=ARCHIVED');
    const row = await screen.findByRole('row', { name: /Legacy Projects/ });
    expect(row).toHaveTextContent('Archived');

    await user.click(within(row).getByRole('button', { name: 'Actions for Legacy Projects' }));
    expect(screen.queryByRole('menuitem', { name: 'Archive' })).not.toBeInTheDocument();
    await user.click(await screen.findByRole('menuitem', { name: 'Restore' }));

    expect(await screen.findByText('Legacy Projects restored')).toBeInTheDocument();
    // It leaves the "Archived" filter once it is active again.
    await waitFor(() => expect(screen.queryByRole('row', { name: /Legacy Projects/ })).not.toBeInTheDocument());
  });

  it('is read-only for an auditor', async () => {
    signInAs('auditor');
    renderApp('/departments');
    const table = await screen.findByRole('table', { name: 'Departments' });
    await waitFor(() => expect(within(table).getAllByRole('rowheader')).toHaveLength(5));

    expect(screen.queryByRole('button', { name: 'Add department' })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /^Actions for/ })).not.toBeInTheDocument();
  });
});

describe('settings', () => {
  it('lets a super admin change organization settings', async () => {
    signInAs('superadmin');
    const { user } = renderApp('/settings');
    const form = await screen.findByRole('form', { name: 'Organization settings' });

    const name = within(form).getByLabelText(/^Organization name/);
    expect(name).toHaveValue('Demo Security Services');
    const grace = within(form).getByLabelText(/^Default late grace period/);
    await user.clear(grace);
    await user.type(grace, '500');
    await user.click(within(form).getByRole('button', { name: 'Save changes' }));
    expect(await within(form).findByText('Grace period must be between 0 and 240')).toBeInTheDocument();

    await user.clear(grace);
    await user.type(grace, '15');
    await user.clear(name);
    await user.type(name, 'Demo Security Group');
    await user.click(within(form).getByRole('button', { name: 'Save changes' }));

    expect(await screen.findByText('Organization settings saved')).toBeInTheDocument();
    // The shell shows the organization name from the refreshed session.
    expect(await screen.findByText('Demo Security Group')).toBeInTheDocument();
  });

  it('shows settings read-only to an admin (no settings:manage)', async () => {
    signInAs('admin');
    renderApp('/settings/organization');
    const form = await screen.findByRole('form', { name: 'Organization settings' });

    expect(within(form).getByText(/your role does not allow changing them/)).toBeInTheDocument();
    expect(within(form).getByLabelText(/^Organization name/)).toHaveAttribute('readonly');
    expect(within(form).getByRole('switch')).toBeDisabled();
    expect(within(form).queryByRole('button', { name: 'Save changes' })).not.toBeInTheDocument();
  });

  it('manages sites: create, then archive is refused while employees remain', async () => {
    signInAs('admin');
    const { user } = renderApp('/settings/sites');
    const table = await screen.findByRole('table', { name: 'Sites' });
    await waitFor(() => expect(within(table).getAllByRole('rowheader')).toHaveLength(3));

    await user.click(screen.getByRole('button', { name: 'Add site' }));
    const dialog = await screen.findByRole('dialog', { name: 'Add site' });
    await user.type(within(dialog).getByLabelText(/^Name/), 'Depot South');
    await user.click(within(dialog).getByRole('button', { name: 'Add site' }));
    expect(await screen.findByText('Depot South created')).toBeInTheDocument();
    expect(await within(table).findByRole('row', { name: /Depot South/ })).toHaveTextContent(
      'Organization default',
    );

    const row = within(table).getByRole('row', { name: /Head Office/ });
    await user.click(within(row).getByRole('button', { name: 'Actions for Head Office' }));
    await user.click(await screen.findByRole('menuitem', { name: 'Archive' }));
    const confirm = await screen.findByRole('alertdialog', { name: 'Archive site' });
    await user.click(within(confirm).getByRole('button', { name: 'Archive' }));
    expect(await within(confirm).findByRole('alert')).toHaveTextContent(/still has \d+ active employees/);
  });
});

describe('audit logs', () => {
  it('lists entries newest first and expands metadata', async () => {
    signInAs('auditor');
    const { user } = renderApp('/audit-logs');
    const table = await screen.findByRole('table', { name: 'Audit log entries' });
    await waitFor(() => expect(within(table).getAllByRole('rowheader')).toHaveLength(25));
    expect(within(table).getByRole('columnheader', { name: /Time/ })).toHaveAttribute(
      'aria-sort',
      'descending',
    );

    const toggles = within(table).getAllByRole('button', { name: /^Show details for/ });
    await user.click(toggles[1]!);

    const details = await within(table).findByLabelText('Audit entry details (JSON)');
    expect(details).toHaveTextContent('defaultLateGraceMinutes');
    expect(within(table).getByText(/^req_seed/)).toBeInTheDocument();
    expect(within(table).getByRole('button', { name: /^Hide details for/ })).toHaveAttribute(
      'aria-expanded',
      'true',
    );
  });

  it('filters by action and keeps the filter in the URL', async () => {
    signInAs('auditor');
    const { user, router } = renderApp('/audit-logs');
    const table = await screen.findByRole('table', { name: 'Audit log entries' });
    await waitFor(() => expect(within(table).getAllByRole('rowheader')).toHaveLength(25));

    await user.type(screen.getByRole('searchbox', { name: 'Action' }), 'role.created');

    await waitFor(() => expect(within(table).getAllByRole('rowheader')).toHaveLength(3));
    expect(router.state.location.search).toBe('?action=role.created');
    for (const cell of within(table).getAllByRole('rowheader'))
      expect(cell).toHaveTextContent('Role created');
  });

  it('shows an empty state for a filter with no matches', async () => {
    signInAs('auditor');
    renderApp('/audit-logs?entityType=spaceship');
    expect(await screen.findByText('No audit entries match these filters')).toBeInTheDocument();
  });
});

describe('account security', () => {
  it('rejects a wrong current password on the field and accepts a valid change', async () => {
    signInAs('employee');
    const { user } = renderApp('/account/security');
    const form = await screen.findByRole('form', { name: 'Password' });

    await user.type(within(form).getByLabelText(/^Current password/), 'not-my-password');
    await user.type(within(form).getByLabelText(/^New password/), 'short');
    await user.type(within(form).getByLabelText(/^Confirm new password/), 'different');
    await user.click(within(form).getByRole('button', { name: 'Change password' }));
    expect(await within(form).findByText('Use at least 10 characters')).toBeInTheDocument();
    expect(within(form).getByText('The passwords do not match')).toBeInTheDocument();

    await user.clear(within(form).getByLabelText(/^New password/));
    await user.type(within(form).getByLabelText(/^New password/), 'correct horse battery');
    await user.clear(within(form).getByLabelText(/^Confirm new password/));
    await user.type(within(form).getByLabelText(/^Confirm new password/), 'correct horse battery');
    await user.click(within(form).getByRole('button', { name: 'Change password' }));
    const current = within(form).getByLabelText(/^Current password/);
    await waitFor(() => expect(current).toHaveAccessibleDescription(/Current password is incorrect/));
    // 401 INVALID_CREDENTIALS here must not end the session or leave the page.
    expect(screen.getByRole('heading', { level: 1, name: 'Account security' })).toBeInTheDocument();
    expect(screen.queryByRole('heading', { name: 'Sign in' })).not.toBeInTheDocument();

    await user.clear(current);
    await user.type(current, 'ChangeMe!12345');
    await user.click(within(form).getByRole('button', { name: 'Change password' }));
    expect(
      await screen.findByText('Password changed. Other devices have been signed out.'),
    ).toBeInTheDocument();
  });

  it('sets up two-factor authentication with a QR code and manual key, then turns it off', async () => {
    signInAs('employee');
    const { user } = renderApp('/account/security');
    await user.click(await screen.findByRole('button', { name: 'Set up two-factor authentication' }));

    expect(await screen.findByTitle('Two-factor setup QR code')).toBeInTheDocument();
    expect(screen.getByTestId('mfa-secret')).toHaveTextContent('JBSWY3DPEHPK3PXP');

    const code = screen.getByLabelText('Verification code');
    await user.type(code, '654321');
    await user.click(screen.getByRole('button', { name: 'Turn on' }));
    expect(
      await screen.findByText('That code is not valid. Check the app and try again.'),
    ).toBeInTheDocument();

    await user.clear(code);
    await user.type(code, '123456');
    await user.click(screen.getByRole('button', { name: 'Turn on' }));
    expect(await screen.findByText('Two-factor authentication is on')).toBeInTheDocument();

    await user.click(await screen.findByRole('button', { name: 'Turn off two-factor authentication' }));
    const disable = await screen.findByRole('form', { name: 'Turn off two-factor authentication' });
    await user.type(within(disable).getByLabelText('Password'), 'ChangeMe!12345');
    await user.type(within(disable).getByLabelText('Verification code'), '123456');
    await user.click(within(disable).getByRole('button', { name: 'Turn off' }));
    expect(await screen.findByText('Two-factor authentication is off')).toBeInTheDocument();
    expect(
      await screen.findByRole('button', { name: 'Set up two-factor authentication' }),
    ).toBeInTheDocument();
  });
});

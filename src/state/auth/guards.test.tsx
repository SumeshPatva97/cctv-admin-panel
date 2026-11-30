import { screen, waitFor } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { mockSession, renderApp, renderRoute, signInAs } from '@/test';
import { Can, RequirePermission, safeReturnTo } from './guards';

describe('route guards', () => {
  it('renders a 403 page in place (no redirect) when the permission is missing', async () => {
    signInAs('employee');
    const { router } = renderApp('/employees');

    expect(
      await screen.findByRole('heading', { level: 1, name: 'You do not have access to this page' }),
    ).toBeInTheDocument();
    expect(screen.getByText('Error 403')).toBeInTheDocument();
    // The URL is untouched and the shell (with the user's own navigation) is still there.
    expect(router.state.location.pathname).toBe('/employees');
    expect(screen.getByRole('link', { name: 'Overview' })).toBeInTheDocument();
    expect(screen.queryByRole('table', { name: 'Employees' })).not.toBeInTheDocument();
    expect(document.title).toContain('Access denied');
  });

  it.each([
    ['operator', '/audit-logs'],
    ['manager', '/users-roles'],
    ['auditor', '/live-monitoring'],
    ['superadmin', '/me/overview'], // has attendance:self but no linked employee record
  ] as const)('%s cannot open %s', async (user, route) => {
    signInAs(user);
    renderApp(route);
    expect(await screen.findByText('Error 403')).toBeInTheDocument();
  });

  it('guards nested routes inside a feature (auditor cannot create roles)', async () => {
    signInAs('auditor');
    renderApp('/users-roles/roles/new');
    expect(await screen.findByText('Error 403')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Create role' })).not.toBeInTheDocument();
  });

  it('shows the 404 page for unknown URLs', async () => {
    signInAs('admin');
    renderApp('/nope/not-here');
    expect(await screen.findByRole('heading', { level: 1, name: 'Page not found' })).toBeInTheDocument();
  });

  it('sends the user to login (remembering the page) when the session is revoked mid-use', async () => {
    signInAs('admin');
    const { user, router } = renderApp('/departments');
    expect(await screen.findByRole('heading', { level: 1, name: 'Departments' })).toBeInTheDocument();
    await screen.findByRole('rowheader', { name: /Operations/ });

    // The session is revoked server-side; the next request discovers it.
    mockSession.revoke();
    await user.type(screen.getByRole('searchbox', { name: 'Search' }), 'sec');

    expect(await screen.findByRole('heading', { name: 'Sign in' })).toBeInTheDocument();
    expect(router.state.location.pathname).toBe('/login');
    expect(new URLSearchParams(router.state.location.search).get('returnTo')).toMatch(/^\/departments/);
    expect(screen.getAllByText(/Your session was ended/).length).toBeGreaterThan(0);
  });

  it('transparently refreshes an expired access cookie without interrupting the user', async () => {
    signInAs('admin');
    mockSession.expireAccess();
    const { router } = renderApp('/departments');

    expect(await screen.findByRole('rowheader', { name: /Operations/ })).toBeInTheDocument();
    expect(router.state.location.pathname).toBe('/departments');
  });
});

describe('<RequirePermission> and <Can>', () => {
  it('render children only for users holding the permission', async () => {
    signInAs('auditor');
    renderRoute(
      <>
        <Can permission="employees:read">
          <p>can read</p>
        </Can>
        <Can permission="employees:manage" fallback={<p>cannot manage</p>}>
          <p>can manage</p>
        </Can>
        <Can anyOf={['roles:manage', 'audit:read']}>
          <p>any of</p>
        </Can>
        <RequirePermission anyOf={['settings:manage']} fallback={<p>settings denied</p>}>
          <p>settings allowed</p>
        </RequirePermission>
      </>,
    );

    await waitFor(() => expect(screen.getByText('can read')).toBeInTheDocument());
    expect(screen.getByText('cannot manage')).toBeInTheDocument();
    expect(screen.queryByText('can manage')).not.toBeInTheDocument();
    expect(screen.getByText('any of')).toBeInTheDocument();
    expect(screen.getByText('settings denied')).toBeInTheDocument();
  });
});

describe('safeReturnTo', () => {
  it('accepts only same-origin absolute paths', () => {
    expect(safeReturnTo('/employees?status=ACTIVE')).toBe('/employees?status=ACTIVE');
    expect(safeReturnTo('//evil.example')).toBeNull();
    expect(safeReturnTo('https://evil.example')).toBeNull();
    expect(safeReturnTo('/\\evil.example')).toBeNull();
    expect(safeReturnTo('/login')).toBeNull();
    expect(safeReturnTo(null)).toBeNull();
  });
});

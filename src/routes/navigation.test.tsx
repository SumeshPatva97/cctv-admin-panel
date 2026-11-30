import { screen, within } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { renderApp, signInAs, type SeedUser } from '@/test';
import { landingPath, visibleNavSections } from './navigation';

const ADMIN_ALL = [
  'Dashboard',
  'Employees',
  'Departments',
  'Attendance',
  'Working Hours',
  'Shifts',
  'Cameras',
  'Live Monitoring',
  'Reports',
  'Users & Roles',
  'Audit Logs',
  'Settings',
];
const EMPLOYEE_ALL = ['Overview', 'My Attendance', 'Working Hours', 'Correction Requests', 'My Profile'];

/** Expected navigation per seed role (contract §3 system roles × docs/09 navigation). */
const EXPECTED: Record<string, { user: SeedUser; admin: string[]; employee: string[]; landing: string }> = {
  'Super Admin': { user: 'superadmin', admin: ADMIN_ALL, employee: [], landing: 'Dashboard' },
  Admin: { user: 'admin', admin: ADMIN_ALL, employee: EMPLOYEE_ALL, landing: 'Dashboard' },
  Manager: {
    user: 'manager',
    admin: ['Dashboard', 'Employees', 'Departments', 'Attendance', 'Working Hours', 'Shifts', 'Reports'],
    employee: EMPLOYEE_ALL,
    landing: 'Dashboard',
  },
  'Security Operator': {
    user: 'operator',
    admin: ['Dashboard', 'Cameras', 'Live Monitoring'],
    employee: EMPLOYEE_ALL,
    landing: 'Dashboard',
  },
  Employee: { user: 'employee', admin: [], employee: EMPLOYEE_ALL, landing: 'Overview' },
  Auditor: {
    user: 'auditor',
    admin: [
      'Dashboard',
      'Employees',
      'Departments',
      'Attendance',
      'Working Hours',
      'Shifts',
      'Cameras',
      'Reports',
      'Users & Roles',
      'Audit Logs',
      'Settings',
    ],
    employee: [],
    landing: 'Dashboard',
  },
};

function linksIn(list: HTMLElement | null): string[] {
  return list
    ? within(list)
        .getAllByRole('link')
        .map((link) => link.textContent ?? '')
    : [];
}

describe('permission-filtered navigation', () => {
  it.each(Object.entries(EXPECTED))(
    '%s sees exactly the sections their permissions allow',
    async (_role, expected) => {
      signInAs(expected.user);
      renderApp('/');

      // Role-aware landing page.
      expect(await screen.findByRole('heading', { level: 1, name: expected.landing })).toBeInTheDocument();

      const nav = screen.getByRole('navigation', { name: 'Main' });
      expect(linksIn(within(nav).queryByRole('list', { name: 'Administration' }))).toEqual(expected.admin);
      expect(linksIn(within(nav).queryByRole('list', { name: 'My workspace' }))).toEqual(expected.employee);
    },
  );

  it('marks the current page and exposes a skip link', async () => {
    signInAs('admin');
    renderApp('/employees');
    expect(await screen.findByRole('heading', { level: 1, name: 'Employees' })).toBeInTheDocument();

    const nav = screen.getByRole('navigation', { name: 'Main' });
    expect(within(nav).getByRole('link', { name: 'Employees' })).toHaveAttribute('aria-current', 'page');
    expect(within(nav).getByRole('link', { name: 'Dashboard' })).not.toHaveAttribute('aria-current');
    expect(screen.getByRole('link', { name: 'Skip to main content' })).toHaveAttribute(
      'href',
      '#main-content',
    );
    expect(document.title).toBe('Employees · CCTV Admin Panel');
  });

  it('navigates between features without leaving the shell and moves focus to the page', async () => {
    signInAs('admin');
    const { user } = renderApp('/dashboard');
    await user.click(await screen.findByRole('link', { name: 'Shifts' }));

    expect(await screen.findByRole('heading', { level: 1, name: 'Shifts' })).toBeInTheDocument();
    expect(await screen.findByRole('table', { name: 'Shifts' })).toBeInTheDocument();
    expect(screen.getByRole('main')).toHaveFocus();
  });
});

describe('navigation helpers', () => {
  const base = { employee: null, mustChangePassword: false, mfaEnrollmentRequired: false };
  const employee = {
    id: 'e1',
    employeeCode: 'EMP-1',
    firstName: 'A',
    lastName: 'B',
    departmentId: null,
    siteId: null,
  };

  it('hides the employee section when the login has no employee record', () => {
    const sections = visibleNavSections({ ...base, permissions: ['attendance:self'] });
    expect(sections).toEqual([]);
    expect(landingPath({ ...base, permissions: ['attendance:self'] })).toBeNull();
  });

  it('lands on the first reachable page when there is no dashboard access', () => {
    expect(landingPath({ ...base, permissions: ['cameras:read'] })).toBe('/cameras');
    expect(landingPath({ ...base, employee, permissions: ['attendance:self'] })).toBe('/me/overview');
    expect(landingPath({ ...base, employee, permissions: ['attendance:self', 'dashboard:view'] })).toBe(
      '/dashboard',
    );
  });

  it('offers no navigation while the account is restricted', () => {
    expect(
      visibleNavSections({ ...base, mustChangePassword: true, permissions: ['dashboard:view'] }),
    ).toEqual([]);
  });
});

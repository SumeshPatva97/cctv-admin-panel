import { screen, within } from '@testing-library/react';
import { http } from 'msw';
import { describe, expect, it } from 'vitest';
import { apiUrl, ok, renderApp, server, signInAs } from '@/test';
import type { DashboardSummary } from '@/types/api';

const EMPTY_SUMMARY: DashboardSummary = {
  date: '2026-11-30',
  timezone: 'Asia/Kolkata',
  generatedAt: '2026-11-30T08:30:00.000Z',
  attendance: {
    scheduled: 0,
    present: 0,
    absent: 0,
    late: 0,
    onBreak: 0,
    working: 0,
    completed: 0,
    activeEmployees: 0,
  },
  cameras: { total: 0, online: 0, offline: 0, error: 0, disabled: 0, pending: 0 },
  trend: [],
  exceptions: [],
  pendingCorrections: 0,
  recentActivity: [],
};

describe('admin dashboard', () => {
  it('shows all five stat cards and every section to an admin', async () => {
    signInAs('admin');
    renderApp('/dashboard');

    const figures = await screen.findByRole('region', { name: 'Key figures' });
    for (const label of ['Present today', 'Absent today', 'Late arrivals', 'On break', 'Online cameras']) {
      expect(within(figures).getByText(label)).toBeInTheDocument();
    }
    expect(within(figures).getByRole('link', { name: /Online cameras/ })).toHaveTextContent('6 / 8');

    for (const section of ['Attendance trend', 'Camera health', 'Attendance exceptions', 'Recent activity']) {
      expect(screen.getByRole('region', { name: section })).toBeInTheDocument();
    }
    // Pending corrections come from the mock records and link to the review queue.
    expect(screen.getByRole('link', { name: '5 correction requests to review' })).toHaveAttribute(
      'href',
      '/attendance/corrections',
    );
    // The chart always has a non-visual alternative.
    expect(
      await screen.findByRole('button', { name: 'View as table' }, { timeout: 10_000 }),
    ).toBeInTheDocument();
  });

  it('hides attendance sections from a security operator (no attendance:read, no audit:read)', async () => {
    signInAs('operator');
    renderApp('/dashboard');

    const figures = await screen.findByRole('region', { name: 'Key figures' });
    expect(within(figures).getByText('Online cameras')).toBeInTheDocument();
    expect(within(figures).queryByText('Present today')).not.toBeInTheDocument();
    expect(screen.getByRole('region', { name: 'Camera health' })).toBeInTheDocument();
    expect(screen.queryByRole('region', { name: 'Attendance trend' })).not.toBeInTheDocument();
    expect(screen.queryByRole('region', { name: 'Attendance exceptions' })).not.toBeInTheDocument();
    expect(screen.queryByRole('region', { name: 'Recent activity' })).not.toBeInTheDocument();
  });

  it('hides camera and audit sections from a manager', async () => {
    signInAs('manager');
    renderApp('/dashboard');

    const figures = await screen.findByRole('region', { name: 'Key figures' });
    expect(within(figures).getByText('Present today')).toBeInTheDocument();
    expect(within(figures).queryByText('Online cameras')).not.toBeInTheDocument();
    expect(screen.getByRole('region', { name: 'Attendance exceptions' })).toBeInTheDocument();
    expect(screen.queryByRole('region', { name: 'Camera health' })).not.toBeInTheDocument();
    expect(screen.queryByRole('region', { name: 'Recent activity' })).not.toBeInTheDocument();
  });

  it('shows real empty states instead of invented numbers', async () => {
    signInAs('admin');
    server.use(http.get(apiUrl('/dashboard/summary'), () => ok(EMPTY_SUMMARY)));
    renderApp('/dashboard');

    expect(await screen.findByText('No employees yet')).toBeInTheDocument();
    expect(screen.getByText('No attendance recorded in this period')).toBeInTheDocument();
    expect(screen.getByText('No cameras registered')).toBeInTheDocument();
    expect(screen.getByText('No exceptions')).toBeInTheDocument();
    expect(screen.getByText('No activity yet')).toBeInTheDocument();
    expect(screen.getByText('No one is scheduled — assign shifts to employees')).toBeInTheDocument();
  });

  it('explains when the role has dashboard access but no data sections', async () => {
    signInAs('admin');
    server.use(
      http.get(apiUrl('/dashboard/summary'), () =>
        ok({
          ...EMPTY_SUMMARY,
          attendance: null,
          cameras: null,
          trend: null,
          exceptions: null,
          pendingCorrections: null,
          recentActivity: null,
        }),
      ),
    );
    renderApp('/dashboard');

    expect(await screen.findByText('Nothing to show for your role')).toBeInTheDocument();
    expect(screen.queryByRole('region', { name: 'Key figures' })).not.toBeInTheDocument();
  });

  it('formats the summary time in the organization timezone, not the browser timezone', async () => {
    signInAs('admin');
    server.use(http.get(apiUrl('/dashboard/summary'), () => ok(EMPTY_SUMMARY)));
    renderApp('/dashboard');

    // 08:30 UTC is 14:00 in Asia/Kolkata.
    expect(
      await screen.findByText(/Monday, 30 November 2026 · updated 14:00 \(Asia\/Kolkata\)/),
    ).toBeInTheDocument();
  });
});

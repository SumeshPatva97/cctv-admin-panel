import { act, fireEvent, screen, waitFor, within } from '@testing-library/react';
import { http, HttpResponse } from 'msw';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { performAction, todayOf } from '@/mocks/attendance-engine';
import { attendanceEvents, workSessions } from '@/mocks/db/seeds/attendance';
import { users } from '@/mocks/db/seeds/identity';
import { employees } from '@/mocks/db/seeds/workforce';
import { realtime } from '@/services/realtime';
import { USER_IDS, apiErrorResponse, apiUrl, employeeId, mockClock, renderApp, server, signInAs } from '@/test';
import { actionRetryConfig } from './useAttendanceActions';

const ELENA = employeeId(4);
const elena = () => employees.get(ELENA)!;
const elenaUser = () => users.get(USER_IDS.employee)!;
const elenaSessions = () => workSessions.filter((session) => session.employeeId === ELENA && session.endedAt === null);
const todaysSessions = () => {
  const dayId = todayOf(elena()).day?.id;
  return workSessions.filter((session) => session.dayId === dayId);
};

const defaults = { ...actionRetryConfig, delaysMs: [...actionRetryConfig.delaysMs] };
afterEach(() => {
  actionRetryConfig.delaysMs = [...defaults.delaysMs];
  actionRetryConfig.timeoutMs = defaults.timeoutMs;
  vi.useRealTimers();
  vi.restoreAllMocks();
});

async function openOverview() {
  signInAs('employee');
  const result = renderApp('/me/overview');
  await screen.findByRole('timer', { name: 'Worked today' });
  return result;
}

const state = () => screen.getByText(/^(Not checked in|Working|On break|Checked out)$/);

/** Records the Idempotency-Key and body of every request to an action endpoint. */
function recordRequests(path: string, respond: (call: number, request: Request) => Response | undefined | Promise<Response | undefined>) {
  const calls: { key: string | null; body: unknown }[] = [];
  server.use(
    http.post(apiUrl(path), async ({ request }) => {
      calls.push({ key: request.headers.get('Idempotency-Key'), body: await request.clone().json() });
      return respond(calls.length, request);
    }),
  );
  return calls;
}

describe('employee overview — a full day', () => {
  it('walks the state machine: check in → break → end break → check out → second session', async () => {
    const { user } = await openOverview();

    expect(state()).toHaveTextContent('Not checked in');
    expect(screen.queryByRole('button', { name: 'Check out' })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Start break' })).not.toBeInTheDocument();
    expect(screen.getByText(/Day Shift/)).toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: 'Check in' }));
    await waitFor(() => expect(state()).toHaveTextContent('Working'));
    expect(await screen.findByText(/^Checked in at \d{2}:\d{2}$/, { selector: 'div' })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Check in' })).not.toBeInTheDocument();

    // Break: choose the type, start, then end.
    await user.click(screen.getByRole('combobox', { name: 'Break type' }));
    await user.click(await screen.findByRole('option', { name: 'Meal break' }));
    await user.click(screen.getByRole('button', { name: 'Start break' }));
    await waitFor(() => expect(state()).toHaveTextContent('On break'));
    expect(screen.getByText(/^Meal break since \d{2}:\d{2}$/)).toBeInTheDocument();
    expect(screen.getByRole('timer', { name: 'This break' })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Start break' })).not.toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: 'End break' }));
    await waitFor(() => expect(state()).toHaveTextContent('Working'));

    await user.click(screen.getByRole('button', { name: 'Check out' }));
    await waitFor(() => expect(state()).toHaveTextContent('Checked out'));
    expect(screen.queryByRole('button', { name: 'Check out' })).not.toBeInTheDocument();

    // A second session on the same day is allowed.
    await user.click(screen.getByRole('button', { name: 'Check in again' }));
    await waitFor(() => expect(state()).toHaveTextContent('Working'));

    expect(todaysSessions()).toHaveLength(2);
    expect(elenaSessions()).toHaveLength(1);
    const types = attendanceEvents
      .filter((event) => event.employeeId === ELENA && event.dayId === todaysSessions()[0]!.dayId)
      .map((event) => event.eventType);
    expect(types).toEqual(['CHECK_IN', 'BREAK_START', 'BREAK_END', 'CHECK_OUT', 'CHECK_IN']);

    // The day shows up in the recent list.
    const recent = screen.getByRole('link', { name: /in progress/ });
    expect(recent).toHaveAttribute('href', expect.stringMatching(/^\/me\/attendance\//));
  });

  it('sends an optional note with the check-in', async () => {
    const { user } = await openOverview();
    await user.click(screen.getByRole('button', { name: 'Add a note' }));
    await user.type(screen.getByLabelText(/Note for your next check-in/), 'Working from the warehouse');
    await user.click(screen.getByRole('button', { name: 'Check in' }));
    await waitFor(() => expect(state()).toHaveTextContent('Working'));

    const event = attendanceEvents.filter((row) => row.employeeId === ELENA).at(-1)!;
    expect(event).toMatchObject({ eventType: 'CHECK_IN', note: 'Working from the warehouse' });
  });

  it('ends an open break automatically when checking out during a break', async () => {
    const { user } = await openOverview();
    await user.click(screen.getByRole('button', { name: 'Check in' }));
    await waitFor(() => expect(state()).toHaveTextContent('Working'));
    await user.click(screen.getByRole('button', { name: 'Start break' }));
    await waitFor(() => expect(state()).toHaveTextContent('On break'));

    await user.click(screen.getByRole('button', { name: 'Check out' }));
    await waitFor(() => expect(state()).toHaveTextContent('Checked out'));
    expect(todayOf(elena())).toMatchObject({ state: 'COMPLETED', openBreak: null, openSession: null });
  });
});

describe('employee overview — idempotency and poor networks', () => {
  it('retries automatically with the same Idempotency-Key and body after a network failure', async () => {
    actionRetryConfig.delaysMs = [20, 20];
    const calls = recordRequests('/attendance/check-in', (call) => (call === 1 ? HttpResponse.error() : undefined));
    const { user } = await openOverview();

    await user.click(screen.getByRole('button', { name: 'Check in' }));
    await waitFor(() => expect(state()).toHaveTextContent('Working'));

    expect(calls).toHaveLength(2);
    expect(calls[0]!.key).toMatch(/^[0-9a-f-]{36}$/);
    expect(calls[1]!.key).toBe(calls[0]!.key);
    expect(calls[1]!.body).toEqual(calls[0]!.body);
    expect(todaysSessions()).toHaveLength(1);
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
  });

  it('keeps the key for a manual "Try again" and explains that nothing was recorded twice', async () => {
    actionRetryConfig.delaysMs = [];
    const calls = recordRequests('/attendance/check-in', (call) => (call <= 2 ? HttpResponse.error() : undefined));
    const { user } = await openOverview();

    await user.click(screen.getByRole('button', { name: 'Check in' }));
    const alert = await screen.findByRole('alert');
    expect(alert).toHaveTextContent('The server could not be reached. Nothing was recorded twice');
    expect(state()).toHaveTextContent('Not checked in');

    // Pressing the main button again is a retry of the same press…
    await user.click(screen.getByRole('button', { name: 'Check in' }));
    expect(await screen.findByRole('alert')).toBeInTheDocument();
    // …and so is "Try again".
    await user.click(within(screen.getByRole('alert')).getByRole('button', { name: 'Try again' }));
    await waitFor(() => expect(state()).toHaveTextContent('Working'));

    expect(calls).toHaveLength(3);
    expect(new Set(calls.map((call) => call.key)).size).toBe(1);
    expect(new Set(calls.map((call) => JSON.stringify(call.body))).size).toBe(1);
    expect(todaysSessions()).toHaveLength(1);
  });

  it('says so when the device is offline', async () => {
    actionRetryConfig.delaysMs = [];
    vi.spyOn(navigator, 'onLine', 'get').mockReturnValue(false);
    recordRequests('/attendance/check-in', () => HttpResponse.error());
    const { user } = await openOverview();

    await user.click(screen.getByRole('button', { name: 'Check in' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('You are offline. Nothing was recorded twice');
  });

  it('retries 5xx and IDEMPOTENCY_IN_PROGRESS with the same key', async () => {
    actionRetryConfig.delaysMs = [20, 20];
    const calls = recordRequests('/attendance/check-in', (call) => {
      if (call === 1) return apiErrorResponse(503, 'INTERNAL_ERROR', 'Service unavailable');
      if (call === 2) return apiErrorResponse(409, 'IDEMPOTENCY_IN_PROGRESS', 'The first request is still running');
      return undefined;
    });
    const { user } = await openOverview();

    await user.click(screen.getByRole('button', { name: 'Check in' }));
    await waitFor(() => expect(state()).toHaveTextContent('Working'));
    expect(calls).toHaveLength(3);
    expect(new Set(calls.map((call) => call.key)).size).toBe(1);
  });

  it('treats a replayed response (Idempotency-Replayed: true) as success without duplicating the event', async () => {
    actionRetryConfig.delaysMs = [20];
    // The first request reaches the server but its response is lost; the retry is a replay.
    recordRequests('/attendance/check-in', (call) => {
      if (call === 1) {
        performAction(elena(), elenaUser(), 'CHECK_IN', {});
        return HttpResponse.error();
      }
      return HttpResponse.json({ data: todayOf(elena()) }, { status: 201, headers: { 'Idempotency-Replayed': 'true' } });
    });
    const { user } = await openOverview();

    await user.click(screen.getByRole('button', { name: 'Check in' }));
    await waitFor(() => expect(state()).toHaveTextContent('Working'));
    expect(await screen.findByText(/^Checked in at/, { selector: 'div' })).toBeInTheDocument();
    expect(todaysSessions()).toHaveLength(1);
  });

  it('sends one request for a double click and disables the actions while pending', async () => {
    let release: () => void = () => undefined;
    const gate = new Promise<void>((resolve) => (release = resolve));
    const calls = recordRequests('/attendance/check-in', async () => {
      await gate;
      return undefined;
    });
    await openOverview();

    const button = screen.getByRole('button', { name: 'Check in' });
    fireEvent.click(button);
    fireEvent.click(button);
    fireEvent.click(button);
    await waitFor(() => expect(button).toBeDisabled());
    expect(button).toHaveAttribute('aria-busy', 'true');

    release();
    await waitFor(() => expect(state()).toHaveTextContent('Working'));
    expect(calls).toHaveLength(1);
    expect(todaysSessions()).toHaveLength(1);
  });

  it('shows the server message for an invalid transition and reloads the real state', async () => {
    const { user } = await openOverview();
    // Checked in from another device after this page loaded.
    performAction(elena(), elenaUser(), 'CHECK_IN', {});

    await user.click(screen.getByRole('button', { name: 'Check in' }));

    expect(await screen.findByRole('alert')).toHaveTextContent(
      'You are already checked in. Check out before starting a new session.',
    );
    await waitFor(() => expect(state()).toHaveTextContent('Working'));
    expect(within(screen.getByRole('alert')).queryByRole('button', { name: 'Try again' })).not.toBeInTheDocument();
    expect(todaysSessions()).toHaveLength(1);

    await user.click(within(screen.getByRole('alert')).getByRole('button', { name: 'Dismiss' }));
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
  });

  it('uses a new key for the next action', async () => {
    const keys: (string | null)[] = [];
    server.use(
      http.post(apiUrl('/attendance/check-in'), ({ request }) => void keys.push(request.headers.get('Idempotency-Key'))),
      http.post(apiUrl('/attendance/check-out'), ({ request }) => void keys.push(request.headers.get('Idempotency-Key'))),
    );
    const { user } = await openOverview();
    await user.click(screen.getByRole('button', { name: 'Check in' }));
    await waitFor(() => expect(state()).toHaveTextContent('Working'));
    await user.click(screen.getByRole('button', { name: 'Check out' }));
    await waitFor(() => expect(state()).toHaveTextContent('Checked out'));

    expect(keys).toHaveLength(2);
    expect(keys[0]).not.toBe(keys[1]);
  });
});

describe('employee overview — live timers', () => {
  const HOUR = 3_600_000;

  it('derives the timers from server time, ticks locally and ignores the device clock', async () => {
    // The server clock is 3 hours ahead of this device; the session started 2 hours ago (server time).
    mockClock.setSkew(1 * HOUR);
    performAction(elena(), elenaUser(), 'CHECK_IN', {});
    const startedAt = todayOf(elena()).openSession!.startedAt;
    mockClock.setSkew(3 * HOUR);

    vi.useFakeTimers({
      shouldAdvanceTime: true,
      toFake: ['setTimeout', 'clearTimeout', 'setInterval', 'clearInterval', 'Date', 'performance'],
    });
    signInAs('employee');
    renderApp('/me/overview');

    const worked = await screen.findByRole('timer', { name: 'Worked today' });
    expect(worked).toHaveTextContent(/^02:00:0\d$/);
    expect(screen.getByRole('timer', { name: 'Total on shift' })).toHaveTextContent(/^02:00:0\d$/);
    expect(screen.getByRole('timer', { name: 'Breaks' })).toHaveTextContent('00:00:00');

    // "Checked in at" is the server's event time in the organization timezone (Asia/Kolkata).
    const expected = new Intl.DateTimeFormat('en-GB', {
      timeZone: 'Asia/Kolkata',
      hour: '2-digit',
      minute: '2-digit',
      hour12: false,
    }).format(new Date(startedAt));
    expect(screen.getByText(`Checked in at ${expected}`)).toBeInTheDocument();

    // 90 seconds pass on the monotonic clock: the timers advance without another request.
    await act(async () => {
      await vi.advanceTimersByTimeAsync(90_000);
    });
    expect(worked).toHaveTextContent(/^02:01:3\d$/);
    expect(screen.getByRole('timer', { name: 'Total on shift' })).toHaveTextContent(/^02:01:3\d$/);
  });

  it('holds the worked timer during a break while the break timers run', async () => {
    mockClock.setSkew(-2 * HOUR);
    performAction(elena(), elenaUser(), 'CHECK_IN', {});
    mockClock.setSkew(-1 * HOUR);
    performAction(elena(), elenaUser(), 'BREAK_START', { breakType: 'MEAL' });
    mockClock.setSkew(-0.5 * HOUR);

    vi.useFakeTimers({
      shouldAdvanceTime: true,
      toFake: ['setTimeout', 'clearTimeout', 'setInterval', 'clearInterval', 'Date', 'performance'],
    });
    signInAs('employee');
    renderApp('/me/overview');

    // 1 h worked, then a 30 min unpaid meal break so far (Day Shift only pays rest breaks).
    const worked = await screen.findByRole('timer', { name: 'Worked today' });
    expect(worked).toHaveTextContent(/^01:00:0\d$/);
    expect(screen.getByRole('timer', { name: 'This break' })).toHaveTextContent(/^00:30:0\d$/);

    await act(async () => {
      await vi.advanceTimersByTimeAsync(60_000);
    });
    expect(worked).toHaveTextContent(/^01:00:0\d$/);
    expect(screen.getByRole('timer', { name: 'This break' })).toHaveTextContent(/^00:31:0\d$/);
    expect(screen.getByRole('timer', { name: 'Total on shift' })).toHaveTextContent(/^01:31:0\d$/);
  });

  it('resyncs with the server on the attendance.updated realtime event', async () => {
    await openOverview();
    expect(state()).toHaveTextContent('Not checked in');

    // Changed elsewhere (e.g. an approved correction or another device); the server pushes a hint.
    performAction(elena(), elenaUser(), 'CHECK_IN', {});
    act(() =>
      realtime.emitLocal('attendance.updated', {
        attendanceDayId: todayOf(elena()).day!.id,
        employeeId: ELENA,
        localWorkDate: todayOf(elena()).localDate,
        state: 'WORKING',
      }),
    );

    await waitFor(() => expect(state()).toHaveTextContent('Working'));
  });
});

describe('employee overview — access and failure states', () => {
  it('shows an error state with retry when today cannot be loaded', async () => {
    let fail = true;
    server.use(
      http.get(apiUrl('/attendance/me/today'), () =>
        fail ? apiErrorResponse(500, 'INTERNAL_ERROR', 'boom') : undefined,
      ),
    );
    signInAs('employee');
    const { user } = renderApp('/me/overview');

    const alert = await screen.findByRole('alert');
    expect(alert).toHaveTextContent('Could not load your attendance');
    fail = false;
    await user.click(within(alert).getByRole('button', { name: 'Try again' }));
    expect(await screen.findByRole('button', { name: 'Check in' })).toBeInTheDocument();
  });

  it('is refused for a login without an employee record', async () => {
    signInAs('superadmin');
    renderApp('/me/overview');
    expect(await screen.findByText('Error 403')).toBeInTheDocument();
  });
});

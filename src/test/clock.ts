import { vi } from 'vitest';

/**
 * The test clock.
 *
 * Every test starts at the same instant, whatever the machine's date, time of day or timezone:
 * `Date` is replaced with a fake that starts at {@link testNow} and keeps ticking in real
 * time (timers stay real, so `waitFor`, `userEvent` and MSW behave as usual). The mock
 * database seeds itself lazily from that clock, so its synthetic history is identical on
 * every run.
 *
 * The default is a quiet instant — a Wednesday, 14:00 in the seed organization's timezone
 * (Asia/Kolkata), mid-month, mid-shift. To prove nothing depends on it, run the suite at an
 * awkward instant instead:
 *
 *   TEST_NOW=2026-11-30T18:35:00Z npm test     # just after local midnight on a month end
 *
 * A test that needs a specific moment calls `setTestNow('2026-11-25T10:30:00.000Z')`.
 */
export const DEFAULT_TEST_NOW = '2026-11-25T08:30:00.000Z';

/** The instant every test starts at (epoch ms): `TEST_NOW` if given, else the default. */
export function testNow(): number {
  const override = import.meta.env.VITE_TEST_NOW;
  const ms = Date.parse(override || DEFAULT_TEST_NOW);
  if (Number.isNaN(ms)) throw new Error(`TEST_NOW is not an ISO 8601 timestamp: ${override}`);
  return ms;
}

/** (Re)start the fake `Date` at the test instant. Called before every test by the setup file. */
export function installTestClock(now: number | string | Date = testNow()): void {
  vi.useRealTimers();
  vi.useFakeTimers({ toFake: ['Date'], now: new Date(now), shouldAdvanceTime: true });
}

/** Move the fake clock to another instant in the middle of a test. */
export function setTestNow(now: number | string | Date): void {
  vi.setSystemTime(new Date(now));
}

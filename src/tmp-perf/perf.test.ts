import { expect, it } from 'vitest';
import { attendanceDays, workSessions } from '@/mocks/db/seeds/attendance';
import { presenceRows, serializeDay } from '@/mocks/attendance-engine';
import { employees } from '@/mocks/db/seeds/workforce';
import { resetDb } from '@/mocks/db/store';

it('perf', () => {
  for (let i = 0; i < 3; i++) {
    resetDb();
    const t0 = performance.now();
    const n = attendanceDays.all().length;
    const t1 = performance.now();
    attendanceDays.all().map((d) => serializeDay(d));
    const t2 = performance.now();
    const rows = presenceRows(employees.all(), '2026-09-01', '2026-11-30');
    const t3 = performance.now();
    console.info(`days=${n} sessions=${workSessions.all().length} seed=${(t1 - t0).toFixed(0)}ms serializeAll=${(t2 - t1).toFixed(0)}ms presence92=${(t3 - t2).toFixed(0)}ms rows=${rows.length}`);
  }
  expect(true).toBe(true);
});

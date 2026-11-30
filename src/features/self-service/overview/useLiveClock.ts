import { useEffect, useState } from 'react';
import type { TodaySnapshot } from '@/features/attendance/shared/api';

export interface LiveTotals {
  /** Server "now" in epoch ms. */
  serverNowMs: number;
  grossSeconds: number;
  breakSeconds: number;
  netSeconds: number;
  /** Length of the open break so far (0 when not on a break). */
  currentBreakSeconds: number;
}

/**
 * Seconds elapsed since a `performance.now()` mark, re-rendering once per second.
 * Uses the monotonic clock, so changing the device date or time has no effect.
 */
function useElapsedSeconds(perfMark: number): number {
  const [state, setState] = useState({ mark: perfMark, elapsed: 0 });
  useEffect(() => {
    const tick = () => setState({ mark: perfMark, elapsed: (performance.now() - perfMark) / 1000 });
    const id = setInterval(tick, 1000);
    return () => clearInterval(id);
  }, [perfMark]);
  // A fresh server snapshot restarts the count from zero until the next tick.
  return state.mark === perfMark ? Math.max(0, state.elapsed) : 0;
}

/**
 * Live timers derived from the last server snapshot: the server totals at `serverTime`
 * plus the time that has passed locally since that response arrived. Nothing is read from
 * the browser absolute clock.
 *
 * While on a break the net total is held (the client does not know whether the break is
 * paid); it is corrected at the next resync.
 */
export function useLiveTotals(snapshot: TodaySnapshot): LiveTotals {
  const elapsed = useElapsedSeconds(snapshot.receivedAtPerf);
  const serverNowMs = Date.parse(snapshot.serverTime) + elapsed * 1000;
  const sessionOpen = snapshot.state === 'WORKING' || snapshot.state === 'ON_BREAK';
  return {
    serverNowMs,
    grossSeconds: snapshot.liveGrossWorkSeconds + (sessionOpen ? elapsed : 0),
    breakSeconds: snapshot.liveBreakSeconds + (snapshot.state === 'ON_BREAK' ? elapsed : 0),
    netSeconds: snapshot.liveNetWorkSeconds + (snapshot.state === 'WORKING' ? elapsed : 0),
    currentBreakSeconds: snapshot.openBreak
      ? Math.max(0, (serverNowMs - Date.parse(snapshot.openBreak.startedAt)) / 1000)
      : 0,
  };
}

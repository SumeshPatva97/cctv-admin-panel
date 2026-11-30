import type { Socket } from 'socket.io-client';
import type { RealtimeEventName, RealtimeEvents } from '@/types/api';

export const REALTIME_EVENTS: readonly RealtimeEventName[] = [
  'attendance.updated',
  'correction.updated',
  'camera.status_changed',
  'camera.health_changed',
  'stream.session_revoked',
];

export type RealtimeStatus = 'idle' | 'connecting' | 'connected' | 'disconnected';

type Handler<E extends RealtimeEventName> = (payload: RealtimeEvents[E]) => void;
type AnyHandler = (payload: never) => void;

export interface RealtimeClientOptions {
  /** API origin, e.g. `http://localhost:4000` (Socket.IO path is always `/socket.io`). */
  url: string;
  /**
   * Called when the server rejects the socket with `UNAUTHENTICATED` (expired access cookie).
   * Should renew the session and resolve `true` when it is worth reconnecting.
   */
  onUnauthenticated?: () => Promise<boolean>;
}

/**
 * Thin wrapper around Socket.IO. The server decides which rooms a socket joins (from the
 * session's permissions and scope); the client only listens. Events are invalidation hints —
 * data is always re-read through REST.
 */
export function createRealtimeClient(options: RealtimeClientOptions) {
  const handlers = new Map<RealtimeEventName, Set<AnyHandler>>();
  const statusListeners = new Set<(status: RealtimeStatus) => void>();
  let socket: Socket | null = null;
  let status: RealtimeStatus = 'idle';
  let generation = 0;

  function setStatus(next: RealtimeStatus) {
    if (status === next) return;
    status = next;
    for (const listener of statusListeners) listener(next);
  }

  function dispatch<E extends RealtimeEventName>(event: E, payload: RealtimeEvents[E]) {
    const set = handlers.get(event);
    if (!set) return;
    for (const handler of [...set]) {
      try {
        (handler as Handler<E>)(payload);
      } catch (error) {
        console.error(`[realtime] handler for "${event}" failed`, error);
      }
    }
  }

  return {
    /** Open the connection (no-op when already open). `socket.io-client` is loaded on demand. */
    async connect(): Promise<void> {
      if (socket) return;
      const current = ++generation;
      setStatus('connecting');
      const { io } = await import('socket.io-client');
      // `disconnect()` (or another `connect()`) ran while the library was loading.
      if (current !== generation || socket) return;

      const instance = io(options.url, {
        path: '/socket.io',
        withCredentials: true,
        transports: ['websocket', 'polling'],
        reconnectionDelay: 1000,
        reconnectionDelayMax: 15_000,
      });
      socket = instance;

      instance.on('connect', () => setStatus('connected'));
      instance.on('disconnect', () => setStatus('disconnected'));
      instance.on('connect_error', (error: Error) => {
        setStatus('disconnected');
        if (error.message !== 'UNAUTHENTICATED' || !options.onUnauthenticated) return;
        // The access cookie expired: renew it once, then let Socket.IO try again.
        instance.disconnect();
        void options
          .onUnauthenticated()
          .then((renewed) => {
            if (renewed && socket === instance) instance.connect();
          })
          .catch(() => undefined);
      });
      for (const event of REALTIME_EVENTS) {
        instance.on(event, (payload: RealtimeEvents[typeof event]) => dispatch(event, payload));
      }
    },

    disconnect(): void {
      generation++;
      socket?.removeAllListeners();
      socket?.disconnect();
      socket = null;
      setStatus('idle');
    },

    /** Subscribe to an event. Returns the unsubscribe function. */
    on<E extends RealtimeEventName>(event: E, handler: Handler<E>): () => void {
      let set = handlers.get(event);
      if (!set) {
        set = new Set();
        handlers.set(event, set);
      }
      set.add(handler as AnyHandler);
      return () => {
        set.delete(handler as AnyHandler);
      };
    },

    /**
     * Deliver an event to local subscribers without a server (tests, and the mock-API
     * development mode where no Socket.IO server exists).
     */
    emitLocal<E extends RealtimeEventName>(event: E, payload: RealtimeEvents[E]): void {
      dispatch(event, payload);
    },

    getStatus: () => status,

    onStatusChange(listener: (status: RealtimeStatus) => void): () => void {
      statusListeners.add(listener);
      return () => {
        statusListeners.delete(listener);
      };
    },
  };
}

export type RealtimeClient = ReturnType<typeof createRealtimeClient>;

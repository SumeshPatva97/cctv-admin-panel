import type {
  Camera,
  CameraHealth,
  CameraHealthCheck,
  CameraHealthStatus,
  CameraStatus,
  CameraTransport,
  CameraType,
  ConnectionTestCode,
  DashboardCameras,
} from '@/types/api';
import { SITE_IDS, USER_IDS } from '../ids';
import { defineCollection, newId, onDbReset, seedId } from '../store';
import { roles, sites, type UserRow } from './identity';

/* Synthetic camera data. Hosts are documentation names; nothing here is a real device. */

/** Mock only: the connection secrets live on the row and are never serialized. */
export interface CameraRow {
  id: string;
  name: string;
  description: string | null;
  location: string | null;
  siteId: string;
  type: CameraType;
  provider: 'GENERIC_RTSP';
  status: CameraStatus;
  lastHealthStatus: CameraHealthStatus | null;
  lastHealthCheckAt: string | null;
  lastOnlineAt: string | null;
  host: string;
  port: number;
  transport: CameraTransport;
  rtspPath: string;
  username: string | null;
  password: string | null;
  /** Opaque gateway path name (`cam_` + 32 hex), as the real API stores it. */
  gatewayPath: string;
  createdAt: string;
  updatedAt: string;
}

export interface CameraAssignmentRow {
  id: string;
  cameraId: string;
  userId: string;
}

export interface CameraHealthCheckRow extends CameraHealthCheck {
  cameraId: string;
}

export interface StreamSessionRow {
  id: string;
  cameraId: string;
  userId: string;
  /** Mock only. Never logged; compared by the fake gateway. */
  token: string;
  expiresAt: string;
  revokedAt: string | null;
}

export const CAMERA_IDS = {
  lobby: seedId(0xca, 1),
  reception: seedId(0xca, 2),
  serverRoom: seedId(0xca, 3),
  parkingGate: seedId(0xca, 4),
  cashOffice: seedId(0xca, 5),
  loadingDock: seedId(0xca, 6),
  warehouseAisle: seedId(0xca, 7),
  warehouseYard: seedId(0xca, 8),
} as const;

const CREATED = '2026-02-10T05:00:00.000Z';

const minutesAgo = (minutes: number) => new Date(Date.now() - minutes * 60_000).toISOString();

function gatewayPathFor(n: number): string {
  return `cam_${n.toString(16).padStart(32, '0')}`;
}

export function newGatewayPath(): string {
  return `cam_${newId().replace(/-/g, '')}`;
}

/**
 * What the simulated device behind a camera does. Derived from markers in the camera's host
 * or name so every outcome can be produced from the UI by registering a camera with e.g. the
 * host `auth-failed.cam.demo.local`. See `CAMERA_SIMULATIONS` for the full list.
 */
export type CameraSimulation =
  | 'ok'
  | 'unreachable'
  | 'timeout'
  | 'auth-failed'
  | 'no-stream'
  | 'h265'
  | 'blocked'
  | 'gateway-down'
  | 'unknown'
  | 'stalls'
  | 'audio';

export const CAMERA_SIMULATIONS: readonly CameraSimulation[] = [
  'unreachable',
  'timeout',
  'auth-failed',
  'no-stream',
  'h265',
  'blocked',
  'gateway-down',
  'unknown',
  'stalls',
  'audio',
];

export function simulationOf(camera: Pick<CameraRow, 'host' | 'name'>): CameraSimulation {
  const text = `${camera.host} ${camera.name}`.toLowerCase();
  return CAMERA_SIMULATIONS.find((marker) => text.includes(marker)) ?? 'ok';
}

export interface SimulatedTest {
  code: ConnectionTestCode;
  status: CameraHealthStatus;
  message: string;
  latencyMs: number | null;
  /** How long the real gateway would take to find out (shortened in the mock). */
  durationMs: number;
}

/** Outcome of probing the simulated device (contract §8 / STREAMING.md §7). */
export function simulateConnectionTest(camera: Pick<CameraRow, 'host' | 'name'>): SimulatedTest {
  switch (simulationOf(camera)) {
    case 'unreachable':
      return {
        code: 'UNREACHABLE',
        status: 'OFFLINE',
        message: 'The camera could not be reached',
        latencyMs: null,
        durationMs: 400,
      };
    case 'timeout':
      return {
        code: 'TIMEOUT',
        status: 'OFFLINE',
        message: 'The camera did not answer in time',
        latencyMs: null,
        durationMs: 6000,
      };
    case 'auth-failed':
      return {
        code: 'AUTH_FAILED',
        status: 'ERROR',
        message: 'The camera rejected the credentials',
        latencyMs: null,
        durationMs: 1200,
      };
    case 'no-stream':
      return {
        code: 'STREAM_NOT_FOUND',
        status: 'ERROR',
        message: 'No stream was found at the configured path',
        latencyMs: null,
        durationMs: 500,
      };
    case 'h265':
      return {
        code: 'UNSUPPORTED_CODEC',
        status: 'ERROR',
        message: 'The camera sends H.265 video, which is not supported',
        latencyMs: 140,
        durationMs: 500,
      };
    case 'blocked':
      return {
        code: 'TARGET_NOT_ALLOWED',
        status: 'ERROR',
        message: 'The camera address is not inside an allowed camera network',
        latencyMs: null,
        durationMs: 100,
      };
    case 'gateway-down':
      return {
        code: 'GATEWAY_UNAVAILABLE',
        status: 'ERROR',
        message: 'The streaming gateway is unavailable',
        latencyMs: null,
        durationMs: 300,
      };
    case 'unknown':
      return {
        code: 'UNKNOWN',
        status: 'ERROR',
        message: 'The connection test failed for an unknown reason',
        latencyMs: null,
        durationMs: 600,
      };
    case 'audio':
      return {
        code: 'OK',
        status: 'ONLINE',
        message: 'Connected. Warning: the camera also sends an audio track; disable audio on the device.',
        latencyMs: 180,
        durationMs: 600,
      };
    default:
      return { code: 'OK', status: 'ONLINE', message: 'Connected', latencyMs: 120, durationMs: 600 };
  }
}

export const cameras = defineCollection<CameraRow>('cameras', () => {
  const camera = (
    n: number,
    id: string,
    name: string,
    site: keyof typeof SITE_IDS,
    extra: Partial<CameraRow> = {},
  ): CameraRow => ({
    id,
    name,
    description: null,
    location: null,
    siteId: SITE_IDS[site],
    type: 'IP_CAMERA',
    provider: 'GENERIC_RTSP',
    status: 'ONLINE',
    lastHealthStatus: 'ONLINE',
    lastHealthCheckAt: minutesAgo(3 + n),
    lastOnlineAt: minutesAgo(3 + n),
    host: `cam-${String(n).padStart(2, '0')}.cam.demo.local`,
    port: 554,
    transport: 'TCP',
    rtspPath: '/Streaming/Channels/101',
    username: 'viewer',
    password: 'mock-device-secret',
    gatewayPath: gatewayPathFor(n),
    createdAt: CREATED,
    updatedAt: CREATED,
    ...extra,
  });

  return [
    camera(1, CAMERA_IDS.lobby, 'Lobby Entrance', 'headOffice', {
      location: 'Ground floor, main doors',
      description: 'Covers the visitor entrance and the turnstiles.',
    }),
    camera(2, CAMERA_IDS.reception, 'Reception Desk', 'headOffice', { location: 'Ground floor' }),
    camera(3, CAMERA_IDS.serverRoom, 'Server Room', 'headOffice', {
      location: 'Second floor, room 2.14',
      type: 'NVR_CHANNEL',
      rtspPath: '/Streaming/Channels/301',
    }),
    camera(4, CAMERA_IDS.parkingGate, 'Parking Gate', 'headOffice', {
      location: 'Basement ramp',
      host: 'timeout-gate.cam.demo.local',
      status: 'OFFLINE',
      lastHealthStatus: 'OFFLINE',
      lastHealthCheckAt: minutesAgo(6),
      lastOnlineAt: minutesAgo(60 * 26),
    }),
    camera(5, CAMERA_IDS.cashOffice, 'Cash Office', 'headOffice', {
      location: 'First floor',
      description: 'Stream profile is set to H.265 on the device.',
      host: 'h265-cash.cam.demo.local',
      status: 'ERROR',
      lastHealthStatus: 'ERROR',
      lastHealthCheckAt: minutesAgo(9),
      lastOnlineAt: null,
    }),
    camera(6, CAMERA_IDS.loadingDock, 'Loading Dock', 'warehouse', { location: 'Bay 1–4' }),
    camera(7, CAMERA_IDS.warehouseAisle, 'Warehouse Aisle 3', 'warehouse', {
      location: 'Racking, aisle 3',
      username: null,
      password: null,
    }),
    camera(8, CAMERA_IDS.warehouseYard, 'Warehouse Yard', 'warehouse', {
      location: 'North fence',
      type: 'NVR_CHANNEL',
      rtspPath: '/Streaming/Channels/201',
    }),
  ];
});

/** The Head Office operator is additionally assigned one Warehouse camera. */
export const cameraAssignments = defineCollection<CameraAssignmentRow>('cameraAssignments', () => [
  { id: seedId(0xcb, 1), cameraId: CAMERA_IDS.loadingDock, userId: USER_IDS.operator },
]);

export const cameraHealthChecks = defineCollection<CameraHealthCheckRow>('cameraHealthChecks', () => {
  const rows: CameraHealthCheckRow[] = [];
  let n = 0;
  for (const camera of cameras.all()) {
    const test = simulateConnectionTest(camera);
    const base = camera.lastHealthCheckAt ? Date.parse(camera.lastHealthCheckAt) : Date.now();
    for (let index = 0; index < 6; index++) {
      rows.push({
        id: seedId(0xcc, ++n),
        cameraId: camera.id,
        status: test.status,
        source: index === 2 ? 'MANUAL_TEST' : 'SCHEDULED',
        checkedAt: new Date(base - index * 5 * 60_000).toISOString(),
        details: {
          code: test.code,
          message: test.message,
          ...(test.latencyMs !== null ? { latencyMs: test.latencyMs + index * 7 } : {}),
        },
      });
    }
  }
  return rows;
});

export const streamSessions = defineCollection<StreamSessionRow>('streamSessions', () => []);

/** Knobs for exercising the player in development and tests. */
export const mockStreaming = {
  /** Lifetime of issued stream sessions (contract default: 300 s). */
  sessionTtlSeconds: 300,
  /** When true, `POST …/stream-session` answers `503 STREAMING_UNAVAILABLE` for every camera. */
  gatewayDown: false,
};

/** Sliding-window counters for the mock rate limits (key → request timestamps). */
export const rateWindows = new Map<string, number[]>();

onDbReset(() => {
  mockStreaming.sessionTtlSeconds = 300;
  mockStreaming.gatewayDown = false;
  rateWindows.clear();
});

/* ------------------------------------------------------------------ */
/* Scope and derived views                                             */
/* ------------------------------------------------------------------ */

/**
 * Contract §3 camera scope: a camera is visible for `permission` when the caller holds it
 * organization-wide, or through a grant on the camera's site, or holds it through any grant
 * and has an explicit assignment for the camera.
 */
export function cameraScope(user: UserRow, permission: string): (camera: CameraRow) => boolean {
  const grants = user.grants.filter((grant) => roles.get(grant.roleId)?.permissions.includes(permission));
  if (grants.length === 0) return () => false;
  if (grants.some((grant) => grant.siteId === null)) return () => true;
  const siteIds = new Set(grants.map((grant) => grant.siteId));
  const assigned = new Set(
    cameraAssignments.filter((row) => row.userId === user.id).map((row) => row.cameraId),
  );
  return (camera) => siteIds.has(camera.siteId) || assigned.has(camera.id);
}

/** The API view of a camera for `user`. Secrets, RTSP path and gateway path never leave the row. */
export function serializeCamera(row: CameraRow, user: UserRow): Camera {
  const site = sites.get(row.siteId);
  const canManage = cameraScope(user, 'cameras:manage')(row);
  return {
    id: row.id,
    name: row.name,
    description: row.description,
    location: row.location,
    siteId: row.siteId,
    site: { id: row.siteId, name: site?.name ?? 'Unknown site' },
    type: row.type,
    provider: row.provider,
    status: row.status,
    lastHealthStatus: row.lastHealthStatus,
    lastHealthCheckAt: row.lastHealthCheckAt,
    lastOnlineAt: row.lastOnlineAt,
    // Like the real API: a disabled camera cannot be streamed by anyone.
    canViewLive: row.status !== 'DISABLED' && cameraScope(user, 'cameras:view_live')(row),
    canManage,
    ...(canManage
      ? {
          connection: {
            host: row.host,
            port: row.port,
            transport: row.transport,
            hasCredentials: Boolean(row.username || row.password),
          },
        }
      : {}),
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
  };
}

export function serializeHealth(row: CameraRow): CameraHealth {
  return {
    cameraId: row.id,
    status: row.status,
    lastHealthStatus: row.lastHealthStatus,
    lastHealthCheckAt: row.lastHealthCheckAt,
    lastOnlineAt: row.lastOnlineAt,
    recent: cameraHealthChecks
      .filter((check) => check.cameraId === row.id)
      .sort((a, b) => b.checkedAt.localeCompare(a.checkedAt))
      .slice(0, 20)
      .map(({ cameraId: _cameraId, ...check }) => check),
  };
}

/** Dashboard camera summary for the cameras in the caller's `cameras:read` scope. */
export function cameraSummary(user: UserRow): DashboardCameras {
  const visible = cameras.filter(cameraScope(user, 'cameras:read'));
  const count = (...statuses: CameraStatus[]) =>
    visible.filter((camera) => statuses.includes(camera.status)).length;
  return {
    total: visible.length,
    online: count('ONLINE'),
    offline: count('OFFLINE'),
    error: count('ERROR'),
    disabled: count('DISABLED'),
    pending: count('PENDING', 'CONFIGURING'),
  };
}

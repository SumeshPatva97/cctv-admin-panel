import { EntityStatusBadge, statusMeta } from '@/components/ui';
import { cn } from '@/lib/cn';
import { useOrgTime } from '@/state/auth';
import type { Camera, CameraStatus, ConnectionTestCode } from '@/types/api';

export const CAMERA_STATUS_OPTIONS: { value: CameraStatus | ''; label: string }[] = [
  { value: '', label: 'All statuses' },
  { value: 'ONLINE', label: 'Online' },
  { value: 'OFFLINE', label: 'Offline' },
  { value: 'ERROR', label: 'Error' },
  { value: 'PENDING', label: 'Pending' },
  { value: 'CONFIGURING', label: 'Configuring' },
  { value: 'DISABLED', label: 'Disabled' },
];

export const CAMERA_TYPE_LABELS: Record<Camera['type'], string> = {
  IP_CAMERA: 'IP camera',
  NVR_CHANNEL: 'NVR channel',
};

/** What each camera status means, for tooltips and the detail page. */
export const CAMERA_STATUS_HELP: Record<CameraStatus, string> = {
  PENDING: 'Registered; waiting for the streaming gateway to set it up and for the first health check.',
  CONFIGURING: 'The streaming gateway is being set up for this camera.',
  ONLINE: 'The last health check reached the camera and found a playable stream.',
  OFFLINE: 'The last health check could not reach the camera.',
  ERROR: 'The camera answered, but the stream cannot be played (credentials, path or codec).',
  DISABLED: 'Disabled by an administrator. It cannot be viewed until it is enabled again.',
};

/** Status as icon + text (never colour alone). */
export function CameraStatusBadge({ status, className }: { status: CameraStatus; className?: string }) {
  return <EntityStatusBadge status={status} className={className} />;
}

type HealthFields = Pick<Camera, 'lastHealthStatus' | 'lastHealthCheckAt'>;

/** "Last check: Online · 5 min ago" — the result in words plus when it was made. */
export function LastHealthCheck({
  camera,
  className,
  prefix = 'Last check:',
}: {
  camera: HealthFields;
  className?: string;
  prefix?: string | null;
}) {
  const orgTime = useOrgTime();
  if (!camera.lastHealthStatus || !camera.lastHealthCheckAt) {
    return (
      <span className={cn('text-xs text-muted', className)}>{prefix ? `${prefix} ` : ''}not checked yet</span>
    );
  }
  return (
    <span className={cn('text-xs text-muted', className)}>
      {prefix ? `${prefix} ` : ''}
      <span className="font-medium text-text">{statusMeta(camera.lastHealthStatus).label}</span>
      {' · '}
      <time dateTime={camera.lastHealthCheckAt} title={orgTime.dateTime(camera.lastHealthCheckAt)}>
        {orgTime.relative(camera.lastHealthCheckAt)}
      </time>
    </span>
  );
}

export interface ConnectionTestCopy {
  title: string;
  /** What it means and what to do next. */
  help: string;
}

/** Human explanation for every `ConnectionTestResult.code` (contract §8). */
export const CONNECTION_TEST_COPY: Record<ConnectionTestCode, ConnectionTestCopy> = {
  OK: {
    title: 'Connection successful',
    help: 'The camera is reachable and is sending a video stream that browsers can play.',
  },
  UNREACHABLE: {
    title: 'Camera unreachable',
    help: 'Nothing answered at this host and port. Check the address, that the camera is powered on and that it is on the camera network.',
  },
  TIMEOUT: {
    title: 'Camera did not answer in time',
    help: 'The connection attempt timed out. The camera may be switched off, or a firewall may be dropping the traffic.',
  },
  AUTH_FAILED: {
    title: 'Camera rejected the credentials',
    help: 'The username or password is wrong. Edit the camera and enter the credentials again.',
  },
  STREAM_NOT_FOUND: {
    title: 'No stream at this RTSP path',
    help: 'The camera answered, but there is no stream at the configured path. Check the RTSP path (channel and stream number).',
  },
  UNSUPPORTED_CODEC: {
    title: 'Unsupported video codec',
    help: 'The camera is sending a video format browsers cannot play here. Set the stream profile on the camera to H.264 (or VP8).',
  },
  TARGET_NOT_ALLOWED: {
    title: 'Address not allowed',
    help: 'This address is outside the camera networks the server is allowed to connect to. Ask a system administrator to add the network, or correct the host.',
  },
  GATEWAY_UNAVAILABLE: {
    title: 'Streaming service unavailable',
    help: 'The camera could not be tested because the streaming gateway is not reachable right now. Try again in a moment.',
  },
  UNKNOWN: {
    title: 'Connection test failed',
    help: 'The test failed for a reason the server could not identify. Check the camera settings and try again.',
  },
};

export function connectionTestCopy(code: string): ConnectionTestCopy {
  return CONNECTION_TEST_COPY[code as ConnectionTestCode] ?? CONNECTION_TEST_COPY.UNKNOWN;
}

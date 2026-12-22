import { z } from 'zod';
import type { Camera, CreateCameraRequest, UpdateCameraRequest } from '@/types/api';

/**
 * Client-side validation for the camera form. It mirrors the input rules of contract §8 so
 * most mistakes are caught before a request is made; the API remains the authority (it also
 * checks that the host is inside an allowed camera network, which the browser cannot know).
 */

const HOSTNAME = /^(?=.{1,253}$)[a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?(\.[a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?)*$/i;
const IPV6 = /^\[?[0-9a-f:.]+\]?$/i;
// eslint-disable-next-line no-control-regex
const WHITESPACE_OR_CONTROL = /[\s\u0000-\u001f\u007f]/;

/** `null` when `host` is a bare host name or IP literal, otherwise what is wrong with it. */
export function hostProblem(host: string): string | null {
  if (host === '') return 'Enter the camera host name or IP address';
  if (WHITESPACE_OR_CONTROL.test(host)) return 'The host must not contain spaces';
  if (host.includes('://')) return 'Enter only the host name or IP address, without rtsp://';
  if (host.includes('@')) return 'Do not put a username or password in the host';
  if (host.includes('/') || host.includes('?') || host.includes('#')) {
    return 'Do not include a path here — use the RTSP path field';
  }
  if (host.includes(':')) {
    // More than one colon can only be an IPv6 literal; a single one is `host:port`.
    const inner = host.replace(/^\[|\]$/g, '');
    if (IPV6.test(host) && inner.split(':').length > 2) return null;
    return 'Enter the port in the Port field, not in the host';
  }
  return HOSTNAME.test(host) ? null : 'Enter a valid host name or IP address';
}

export function rtspPathProblem(path: string): string | null {
  if (!path.startsWith('/')) return 'The RTSP path must start with /';
  if (WHITESPACE_OR_CONTROL.test(path)) return 'The RTSP path must not contain spaces';
  if (path.length > 512) return 'Use at most 512 characters';
  return null;
}

const trimmed = (max: number, message = `Use at most ${max} characters`) =>
  z.string().trim().max(max, message);

const baseFields = {
  name: z.string().trim().min(1, 'Enter a camera name').max(120, 'Use at most 120 characters'),
  siteId: z.string().min(1, 'Choose a site'),
  description: trimmed(1000),
  location: trimmed(200),
  type: z.enum(['IP_CAMERA', 'NVR_CHANNEL']),
  host: z.string().trim(),
  port: z
    .string()
    .trim()
    .refine((value) => value === '' || /^\d{1,5}$/.test(value), 'Enter a port between 1 and 65535')
    .refine(
      (value) => value === '' || (Number(value) >= 1 && Number(value) <= 65535),
      'Enter a port between 1 and 65535',
    ),
  transport: z.enum(['TCP', 'UDP']),
  rtspPath: z.string().trim(),
  username: z.string().max(128, 'Use at most 128 characters'),
  password: z.string().max(128, 'Use at most 128 characters'),
};

function checkHost(host: string, ctx: z.RefinementCtx) {
  const problem = hostProblem(host);
  if (problem) ctx.addIssue({ code: 'custom', path: ['host'], message: problem });
}

function checkPath(path: string, ctx: z.RefinementCtx) {
  const problem = rtspPathProblem(path);
  if (problem) ctx.addIssue({ code: 'custom', path: ['rtspPath'], message: problem });
}

/** Registering: host and RTSP path are required. */
export const createCameraSchema = z.object(baseFields).superRefine((values, ctx) => {
  checkHost(values.host, ctx);
  if (values.rtspPath === '') {
    ctx.addIssue({ code: 'custom', path: ['rtspPath'], message: 'Enter the RTSP path of the stream' });
  } else {
    checkPath(values.rtspPath, ctx);
  }
});

/**
 * Editing: the API never returns the RTSP path, username or password, so those fields start
 * empty and an empty value means "keep what is stored".
 */
export const editCameraSchema = z.object(baseFields).superRefine((values, ctx) => {
  checkHost(values.host, ctx);
  if (values.rtspPath !== '') checkPath(values.rtspPath, ctx);
});

/**
 * A stored login belongs to the device it was entered for: the API never sends it to another
 * host. Changing the host of a camera that has one therefore needs the login typed again.
 */
export function loginNeededAgain(values: Pick<CameraFormValues, 'host'>, camera: Camera): boolean {
  const connection = camera.connection;
  return Boolean(connection?.hasCredentials) && values.host.trim() !== connection?.host;
}

export const LOGIN_AGAIN_MESSAGE =
  'Enter it again: the host changed, and a stored login is never sent to a different address';

/** `editCameraSchema`, plus the login when the host of this camera changes. */
export function editCameraSchemaFor(camera: Camera) {
  return editCameraSchema.superRefine((values, ctx) => {
    if (!loginNeededAgain(values, camera)) return;
    for (const field of ['username', 'password'] as const) {
      if (values[field] === '') ctx.addIssue({ code: 'custom', path: [field], message: LOGIN_AGAIN_MESSAGE });
    }
  });
}

/** Editing a camera whose connection the caller cannot see: only the descriptive fields. */
export const editCameraDetailsSchema = z.object(baseFields);

export type CameraFormValues = z.infer<typeof createCameraSchema>;

export const DEFAULT_RTSP_PORT = 554;

export const EMPTY_CAMERA_FORM: CameraFormValues = {
  name: '',
  siteId: '',
  description: '',
  location: '',
  type: 'IP_CAMERA',
  host: '',
  port: String(DEFAULT_RTSP_PORT),
  transport: 'TCP',
  rtspPath: '',
  username: '',
  password: '',
};

/** Secrets are never prefilled: the API does not return them and the form never shows them. */
export function cameraToForm(camera: Camera): CameraFormValues {
  return {
    name: camera.name,
    siteId: camera.siteId,
    description: camera.description ?? '',
    location: camera.location ?? '',
    type: camera.type,
    host: camera.connection?.host ?? '',
    port: String(camera.connection?.port ?? DEFAULT_RTSP_PORT),
    transport: camera.connection?.transport ?? 'TCP',
    rtspPath: '',
    username: '',
    password: '',
  };
}

const orUndefined = (value: string) => (value === '' ? undefined : value);
const orNull = (value: string) => (value === '' ? null : value);

export function toCreateRequest(values: CameraFormValues): CreateCameraRequest {
  return {
    name: values.name,
    siteId: values.siteId,
    description: orUndefined(values.description),
    location: orUndefined(values.location),
    type: values.type,
    host: values.host,
    port: values.port === '' ? undefined : Number(values.port),
    transport: values.transport,
    rtspPath: values.rtspPath,
    username: orUndefined(values.username),
    password: orUndefined(values.password),
  };
}

/**
 * Only what changed is sent: an unchanged connection must not make the API re-provision the
 * gateway path (which would drop current viewers), and an empty password keeps the stored one.
 */
export function toUpdateRequest(values: CameraFormValues, camera: Camera): UpdateCameraRequest {
  const initial = cameraToForm(camera);
  const request: UpdateCameraRequest = {};
  if (values.name !== initial.name) request.name = values.name;
  if (values.siteId !== initial.siteId) request.siteId = values.siteId;
  if (values.description !== initial.description) request.description = orNull(values.description);
  if (values.location !== initial.location) request.location = orNull(values.location);
  if (values.type !== initial.type) request.type = values.type;
  if (camera.connection) {
    if (values.host !== initial.host) request.host = values.host;
    if (values.port !== initial.port && values.port !== '') request.port = Number(values.port);
    if (values.transport !== initial.transport) request.transport = values.transport;
    if (values.rtspPath !== '') request.rtspPath = values.rtspPath;
    if (values.username !== '') request.username = values.username;
    if (values.password !== '') request.password = values.password;
  }
  return request;
}

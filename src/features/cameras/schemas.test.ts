import { describe, expect, it } from 'vitest';
import type { Camera } from '@/types/api';
import {
  LOGIN_AGAIN_MESSAGE,
  cameraToForm,
  editCameraSchemaFor,
  loginNeededAgain,
  toUpdateRequest,
} from './schemas';

const camera = (hasCredentials: boolean): Camera =>
  ({
    id: 'cam-1',
    name: 'Lobby Entrance',
    siteId: 'site-1',
    description: null,
    location: null,
    type: 'IP_CAMERA',
    status: 'ONLINE',
    connection: { host: '192.168.10.21', port: 554, transport: 'TCP', hasCredentials },
  }) as Camera;

const problems = (target: Camera, changes: Partial<ReturnType<typeof cameraToForm>>) => {
  const result = editCameraSchemaFor(target).safeParse({ ...cameraToForm(target), ...changes });
  return result.success
    ? {}
    : Object.fromEntries(result.error.issues.map((issue) => [issue.path.join('.'), issue.message]));
};

describe('editing a camera: the stored login never follows the camera to another host', () => {
  it('asks for the login again only when the host of a camera with a stored login changes', () => {
    const withLogin = camera(true);
    expect(loginNeededAgain({ host: '192.168.10.21' }, withLogin)).toBe(false);
    expect(loginNeededAgain({ host: ' 192.168.10.21 ' }, withLogin)).toBe(false);
    expect(loginNeededAgain({ host: '192.168.10.99' }, withLogin)).toBe(true);
    expect(loginNeededAgain({ host: '192.168.10.99' }, camera(false))).toBe(false);
    // Without `cameras:manage` the connection is not returned (and not editable).
    expect(loginNeededAgain({ host: '' }, { ...withLogin, connection: undefined } as Camera)).toBe(false);
  });

  it('blank secret fields mean "keep" — until the host changes', () => {
    const withLogin = camera(true);
    expect(problems(withLogin, { name: 'Lobby 2', port: '8554' })).toEqual({});
    expect(problems(withLogin, { host: '192.168.10.99' })).toEqual({
      username: LOGIN_AGAIN_MESSAGE,
      password: LOGIN_AGAIN_MESSAGE,
    });
    expect(problems(withLogin, { host: '192.168.10.99', password: 'new-pass' })).toEqual({
      username: LOGIN_AGAIN_MESSAGE,
    });
    expect(problems(withLogin, { host: '192.168.10.99', username: 'viewer', password: 'new-pass' })).toEqual(
      {},
    );
    // A camera without a stored login moves freely.
    expect(problems(camera(false), { host: '192.168.10.99' })).toEqual({});
  });

  it('sends the typed login together with the new host, and nothing that did not change', () => {
    const withLogin = camera(true);
    const form = cameraToForm(withLogin);
    expect(toUpdateRequest({ ...form, location: 'Dock 4' }, withLogin)).toEqual({ location: 'Dock 4' });
    expect(
      toUpdateRequest(
        { ...form, host: '192.168.10.99', username: 'viewer', password: 'new-pass' },
        withLogin,
      ),
    ).toEqual({ host: '192.168.10.99', username: 'viewer', password: 'new-pass' });
  });
});

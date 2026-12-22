import { act, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { CAMERA_IDS, cameras as cameraRows } from '@/mocks/db/seeds/cameras';
import { realtime } from '@/services/realtime';
import { renderApp, signInAs } from '@/test';
import type { Camera } from '@/types/api';
import { selectWallCameras } from './api';

const camera = (id: string, status: Camera['status'], canViewLive: boolean): Camera =>
  ({ id, name: id, status, canViewLive }) as Camera;

describe('selectWallCameras', () => {
  it('shows what the user may watch and nothing else', () => {
    const listed = [
      camera('a', 'ONLINE', true),
      camera('b', 'OFFLINE', true),
      camera('c', 'ONLINE', false), // readable (cameras:read) but not watchable
    ];
    expect(selectWallCameras(listed, new Set()).map((item) => item.id)).toEqual(['a', 'b']);
  });

  it('keeps a camera that was on the wall and has been disabled since', () => {
    const listed = [camera('a', 'ONLINE', true), camera('b', 'DISABLED', false)];
    expect(selectWallCameras(listed, new Set(['a', 'b'])).map((item) => item.id)).toEqual(['a', 'b']);
  });

  it('does not add a disabled camera that was never on the wall, nor one that lost access', () => {
    const listed = [
      camera('a', 'DISABLED', false), // disabled before this visit
      camera('b', 'ONLINE', false), // was watched, the assignment was removed
    ];
    expect(selectWallCameras(listed, new Set(['b']))).toEqual([]);
  });
});

describe('live monitoring wall', () => {
  // jsdom has no media playback; the player only needs `play()` to exist.
  beforeEach(() => {
    vi.spyOn(HTMLMediaElement.prototype, 'play').mockResolvedValue(undefined);
  });
  afterEach(() => vi.restoreAllMocks());

  const tile = (name: string) => screen.findByRole('group', { name });
  const disable = (id: string) => {
    cameraRows.update(id, { status: 'DISABLED' });
    act(() => realtime.emitLocal('camera.status_changed', { cameraId: id, status: 'DISABLED' }));
  };

  it('a camera disabled while it is being watched stays on the wall as "Camera disabled"', async () => {
    signInAs('operator');
    renderApp('/live-monitoring?layout=9');
    const reception = await tile('Reception Desk');
    expect(within(reception).queryByText('Camera disabled')).not.toBeInTheDocument();
    const watchable = Number.parseInt(screen.getByText(/cameras you can watch/).textContent, 10);
    expect(watchable).toBeGreaterThan(1);

    // An administrator disables it elsewhere: the API now answers `canViewLive: false` for it.
    disable(CAMERA_IDS.reception);

    await waitFor(() => expect(within(reception).getByText('Camera disabled')).toBeInTheDocument());
    // After the list was read again the tile is still there, and the count says what is watchable.
    await screen.findByText(`${watchable - 1} cameras you can watch`);
    expect(screen.getByRole('group', { name: 'Reception Desk' })).toBeInTheDocument();
    expect(
      within(screen.getByRole('group', { name: 'Reception Desk' })).getByText('Camera disabled'),
    ).toBeVisible();
    expect(screen.getByRole('group', { name: 'Lobby Entrance' })).toBeInTheDocument();

    // Enabled again: it is watchable again, in the same place.
    cameraRows.update(CAMERA_IDS.reception, { status: 'ONLINE' });
    act(() =>
      realtime.emitLocal('camera.status_changed', { cameraId: CAMERA_IDS.reception, status: 'ONLINE' }),
    );
    await screen.findByText(`${watchable} cameras you can watch`);
    expect(
      within(screen.getByRole('group', { name: 'Reception Desk' })).queryByText('Camera disabled'),
    ).not.toBeInTheDocument();
  });

  it('a camera that was already disabled is not put on the wall', async () => {
    cameraRows.update(CAMERA_IDS.reception, { status: 'DISABLED' });
    signInAs('operator');
    renderApp('/live-monitoring?layout=9');
    await tile('Lobby Entrance');
    expect(screen.queryByRole('group', { name: 'Reception Desk' })).not.toBeInTheDocument();
  });
});

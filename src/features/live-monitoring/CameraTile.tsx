import { useEffect, useRef, useState } from 'react';
import { Expand, Maximize2, Shrink, X } from 'lucide-react';
import { IconButton } from '@/components/ui';
import { CameraStatusBadge, LastHealthCheck } from '@/features/cameras/status';
import { cn } from '@/lib/cn';
import type { Camera } from '@/types/api';
import { WhepPlayer } from './player/WhepPlayer';
import { useInView } from './visibility';

export interface CameraTileProps {
  camera: Camera;
  /** Page-level permission to play (tab visible, no other tile focused). */
  playing: boolean;
  /** Shown as the focused view: fills the window, video uncropped. */
  focused: boolean;
  onFocusChange: (focused: boolean) => void;
}

/**
 * One camera in the monitoring grid. Name, site, status and last health check stay visible at
 * every size and in the focused / full-screen view. The stream only runs while the tile is
 * actually on screen.
 *
 * The focused view is this same element enlarged (not a second player), so focusing a camera
 * does not interrupt or restart its stream.
 */
export function CameraTile({ camera, playing, focused, onFocusChange }: CameraTileProps) {
  const container = useRef<HTMLDivElement>(null);
  const focusButton = useRef<HTMLButtonElement>(null);
  const closeButton = useRef<HTMLButtonElement>(null);
  const wasFocused = useRef(false);
  const inView = useInView(container);
  const [fullscreen, setFullscreen] = useState(false);
  const canFullscreen = typeof document !== 'undefined' && document.fullscreenEnabled === true;

  useEffect(() => {
    const onChange = () => setFullscreen(document.fullscreenElement === container.current);
    document.addEventListener('fullscreenchange', onChange);
    return () => document.removeEventListener('fullscreenchange', onChange);
  }, []);

  // Move keyboard focus with the view, and keep the page behind from scrolling.
  useEffect(() => {
    if (focused) {
      closeButton.current?.focus();
      const root = document.documentElement;
      const previous = root.style.overflow;
      root.style.overflow = 'hidden';
      wasFocused.current = true;
      return () => {
        root.style.overflow = previous;
      };
    }
    if (wasFocused.current) {
      wasFocused.current = false;
      focusButton.current?.focus();
    }
  }, [focused]);

  const exitFullscreen = () => {
    if (document.fullscreenElement) void document.exitFullscreen().catch(() => undefined);
  };
  const closeFocus = () => {
    exitFullscreen();
    onFocusChange(false);
  };
  const toggleFullscreen = () => {
    if (document.fullscreenElement) exitFullscreen();
    else void container.current?.requestFullscreen().catch(() => undefined);
  };

  return (
    <div
      ref={container}
      role={focused ? 'dialog' : 'group'}
      aria-modal={focused || undefined}
      aria-label={focused ? `${camera.name} — focused view` : camera.name}
      data-camera-id={camera.id}
      onKeyDown={(event) => {
        // In browser full screen, Escape leaves full screen first (handled by the browser).
        if (focused && event.key === 'Escape' && !document.fullscreenElement) {
          event.stopPropagation();
          closeFocus();
        }
      }}
      className={cn(
        'flex min-w-0 flex-col overflow-hidden bg-surface',
        focused ? 'fixed inset-0 z-40' : 'rounded-card border border-border shadow-card',
      )}
    >
      <div className="flex items-start justify-between gap-2 px-3 py-2">
        <div className="min-w-0">
          <h2 className="truncate text-sm font-semibold text-text">{camera.name}</h2>
          <p className="truncate text-xs text-muted">
            {camera.site.name}
            {camera.location ? ` · ${camera.location}` : ''}
          </p>
        </div>
        <div className="flex shrink-0 items-center gap-1">
          <CameraStatusBadge status={camera.status} />
          {focused ? (
            <>
              {canFullscreen && (
                <IconButton
                  label={fullscreen ? 'Exit full screen' : 'Full screen'}
                  icon={fullscreen ? <Shrink /> : <Expand />}
                  size="sm"
                  tooltip={false}
                  onClick={toggleFullscreen}
                />
              )}
              <IconButton
                ref={closeButton}
                label="Close focused view"
                icon={<X />}
                size="sm"
                tooltip={false}
                onClick={closeFocus}
              />
            </>
          ) : (
            <IconButton
              ref={focusButton}
              label={`Focus on ${camera.name}`}
              icon={<Maximize2 />}
              size="sm"
              onClick={() => onFocusChange(true)}
            />
          )}
        </div>
      </div>

      <div className={cn('relative bg-black', focused ? 'min-h-0 flex-1' : 'aspect-video')}>
        <WhepPlayer
          cameraId={camera.id}
          cameraName={camera.name}
          active={playing && inView}
          cameraStatus={camera.status}
          fit={focused ? 'contain' : 'cover'}
        />
      </div>

      <div className="flex items-center justify-between gap-2 px-3 py-1.5">
        <LastHealthCheck camera={camera} className="truncate" />
      </div>
    </div>
  );
}

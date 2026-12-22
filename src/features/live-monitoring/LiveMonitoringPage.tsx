import { useId, useState } from 'react';
import { Grid2x2, Grid3x3, MonitorPlay, RectangleHorizontal } from 'lucide-react';
import { useSearchParams } from 'react-router';
import {
  Button,
  ButtonLink,
  Card,
  EmptyState,
  ErrorState,
  PageHeader,
  Pagination,
  Select,
  Skeleton,
} from '@/components/ui';
import { CameraPrivacyNotice } from '@/features/cameras/PrivacyNotice';
import { useSiteOptions } from '@/hooks/usePickerOptions';
import { cn } from '@/lib/cn';
import { usePermissions } from '@/state/auth';
import type { Camera } from '@/types/api';
import { selectWallCameras, useLiveCameras } from './api';
import { CameraTile } from './CameraTile';
import { usePageVisible } from './visibility';

/** Tiles per page. Paging — rather than one long wall — bounds how many streams run at once. */
const LAYOUTS = [
  { tiles: 1, label: '1', icon: <RectangleHorizontal />, grid: 'mx-auto max-w-5xl grid-cols-1' },
  { tiles: 4, label: '4', icon: <Grid2x2 />, grid: 'grid-cols-1 md:grid-cols-2' },
  { tiles: 9, label: '9', icon: <Grid3x3 />, grid: 'grid-cols-1 sm:grid-cols-2 xl:grid-cols-3' },
] as const;

const DEFAULT_TILES = 4;
const NO_CAMERAS: readonly Camera[] = [];

export function LiveMonitoringPage() {
  const { can } = usePermissions();
  const [searchParams, setSearchParams] = useSearchParams();
  const siteLabelId = useId();
  const layoutLabelId = useId();

  const layout =
    LAYOUTS.find((option) => String(option.tiles) === searchParams.get('layout')) ??
    LAYOUTS.find((option) => option.tiles === DEFAULT_TILES)!;
  const siteId = searchParams.get('siteId') ?? '';
  const requestedPage = Number.parseInt(searchParams.get('page') ?? '', 10);

  const query = useLiveCameras(siteId);
  const sites = useSiteOptions();
  const pageVisible = usePageVisible();
  const [focusedId, setFocusedId] = useState<string | null>(null);

  const setParams = (changes: Record<string, string | undefined>) => {
    setSearchParams(
      (previous) => {
        const next = new URLSearchParams(previous);
        for (const [name, value] of Object.entries(changes)) {
          if (value === undefined) next.delete(name);
          else next.set(name, value);
        }
        return next;
      },
      { replace: true },
    );
  };

  // Cameras that were watchable at some point of this visit (see `selectWallCameras`).
  const [watched, setWatched] = useState<ReadonlySet<string>>(() => new Set());
  const listed = query.data ?? NO_CAMERAS;
  const newlyWatchable = listed.filter((camera) => camera.canViewLive && !watched.has(camera.id));
  // Derived from the latest list while rendering: React re-renders at once with the new set.
  if (newlyWatchable.length > 0)
    setWatched(new Set([...watched, ...newlyWatchable.map((camera) => camera.id)]));

  const cameras = selectWallCameras(listed, watched);
  const watchable = cameras.filter((camera) => camera.canViewLive).length;
  const totalPages = Math.max(1, Math.ceil(cameras.length / layout.tiles));
  const page = Math.min(Number.isFinite(requestedPage) && requestedPage > 0 ? requestedPage : 1, totalPages);
  const onPage = cameras.slice((page - 1) * layout.tiles, page * layout.tiles);
  // A focused camera that is no longer on this page (paged away, access removed) is unfocused.
  const focused = focusedId !== null && onPage.some((camera) => camera.id === focusedId) ? focusedId : null;

  return (
    <>
      <PageHeader
        title="Live Monitoring"
        description="Live video from the cameras you are allowed to watch. A stream starts only when its camera is on screen and stops when you leave or hide this tab."
        actions={
          can('cameras:read') ? (
            <ButtonLink to="/cameras" variant="secondary">
              Camera list
            </ButtonLink>
          ) : undefined
        }
      />

      <CameraPrivacyNotice className="mb-5" />

      <Card className="mb-5 flex flex-col gap-3 p-4 md:flex-row md:flex-wrap md:items-end">
        <div className="flex min-w-0 flex-col gap-1 md:w-56">
          <span id={siteLabelId} className="text-xs font-medium text-muted">
            Site
          </span>
          <Select
            aria-labelledby={siteLabelId}
            value={siteId}
            onValueChange={(value) => setParams({ siteId: value || undefined, page: undefined })}
            options={[{ value: '', label: 'All sites' }, ...sites.options]}
          />
        </div>

        <div className="flex flex-col gap-1">
          <span id={layoutLabelId} className="text-xs font-medium text-muted">
            Tiles per page
          </span>
          <div
            role="group"
            aria-labelledby={layoutLabelId}
            className="inline-flex h-10 w-fit overflow-hidden rounded-control border border-border-control"
          >
            {LAYOUTS.map((option) => {
              const selected = option.tiles === layout.tiles;
              return (
                <button
                  key={option.tiles}
                  type="button"
                  aria-pressed={selected}
                  aria-label={`${option.tiles} ${option.tiles === 1 ? 'tile' : 'tiles'} per page`}
                  onClick={() =>
                    setParams({
                      layout: option.tiles === DEFAULT_TILES ? undefined : String(option.tiles),
                      page: undefined,
                    })
                  }
                  className={cn(
                    'inline-flex items-center gap-1.5 border-r border-border-control px-3 text-sm font-medium last:border-r-0 [&>svg]:size-4',
                    selected ? 'bg-primary text-on-primary' : 'bg-surface text-text hover:bg-surface-muted',
                  )}
                >
                  {option.icon}
                  {option.label}
                </button>
              );
            })}
          </div>
        </div>

        {query.data && (
          <p className="text-sm text-muted md:ml-auto" aria-live="polite">
            {watchable === 1 ? '1 camera' : `${watchable} cameras`} you can watch
            {siteId ? ' at this site' : ''}
          </p>
        )}
      </Card>

      {query.isPending ? (
        <div className={cn('grid gap-4', layout.grid)} role="status">
          <span className="sr-only">Loading cameras</span>
          {Array.from({ length: Math.min(layout.tiles, 4) }, (_, index) => (
            <Card key={index} className="overflow-hidden">
              <Skeleton className="m-3 h-4 w-40" />
              <Skeleton className="aspect-video rounded-none" />
              <Skeleton className="m-3 h-3 w-32" />
            </Card>
          ))}
        </div>
      ) : query.isError ? (
        <Card>
          <ErrorState error={query.error} onRetry={() => void query.refetch()} />
        </Card>
      ) : cameras.length === 0 ? (
        <Card>
          <EmptyState
            icon={<MonitorPlay />}
            title={siteId ? 'No cameras to watch at this site' : 'No cameras to watch'}
            description={
              siteId
                ? 'You have no live-view access to cameras at this site. Choose another site or show all sites.'
                : 'No cameras are assigned to you for live viewing yet. Ask an administrator to assign the cameras you need.'
            }
            action={
              siteId ? (
                <Button variant="secondary" size="sm" onClick={() => setParams({ siteId: undefined })}>
                  Show all sites
                </Button>
              ) : undefined
            }
          />
        </Card>
      ) : (
        <>
          <ul aria-label="Cameras" className={cn('grid gap-4', layout.grid)}>
            {onPage.map((camera) => (
              <li key={camera.id} className="min-w-0">
                <CameraTile
                  camera={camera}
                  playing={pageVisible && (focused === null || focused === camera.id)}
                  focused={focused === camera.id}
                  onFocusChange={(next) => setFocusedId(next ? camera.id : null)}
                />
              </li>
            ))}
          </ul>
          <Card className="mt-5">
            <Pagination
              label="Cameras"
              className="border-t-0"
              meta={{ page, pageSize: layout.tiles, total: cameras.length, totalPages }}
              onPageChange={(next) => setParams({ page: next > 1 ? String(next) : undefined })}
            />
          </Card>
        </>
      )}
    </>
  );
}

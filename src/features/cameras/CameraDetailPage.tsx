import { useMemo, useState } from 'react';
import { ChevronDown, Pencil, PlugZap, Power, PowerOff, Square, Trash2, Video } from 'lucide-react';
import { useNavigate, useParams } from 'react-router';
import {
  Button,
  Card,
  CardBody,
  CardHeader,
  ConfirmDialog,
  DataTable,
  DescriptionItem,
  DescriptionList,
  DropdownMenu,
  DropdownMenuItem,
  EmptyState,
  EntityStatusBadge,
  ErrorState,
  LoadingSkeleton,
  PageHeader,
  StatusBadge,
  type Column,
} from '@/components/ui';
import { WhepPlayer } from '@/features/live-monitoring/player/WhepPlayer';
import { useApiMutation } from '@/hooks/useApiMutation';
import { NotFoundPage } from '@/routes/pages/NotFoundPage';
import { getErrorMessage, isApiError } from '@/services/api';
import { qk } from '@/services/query/queryKeys';
import { useOrgTime, usePermissions } from '@/state/auth';
import type { Camera, CameraHealthCheck } from '@/types/api';
import { camerasApi, useCamera, useCameraHealth } from './api';
import { CameraAssignmentsCard } from './CameraAssignments';
import { CameraFormDrawer } from './CameraFormDrawer';
import { ConnectionTestResultPanel, useConnectionTest } from './ConnectionTest';
import { CameraPrivacyNotice } from './PrivacyNotice';
import {
  CAMERA_STATUS_HELP,
  CAMERA_TYPE_LABELS,
  CameraStatusBadge,
  LastHealthCheck,
  connectionTestCopy,
} from './status';

const SOURCE_LABELS: Record<CameraHealthCheck['source'], string> = {
  SCHEDULED: 'Scheduled check',
  MANUAL_TEST: 'Manual test',
  GATEWAY: 'Streaming gateway',
};

function HealthCard({ camera }: { camera: Camera }) {
  const orgTime = useOrgTime();
  const health = useCameraHealth(camera.id);

  const columns = useMemo<Column<CameraHealthCheck>[]>(
    () => [
      {
        id: 'checkedAt',
        header: 'Checked',
        rowHeader: true,
        cell: (check) => <span className="font-normal">{orgTime.dateTime(check.checkedAt)}</span>,
      },
      { id: 'status', header: 'Result', cell: (check) => <EntityStatusBadge status={check.status} /> },
      {
        id: 'details',
        header: 'Details',
        cell: (check) =>
          check.details ? (
            <span>
              {connectionTestCopy(check.details.code).title}
              {check.details.latencyMs !== undefined && (
                <span className="text-xs text-muted"> · {check.details.latencyMs} ms</span>
              )}
            </span>
          ) : (
            <span className="text-muted">—</span>
          ),
      },
      {
        id: 'source',
        header: 'Source',
        className: 'hidden sm:table-cell',
        cell: (check) => SOURCE_LABELS[check.source] ?? check.source,
      },
    ],
    [orgTime],
  );

  // The health endpoint is the freshest view of the status; fall back to the camera record.
  const current = health.data ?? camera;

  return (
    <Card>
      <CardHeader title="Health" description="Current status and the most recent health checks (up to 20)." />
      <CardBody className="border-b border-border">
        <DescriptionList className="sm:grid-cols-3">
          <DescriptionItem label="Current status">
            <CameraStatusBadge status={current.status} />
            <p className="mt-1 text-xs text-muted">{CAMERA_STATUS_HELP[current.status]}</p>
          </DescriptionItem>
          <DescriptionItem label="Last health check">
            <LastHealthCheck camera={current} prefix={null} className="text-sm" />
          </DescriptionItem>
          <DescriptionItem label="Last seen online">
            {current.lastOnlineAt ? orgTime.dateTime(current.lastOnlineAt) : 'Never'}
          </DescriptionItem>
        </DescriptionList>
      </CardBody>
      <DataTable
        caption="Recent health checks"
        columns={columns}
        rows={health.data?.recent}
        rowKey={(check) => check.id}
        isLoading={health.isPending}
        isFetching={health.isFetching && !health.isPending}
        error={health.error}
        onRetry={() => void health.refetch()}
        skeletonRows={3}
        empty={
          <EmptyState
            compact
            title="No health checks yet"
            description="Checks appear here once the camera has been tested or the scheduled check has run."
          />
        }
      />
    </Card>
  );
}

function LivePreviewCard({ camera }: { camera: Camera }) {
  const [watching, setWatching] = useState(false);
  return (
    <Card>
      <CardHeader
        title="Live view"
        description="Starts only when you ask for it. Every viewing is logged."
        action={
          watching ? (
            <Button variant="secondary" size="sm" leftIcon={<Square />} onClick={() => setWatching(false)}>
              Stop live view
            </Button>
          ) : (
            <Button variant="secondary" size="sm" leftIcon={<Video />} onClick={() => setWatching(true)}>
              Start live view
            </Button>
          )
        }
      />
      {watching && (
        <div className="relative aspect-video overflow-hidden rounded-b-card bg-black">
          <WhepPlayer
            cameraId={camera.id}
            cameraName={camera.name}
            active
            cameraStatus={camera.status}
            fit="contain"
          />
        </div>
      )}
    </Card>
  );
}

export function CameraDetailPage() {
  const { cameraId } = useParams();
  const navigate = useNavigate();
  const { can } = usePermissions();
  const orgTime = useOrgTime();
  const query = useCamera(cameraId);

  const [editOpen, setEditOpen] = useState(false);
  const [confirm, setConfirm] = useState<'disable' | 'delete' | null>(null);
  const [confirmError, setConfirmError] = useState<string | null>(null);
  const test = useConnectionTest(cameraId ?? '');

  const setStatus = useApiMutation({
    mutationFn: (status: 'DISABLED' | 'PENDING') => camerasApi.update(cameraId ?? '', { status }),
    successMessage: (saved, status) =>
      status === 'DISABLED' ? `${saved.name} disabled` : `${saved.name} enabled`,
    errorMessage: false,
    invalidate: [qk.cameras.all, qk.dashboard.all],
    onSuccess: () => setConfirm(null),
    onError: (error) => setConfirmError(getErrorMessage(error)),
  });

  const remove = useApiMutation({
    mutationFn: () => camerasApi.remove(cameraId ?? ''),
    successMessage: 'Camera deleted',
    errorMessage: false,
    onSuccess: () => {
      setConfirm(null);
      void navigate('/cameras');
    },
    onError: (error) => setConfirmError(getErrorMessage(error)),
    invalidate: [qk.cameras.lists(), qk.cameras.custom('live'), qk.dashboard.all],
  });

  if (query.isPending) {
    return (
      <>
        <PageHeader title="Camera" back={{ to: '/cameras', label: 'Cameras' }} />
        <Card className="p-5">
          <LoadingSkeleton lines={6} label="Loading camera" />
        </Card>
      </>
    );
  }

  if (query.isError) {
    if (isApiError(query.error) && query.error.is('NOT_FOUND')) {
      return (
        <NotFoundPage
          title="Camera not found"
          description="This camera does not exist or is outside the cameras you are allowed to see."
          backTo="/cameras"
          backLabel="Back to cameras"
        />
      );
    }
    return (
      <>
        <PageHeader title="Camera" back={{ to: '/cameras', label: 'Cameras' }} />
        <Card>
          <ErrorState error={query.error} onRetry={() => void query.refetch()} />
        </Card>
      </>
    );
  }

  const camera = query.data;
  // Both the role permission and the per-camera flag must allow managing.
  const canManage = can('cameras:manage') && camera.canManage;
  const canViewLive = can('cameras:view_live') && camera.canViewLive;
  const disabled = camera.status === 'DISABLED';
  const openConfirm = (kind: 'disable' | 'delete') => {
    setConfirmError(null);
    setConfirm(kind);
  };

  return (
    <>
      <PageHeader
        title={camera.name}
        documentTitle={camera.name}
        back={{ to: '/cameras', label: 'Cameras' }}
        meta={<CameraStatusBadge status={camera.status} />}
        description={[camera.site.name, camera.location].filter(Boolean).join(' · ')}
        actions={
          canManage ? (
            <>
              <Button
                variant="secondary"
                leftIcon={<PlugZap />}
                loading={test.isPending}
                onClick={() => test.mutate()}
              >
                Test connection
              </Button>
              <Button variant="secondary" leftIcon={<Pencil />} onClick={() => setEditOpen(true)}>
                Edit
              </Button>
              <DropdownMenu
                trigger={
                  <Button variant="secondary" rightIcon={<ChevronDown />}>
                    More
                  </Button>
                }
              >
                {disabled ? (
                  <DropdownMenuItem
                    icon={<Power />}
                    disabled={setStatus.isPending}
                    onSelect={() => setStatus.mutate('PENDING')}
                  >
                    Enable camera
                  </DropdownMenuItem>
                ) : (
                  <DropdownMenuItem icon={<PowerOff />} onSelect={() => openConfirm('disable')}>
                    Disable camera
                  </DropdownMenuItem>
                )}
                <DropdownMenuItem icon={<Trash2 />} tone="danger" onSelect={() => openConfirm('delete')}>
                  Delete camera
                </DropdownMenuItem>
              </DropdownMenu>
            </>
          ) : undefined
        }
      />

      <CameraPrivacyNotice className="mb-5" />

      {canManage && !test.isIdle && (
        <section aria-label="Connection test" className="mb-5">
          <ConnectionTestResultPanel test={test} />
        </section>
      )}

      <div className="grid grid-cols-1 gap-5 lg:grid-cols-2">
        <Card>
          <CardHeader title="Details" />
          <CardBody>
            <DescriptionList>
              <DescriptionItem label="Site">{camera.site.name}</DescriptionItem>
              <DescriptionItem label="Location">{camera.location ?? '—'}</DescriptionItem>
              <DescriptionItem label="Type">{CAMERA_TYPE_LABELS[camera.type]}</DescriptionItem>
              <DescriptionItem label="Protocol">RTSP</DescriptionItem>
              <DescriptionItem label="Registered">{orgTime.dateTime(camera.createdAt)}</DescriptionItem>
              <DescriptionItem label="Record updated">{orgTime.dateTime(camera.updatedAt)}</DescriptionItem>
            </DescriptionList>
            <div className="mt-4">
              <p className="text-xs font-medium text-muted">Description</p>
              <p className="mt-0.5 text-sm break-words whitespace-pre-line text-text">
                {camera.description ?? '—'}
              </p>
            </div>
          </CardBody>
        </Card>

        {camera.connection ? (
          <Card>
            <CardHeader
              title="Connection"
              description="How the streaming gateway reaches the camera. Secrets are stored on the server and never shown."
            />
            <CardBody>
              <DescriptionList>
                <DescriptionItem label="Host">
                  <span className="font-mono text-xs">{camera.connection.host}</span>
                </DescriptionItem>
                <DescriptionItem label="Port">
                  <span className="font-mono text-xs">{camera.connection.port}</span>
                </DescriptionItem>
                <DescriptionItem label="Transport">RTSP over {camera.connection.transport}</DescriptionItem>
                <DescriptionItem label="Credentials">
                  {camera.connection.hasCredentials ? (
                    <StatusBadge tone="success">Stored</StatusBadge>
                  ) : (
                    <StatusBadge tone="neutral">None stored</StatusBadge>
                  )}
                </DescriptionItem>
                <DescriptionItem label="RTSP path">
                  <span className="text-muted">Not shown</span>
                </DescriptionItem>
              </DescriptionList>
            </CardBody>
          </Card>
        ) : (
          canViewLive && <LivePreviewCard camera={camera} />
        )}

        <div className="lg:col-span-2">
          <HealthCard camera={camera} />
        </div>

        {camera.connection && canViewLive && (
          <div className="lg:col-span-2">
            <LivePreviewCard camera={camera} />
          </div>
        )}

        {canManage && (
          <div className="lg:col-span-2">
            <CameraAssignmentsCard camera={camera} />
          </div>
        )}
      </div>

      {canManage && (
        <>
          <CameraFormDrawer open={editOpen} onOpenChange={setEditOpen} camera={camera} />
          <ConfirmDialog
            open={confirm === 'disable'}
            onOpenChange={(open) => !open && setConfirm(null)}
            title="Disable camera"
            description={`${camera.name} will stop being available for live viewing and anyone watching it now is disconnected. You can enable it again later.`}
            confirmLabel="Disable camera"
            tone="danger"
            loading={setStatus.isPending}
            error={confirmError}
            onConfirm={() => setStatus.mutate('DISABLED')}
          />
          <ConfirmDialog
            open={confirm === 'delete'}
            onOpenChange={(open) => !open && setConfirm(null)}
            title="Delete camera"
            description={`${camera.name} will be removed, its viewers disconnected and its stored credentials discarded. This cannot be undone.`}
            confirmLabel="Delete camera"
            tone="danger"
            loading={remove.isPending}
            error={confirmError}
            onConfirm={() => remove.mutate()}
          />
        </>
      )}
    </>
  );
}

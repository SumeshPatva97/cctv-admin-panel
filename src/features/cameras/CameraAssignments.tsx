import { useMemo, useState } from 'react';
import { UserPlus, Users } from 'lucide-react';
import {
  Button,
  Card,
  CardBody,
  CardHeader,
  Checkbox,
  EmptyState,
  ErrorState,
  FormError,
  Input,
  LoadingSkeleton,
  Modal,
} from '@/components/ui';
import { useApiMutation } from '@/hooks/useApiMutation';
import { useUserOptions } from '@/hooks/usePickerOptions';
import { getErrorMessage } from '@/services/api';
import { qk } from '@/services/query/queryKeys';
import { usePermissions } from '@/state/auth';
import type { Camera, CameraAssignment } from '@/types/api';
import { camerasApi, useCameraAssignments } from './api';

interface Candidate {
  userId: string;
  fullName: string;
  email: string;
  disabled: boolean;
}

function AssignmentsEditor({
  camera,
  current,
  onClose,
}: {
  camera: Camera;
  current: CameraAssignment[];
  onClose: () => void;
}) {
  const users = useUserOptions();
  const [selected, setSelected] = useState(() => new Set(current.map((assignment) => assignment.userId)));
  const [search, setSearch] = useState('');
  const [error, setError] = useState<string | null>(null);

  // Everyone who can be picked, plus anyone already assigned who is not in the first page of
  // users (so an existing assignment can always be seen and removed).
  const candidates = useMemo<Candidate[]>(() => {
    const list: Candidate[] = users.items.map((user) => ({
      userId: user.id,
      fullName: user.fullName,
      email: user.email,
      disabled: user.status === 'DISABLED',
    }));
    const known = new Set(list.map((candidate) => candidate.userId));
    for (const assignment of current) {
      if (!known.has(assignment.userId)) list.push({ ...assignment, disabled: false });
    }
    return list.sort((a, b) => a.fullName.localeCompare(b.fullName));
  }, [users.items, current]);

  const needle = search.trim().toLowerCase();
  const shown = needle
    ? candidates.filter(
        (candidate) =>
          candidate.fullName.toLowerCase().includes(needle) || candidate.email.toLowerCase().includes(needle),
      )
    : candidates;

  const save = useApiMutation({
    mutationFn: () => camerasApi.setAssignments(camera.id, { userIds: [...selected] }),
    successMessage: `Assignments for ${camera.name} updated`,
    errorMessage: false,
    invalidate: [qk.cameras.all],
    onSuccess: onClose,
    onError: (failure) => setError(getErrorMessage(failure)),
  });

  const toggle = (userId: string, checked: boolean) => {
    setSelected((previous) => {
      const next = new Set(previous);
      if (checked) next.add(userId);
      else next.delete(userId);
      return next;
    });
  };

  return (
    <Modal
      open
      onOpenChange={(open) => {
        if (!open) onClose();
      }}
      dismissible={!save.isPending}
      title="Edit camera assignments"
      description={`Choose the users who may see ${camera.name} in addition to those whose role already covers its site. Removing a user ends any live view they have open.`}
      footer={
        <>
          <Button variant="secondary" onClick={onClose} disabled={save.isPending}>
            Cancel
          </Button>
          <Button
            loading={save.isPending}
            disabled={users.isLoading}
            onClick={() => {
              setError(null);
              save.mutate();
            }}
          >
            Save assignments
          </Button>
        </>
      }
    >
      <div className="flex flex-col gap-3">
        <FormError>{error}</FormError>
        <Input
          type="search"
          aria-label="Search users"
          placeholder="Search by name or email"
          autoComplete="off"
          value={search}
          onChange={(event) => setSearch(event.target.value)}
        />
        {users.isLoading ? (
          <LoadingSkeleton lines={4} label="Loading users" />
        ) : users.error ? (
          <ErrorState compact error={users.error} title="Could not load users" />
        ) : shown.length === 0 ? (
          <p className="py-4 text-center text-sm text-muted">No users match this search.</p>
        ) : (
          <fieldset className="min-w-0">
            <legend className="mb-2 text-xs font-medium text-muted">
              {selected.size === 1 ? '1 user selected' : `${selected.size} users selected`}
            </legend>
            <ul className="flex max-h-72 flex-col gap-2 overflow-y-auto pr-1">
              {shown.map((candidate) => (
                <li key={candidate.userId}>
                  <Checkbox
                    label={candidate.disabled ? `${candidate.fullName} (disabled)` : candidate.fullName}
                    description={candidate.email}
                    checked={selected.has(candidate.userId)}
                    onChange={(event) => toggle(candidate.userId, event.target.checked)}
                  />
                </li>
              ))}
            </ul>
          </fieldset>
        )}
      </div>
    </Modal>
  );
}

/**
 * Explicit camera assignments (`cameras:manage`). Picking users needs the user list, which
 * requires `users:read`; without it the current assignments are shown read-only.
 */
export function CameraAssignmentsCard({ camera }: { camera: Camera }) {
  const { can } = usePermissions();
  const assignments = useCameraAssignments(camera.id);
  const [editing, setEditing] = useState(false);
  const canPickUsers = can('users:read');

  return (
    <Card>
      <CardHeader
        title="Assigned users"
        description="People who can see this camera because it was assigned to them, whatever their site."
        action={
          canPickUsers && assignments.data ? (
            <Button variant="secondary" size="sm" leftIcon={<UserPlus />} onClick={() => setEditing(true)}>
              Edit assignments
            </Button>
          ) : undefined
        }
      />
      <CardBody>
        {assignments.isPending ? (
          <LoadingSkeleton lines={2} label="Loading assignments" />
        ) : assignments.isError ? (
          <ErrorState compact error={assignments.error} onRetry={() => void assignments.refetch()} />
        ) : assignments.data.length === 0 ? (
          <EmptyState
            compact
            icon={<Users />}
            title="No explicit assignments"
            description="Only users whose role covers this camera's site (or the whole organization) can see it."
          />
        ) : (
          <ul aria-label="Assigned users" className="divide-y divide-border">
            {assignments.data.map((assignment) => (
              <li key={assignment.userId} className="flex flex-col py-2 first:pt-0 last:pb-0">
                <span className="text-sm font-medium text-text">{assignment.fullName}</span>
                <span className="text-xs text-muted">{assignment.email}</span>
              </li>
            ))}
          </ul>
        )}
        {!canPickUsers && (
          <p className="mt-3 text-xs text-muted">
            Changing assignments needs permission to view users. Ask an administrator with access to Users
            &amp; Roles.
          </p>
        )}
      </CardBody>

      {editing && assignments.data && (
        <AssignmentsEditor camera={camera} current={assignments.data} onClose={() => setEditing(false)} />
      )}
    </Card>
  );
}

import { useEffect, useId } from 'react';
import { zodResolver } from '@hookform/resolvers/zod';
import { Controller, useForm, useWatch } from 'react-hook-form';
import { Button, Drawer, FormError, FormField, Input, Select, Textarea } from '@/components/ui';
import { useApiMutation } from '@/hooks/useApiMutation';
import { useSiteOptions } from '@/hooks/usePickerOptions';
import { isApiError } from '@/services/api';
import { qk } from '@/services/query/queryKeys';
import type { Camera } from '@/types/api';
import { camerasApi } from './api';
import {
  EMPTY_CAMERA_FORM,
  cameraToForm,
  createCameraSchema,
  editCameraDetailsSchema,
  editCameraSchemaFor,
  loginNeededAgain,
  toCreateRequest,
  toUpdateRequest,
  type CameraFormValues,
} from './schemas';
import { CAMERA_TYPE_LABELS } from './status';

export interface CameraFormDrawerProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  /** Edit this camera; omit to register a new one. */
  camera?: Camera;
  onSaved?: (camera: Camera) => void;
}

const TYPE_OPTIONS = [
  { value: 'IP_CAMERA', label: CAMERA_TYPE_LABELS.IP_CAMERA },
  { value: 'NVR_CHANNEL', label: CAMERA_TYPE_LABELS.NVR_CHANNEL },
];

const TRANSPORT_OPTIONS = [
  { value: 'TCP', label: 'TCP', description: 'Recommended' },
  { value: 'UDP', label: 'UDP' },
];

export function CameraFormDrawer({ open, onOpenChange, camera, onSaved }: CameraFormDrawerProps) {
  const formId = useId();
  const editing = Boolean(camera);
  // The connection is only returned (and only editable) with `cameras:manage` on this camera.
  const showConnection = !camera || Boolean(camera.connection);
  const hasCredentials = camera?.connection?.hasCredentials ?? false;

  const form = useForm<CameraFormValues>({
    resolver: zodResolver(
      !camera
        ? createCameraSchema
        : camera.connection
          ? editCameraSchemaFor(camera)
          : editCameraDetailsSchema,
    ),
    defaultValues: camera ? cameraToForm(camera) : EMPTY_CAMERA_FORM,
  });
  const { reset } = form;

  // Start from fresh values every time the drawer opens — in particular the password field
  // is always empty again, whatever was typed before.
  useEffect(() => {
    if (open) reset(camera ? cameraToForm(camera) : EMPTY_CAMERA_FORM);
  }, [open, camera, reset]);

  const sites = useSiteOptions({ enabled: open });

  const save = useApiMutation({
    mutationFn: (values: CameraFormValues) =>
      camera
        ? camerasApi.update(camera.id, toUpdateRequest(values, camera))
        : camerasApi.create(toCreateRequest(values)),
    successMessage: (saved) => (editing ? `${saved.name} updated` : `${saved.name} registered`),
    invalidate: [qk.cameras.all, qk.dashboard.all],
    form,
    onSuccess: (saved) => {
      // Do not keep the typed secret in memory once it has been sent.
      reset(cameraToForm(saved));
      onOpenChange(false);
      onSaved?.(saved);
    },
    onError: (error) => {
      // `422` names the offending field too (unknown site, camera address not allowed).
      if (!isApiError(error) || !error.is('UNPROCESSABLE')) return;
      for (const [path, message] of Object.entries(error.fieldErrors())) {
        if (path in EMPTY_CAMERA_FORM) {
          form.setError(path as keyof CameraFormValues, { type: 'server', message });
        }
      }
    },
  });

  const errors = form.formState.errors;
  // Pointing the camera at another host: the stored login stays behind and must be typed again.
  const host = useWatch({ control: form.control, name: 'host' });
  const loginAgain = camera ? loginNeededAgain({ host }, camera) : false;

  return (
    <Drawer
      open={open}
      onOpenChange={onOpenChange}
      dismissible={!save.isPending}
      size="lg"
      title={editing ? 'Edit camera' : 'Register camera'}
      description={
        editing
          ? 'Update the camera record. Stored credentials are never shown; leave the secret fields blank to keep them.'
          : 'Add an RTSP camera or NVR channel. It starts as Pending until the streaming gateway has set it up.'
      }
      footer={
        <>
          <Button variant="secondary" onClick={() => onOpenChange(false)} disabled={save.isPending}>
            Cancel
          </Button>
          <Button type="submit" form={formId} loading={save.isPending}>
            {editing ? 'Save changes' : 'Register camera'}
          </Button>
        </>
      }
    >
      <form
        id={formId}
        noValidate
        autoComplete="off"
        className="flex flex-col gap-4"
        onSubmit={(event) => void form.handleSubmit((values) => save.mutate(values))(event)}
      >
        <FormError>{errors.root?.server?.message}</FormError>

        <FormField label="Name" error={errors.name?.message} required>
          <Input autoComplete="off" {...form.register('name')} />
        </FormField>

        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
          <FormField label="Site" error={errors.siteId?.message} required>
            <Controller
              control={form.control}
              name="siteId"
              render={({ field }) => (
                <Select
                  value={field.value}
                  onValueChange={field.onChange}
                  onBlur={field.onBlur}
                  options={sites.options}
                  placeholder="Choose a site"
                  disabled={sites.isLoading}
                />
              )}
            />
          </FormField>
          <FormField label="Type" error={errors.type?.message}>
            <Controller
              control={form.control}
              name="type"
              render={({ field }) => (
                <Select
                  value={field.value}
                  onValueChange={field.onChange}
                  onBlur={field.onBlur}
                  options={TYPE_OPTIONS}
                />
              )}
            />
          </FormField>
        </div>

        <FormField
          label="Location"
          description="Where the camera is mounted, e.g. “Ground floor, main doors”."
          error={errors.location?.message}
        >
          <Input autoComplete="off" {...form.register('location')} />
        </FormField>

        <FormField
          label="Description"
          description="What the camera covers and why. Shown to everyone who can see the camera."
          error={errors.description?.message}
        >
          <Textarea rows={3} {...form.register('description')} />
        </FormField>

        {showConnection ? (
          <fieldset className="flex min-w-0 flex-col gap-4 rounded-card border border-border p-4">
            <legend className="px-1 text-sm font-semibold text-text">Connection</legend>
            <p className="-mt-2 text-xs text-muted">
              The server builds the RTSP address from these parts. The camera must be on a network the
              streaming gateway is allowed to reach.
            </p>

            <div className="grid grid-cols-1 gap-4 sm:grid-cols-[minmax(0,1fr)_7rem]">
              <FormField
                label="Host"
                description="Host name or IP address only, e.g. 10.20.0.15."
                error={errors.host?.message}
                required
              >
                <Input
                  autoComplete="off"
                  autoCapitalize="none"
                  spellCheck={false}
                  inputMode="url"
                  {...form.register('host')}
                />
              </FormField>
              <FormField label="Port" error={errors.port?.message}>
                <Input autoComplete="off" inputMode="numeric" {...form.register('port')} />
              </FormField>
            </div>

            <div className="grid grid-cols-1 gap-4 sm:grid-cols-[minmax(0,1fr)_7rem]">
              <FormField
                label="RTSP path"
                description={
                  editing
                    ? 'Not shown for security. Leave blank to keep the current path.'
                    : 'The stream path on the device, e.g. /Streaming/Channels/101.'
                }
                error={errors.rtspPath?.message}
                required={!editing}
              >
                <Input
                  autoComplete="off"
                  autoCapitalize="none"
                  spellCheck={false}
                  placeholder={editing ? 'Unchanged' : '/Streaming/Channels/101'}
                  {...form.register('rtspPath')}
                />
              </FormField>
              <FormField label="Transport" error={errors.transport?.message}>
                <Controller
                  control={form.control}
                  name="transport"
                  render={({ field }) => (
                    <Select
                      value={field.value}
                      onValueChange={field.onChange}
                      onBlur={field.onBlur}
                      options={TRANSPORT_OPTIONS}
                    />
                  )}
                />
              </FormField>
            </div>

            <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
              <FormField
                label="Username"
                description={
                  loginAgain
                    ? 'Needed again because the host changed.'
                    : editing
                      ? hasCredentials
                        ? 'Leave blank to keep the current username.'
                        : 'No credentials are stored for this camera.'
                      : 'Optional. Use a view-only account on the device.'
                }
                error={errors.username?.message}
                required={loginAgain}
              >
                <Input
                  autoComplete="off"
                  autoCapitalize="none"
                  spellCheck={false}
                  placeholder={editing && hasCredentials && !loginAgain ? 'Unchanged' : undefined}
                  {...form.register('username')}
                />
              </FormField>
              <FormField
                label="Password"
                description={
                  loginAgain
                    ? 'Needed again because the host changed. The stored password is never sent to a different address.'
                    : editing
                      ? hasCredentials
                        ? 'Leave blank to keep the current password.'
                        : 'Leave blank if the camera needs no password.'
                      : 'Stored encrypted on the server and never shown again.'
                }
                error={errors.password?.message}
                required={loginAgain}
              >
                <Input
                  type="password"
                  autoComplete="new-password"
                  placeholder={editing && hasCredentials && !loginAgain ? 'Unchanged' : undefined}
                  {...form.register('password')}
                />
              </FormField>
            </div>
          </fieldset>
        ) : (
          <p className="rounded-control bg-surface-muted px-3 py-2 text-sm text-muted">
            The connection settings of this camera are not available to your role.
          </p>
        )}
      </form>
    </Drawer>
  );
}

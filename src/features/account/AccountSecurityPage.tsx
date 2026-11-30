import { useState } from 'react';
import { zodResolver } from '@hookform/resolvers/zod';
import { Copy, ShieldAlert, ShieldCheck, ShieldOff } from 'lucide-react';
import { QRCodeSVG } from 'qrcode.react';
import { useForm } from 'react-hook-form';
import { z } from 'zod';
import {
  Button,
  Card,
  CardBody,
  CardHeader,
  FormError,
  FormField,
  Input,
  PageHeader,
  StatusBadge,
  toast,
} from '@/components/ui';
import { useApiMutation } from '@/hooks/useApiMutation';
import { api, isApiError } from '@/services/api';
import { useAuth, useCurrentUser } from '@/state/auth';
import type { ChangePasswordRequest, MfaDisableRequest, MfaSetupResponse } from '@/types/api';

const passwordSchema = z
  .object({
    currentPassword: z.string().min(1, 'Enter your current password'),
    newPassword: z.string().min(10, 'Use at least 10 characters').max(128, 'Use at most 128 characters'),
    confirmPassword: z.string().min(1, 'Re-enter the new password'),
  })
  .refine((values) => values.newPassword === values.confirmPassword, {
    path: ['confirmPassword'],
    message: 'The passwords do not match',
  })
  .refine((values) => values.newPassword !== values.currentPassword, {
    path: ['newPassword'],
    message: 'Choose a password that is different from your current one',
  });
type PasswordValues = z.infer<typeof passwordSchema>;

const codeSchema = z.object({
  code: z
    .string()
    .trim()
    .regex(/^\d{6}$/, 'Enter the 6-digit code'),
});
type CodeValues = z.infer<typeof codeSchema>;

const disableSchema = codeSchema.extend({ password: z.string().min(1, 'Enter your password') });
type DisableValues = z.infer<typeof disableSchema>;

function ChangePasswordCard() {
  const user = useCurrentUser();
  const { refreshUser } = useAuth();
  const form = useForm<PasswordValues>({
    resolver: zodResolver(passwordSchema),
    defaultValues: { currentPassword: '', newPassword: '', confirmPassword: '' },
  });

  const change = useApiMutation({
    mutationFn: (body: ChangePasswordRequest) => api.post('/auth/change-password', body),
    successMessage: 'Password changed. Other devices have been signed out.',
    form,
    onSuccess: () => {
      form.reset();
      void refreshUser();
    },
    onError: (error) => {
      // 401 INVALID_CREDENTIALS here means "wrong current password", not "signed out".
      if (isApiError(error) && error.is('INVALID_CREDENTIALS')) {
        form.clearErrors('root.server');
        form.setError('currentPassword', { type: 'server', message: 'Current password is incorrect' });
        form.setFocus('currentPassword');
      }
    },
  });

  const errors = form.formState.errors;

  return (
    <Card>
      <CardHeader
        title="Password"
        description="Changing your password signs you out everywhere else."
        id="password-heading"
      />
      <CardBody>
        <form
          aria-labelledby="password-heading"
          className="flex max-w-md flex-col gap-4"
          noValidate
          onSubmit={(event) =>
            void form.handleSubmit(({ currentPassword, newPassword }) =>
              change.mutate({ currentPassword, newPassword }),
            )(event)
          }
        >
          {user.mustChangePassword && (
            <p className="flex items-start gap-2 rounded-control bg-warning-soft px-3 py-2 text-sm text-warning-text">
              <ShieldAlert className="mt-0.5 size-4 shrink-0" aria-hidden="true" />
              You are using a temporary password. Choose a new one to continue.
            </p>
          )}
          <FormError>{errors.root?.server?.message}</FormError>
          <FormField label="Current password" error={errors.currentPassword?.message} required>
            <Input type="password" autoComplete="current-password" {...form.register('currentPassword')} />
          </FormField>
          <FormField
            label="New password"
            description="10 to 128 characters. A long passphrase is best."
            error={errors.newPassword?.message}
            required
          >
            <Input type="password" autoComplete="new-password" {...form.register('newPassword')} />
          </FormField>
          <FormField label="Confirm new password" error={errors.confirmPassword?.message} required>
            <Input type="password" autoComplete="new-password" {...form.register('confirmPassword')} />
          </FormField>
          <div>
            <Button type="submit" loading={change.isPending}>
              Change password
            </Button>
          </div>
        </form>
      </CardBody>
    </Card>
  );
}

function MfaSetup({ onDone }: { onDone: () => void }) {
  const [setup, setSetup] = useState<MfaSetupResponse | null>(null);
  const form = useForm<CodeValues>({ resolver: zodResolver(codeSchema), defaultValues: { code: '' } });

  const start = useApiMutation({
    mutationFn: () => api.post<MfaSetupResponse>('/auth/mfa/setup'),
    errorMessage: 'Could not start two-factor setup',
    onSuccess: (data) => setSetup(data),
  });

  const enable = useApiMutation({
    mutationFn: (values: CodeValues) => api.post('/auth/mfa/enable', { code: values.code }),
    successMessage: 'Two-factor authentication is on',
    errorMessage: false,
    onSuccess: onDone,
    onError: (error) => {
      form.setError('code', {
        message:
          isApiError(error) && error.is('INVALID_CREDENTIALS')
            ? 'That code is not valid. Check the app and try again.'
            : error.message,
      });
      form.setFocus('code');
    },
  });

  if (!setup) {
    return (
      <div className="flex flex-col items-start gap-3">
        <p className="max-w-prose text-sm text-muted">
          Add a second step when you sign in: a 6-digit code from an authenticator app such as Google
          Authenticator, Microsoft Authenticator or 1Password.
        </p>
        <Button onClick={() => start.mutate()} loading={start.isPending} leftIcon={<ShieldCheck />}>
          Set up two-factor authentication
        </Button>
      </div>
    );
  }

  return (
    <div className="flex flex-col gap-5">
      <ol className="flex list-decimal flex-col gap-5 pl-5 text-sm text-text">
        <li>
          <p className="font-medium">Scan this QR code with your authenticator app</p>
          <div className="mt-3 inline-block rounded-control border border-border bg-white p-3">
            <QRCodeSVG value={setup.otpauthUrl} size={176} marginSize={0} title="Two-factor setup QR code" />
          </div>
          <p className="mt-3 text-muted">Cannot scan it? Enter this key in the app instead:</p>
          <div className="mt-1 flex flex-wrap items-center gap-2">
            <code
              className="rounded-control bg-neutral-soft px-2 py-1 font-mono text-sm break-all"
              data-testid="mfa-secret"
            >
              {setup.secret}
            </code>
            <Button
              variant="secondary"
              size="sm"
              leftIcon={<Copy />}
              onClick={() => {
                void navigator.clipboard
                  ?.writeText(setup.secret)
                  .then(() => toast.success('Setup key copied'))
                  .catch(() => toast.error('Could not copy. Select the key and copy it manually.'));
              }}
            >
              Copy key
            </Button>
          </div>
        </li>
        <li>
          <p className="font-medium">Enter the 6-digit code the app shows</p>
          <form
            className="mt-3 flex max-w-xs flex-col gap-3"
            noValidate
            onSubmit={(event) => void form.handleSubmit((values) => enable.mutate(values))(event)}
          >
            <FormField label="Verification code" error={form.formState.errors.code?.message}>
              <Input
                inputMode="numeric"
                autoComplete="one-time-code"
                maxLength={6}
                className="font-mono tracking-widest"
                {...form.register('code')}
              />
            </FormField>
            <div className="flex flex-wrap gap-2">
              <Button type="submit" loading={enable.isPending}>
                Turn on
              </Button>
              <Button variant="ghost" onClick={() => setSetup(null)} disabled={enable.isPending}>
                Cancel
              </Button>
            </div>
          </form>
        </li>
      </ol>
    </div>
  );
}

function MfaDisable({ onDone }: { onDone: () => void }) {
  const [open, setOpen] = useState(false);
  const form = useForm<DisableValues>({
    resolver: zodResolver(disableSchema),
    defaultValues: { password: '', code: '' },
  });

  const disable = useApiMutation({
    mutationFn: (body: MfaDisableRequest) => api.post('/auth/mfa/disable', body),
    successMessage: 'Two-factor authentication is off',
    errorMessage: false,
    onSuccess: () => {
      setOpen(false);
      form.reset();
      onDone();
    },
    onError: (error) => {
      form.setError('root.server', {
        message:
          isApiError(error) && error.is('INVALID_CREDENTIALS')
            ? 'The password or code is incorrect.'
            : error.message,
      });
    },
  });

  if (!open) {
    return (
      <div className="flex flex-col items-start gap-3">
        <p className="max-w-prose text-sm text-muted">
          You are asked for a code from your authenticator app each time you sign in.
        </p>
        <Button variant="danger-outline" leftIcon={<ShieldOff />} onClick={() => setOpen(true)}>
          Turn off two-factor authentication
        </Button>
      </div>
    );
  }

  return (
    <form
      className="flex max-w-md flex-col gap-4"
      noValidate
      aria-label="Turn off two-factor authentication"
      onSubmit={(event) => void form.handleSubmit((values) => disable.mutate(values))(event)}
    >
      <p className="text-sm text-muted">Confirm with your password and a current code to turn it off.</p>
      <FormError>{form.formState.errors.root?.server?.message}</FormError>
      <FormField label="Password" error={form.formState.errors.password?.message}>
        <Input type="password" autoComplete="current-password" {...form.register('password')} />
      </FormField>
      <FormField label="Verification code" error={form.formState.errors.code?.message}>
        <Input
          inputMode="numeric"
          autoComplete="one-time-code"
          maxLength={6}
          className="font-mono tracking-widest"
          {...form.register('code')}
        />
      </FormField>
      <div className="flex flex-wrap gap-2">
        <Button type="submit" variant="danger" loading={disable.isPending}>
          Turn off
        </Button>
        <Button
          variant="ghost"
          disabled={disable.isPending}
          onClick={() => {
            setOpen(false);
            form.reset();
          }}
        >
          Cancel
        </Button>
      </div>
    </form>
  );
}

export default function AccountSecurityPage() {
  const user = useCurrentUser();
  const { refreshUser } = useAuth();
  const restricted = user.mustChangePassword || user.mfaEnrollmentRequired;

  return (
    <>
      <PageHeader
        title="Account security"
        description={`Signed in as ${user.email}. Manage your password and two-factor authentication.`}
      />

      {restricted && (
        <div
          role="alert"
          className="mb-5 flex items-start gap-3 rounded-card border border-warning/50 bg-warning-soft px-4 py-3 text-sm text-warning-text"
        >
          <ShieldAlert className="mt-0.5 size-5 shrink-0" aria-hidden="true" />
          <div>
            <p className="font-semibold">Finish securing your account to continue</p>
            <ul className="mt-1 list-disc pl-5">
              {user.mustChangePassword && <li>Change your temporary password.</li>}
              {user.mfaEnrollmentRequired && (
                <li>Your organization requires two-factor authentication for your role. Set it up below.</li>
              )}
            </ul>
          </div>
        </div>
      )}

      <div className="flex flex-col gap-5">
        <ChangePasswordCard />

        <Card>
          <CardHeader
            title="Two-factor authentication"
            description="Protects your account even if your password is stolen."
            action={
              user.mfaEnabled ? (
                <StatusBadge tone="success">On</StatusBadge>
              ) : (
                <StatusBadge tone={user.mfaEnrollmentRequired ? 'warning' : 'neutral'}>
                  {user.mfaEnrollmentRequired ? 'Required — not set up' : 'Off'}
                </StatusBadge>
              )
            }
          />
          <CardBody>
            {user.mfaEnabled ? (
              <MfaDisable onDone={() => void refreshUser()} />
            ) : (
              <MfaSetup onDone={() => void refreshUser()} />
            )}
          </CardBody>
        </Card>
      </div>
    </>
  );
}

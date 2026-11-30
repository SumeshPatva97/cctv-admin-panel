import { lazy, Suspense, useState } from 'react';
import { zodResolver } from '@hookform/resolvers/zod';
import { Eye, EyeOff, ShieldCheck } from 'lucide-react';
import { useForm } from 'react-hook-form';
import { Navigate, useNavigate, useSearchParams } from 'react-router';
import { z } from 'zod';
import { Brand } from '@/components/layout/SidebarNav';
import { Button, FormError, FormField, Input, PageLoader } from '@/components/ui';
import { useDocumentTitle } from '@/hooks/useDocumentTitle';
import { env } from '@/lib/env';
import { getErrorMessage, isApiError } from '@/services/api';
import { safeReturnTo, useAuth } from '@/state/auth';

// Development-only helper listing the mock seed accounts. The DEV guard removes the import
// (and the component) from production builds.
const DevLoginHint =
  import.meta.env.DEV && env.mocksEnabled ? lazy(() => import('@/mocks/DevLoginHint')) : null;

const credentialsSchema = z.object({
  email: z.string().trim().min(1, 'Enter your email address').pipe(z.email('Enter a valid email address')),
  password: z.string().min(1, 'Enter your password'),
});
type CredentialsValues = z.infer<typeof credentialsSchema>;

const mfaSchema = z.object({
  code: z
    .string()
    .trim()
    .regex(/^\d{6}$/, 'Enter the 6-digit code from your authenticator app'),
});
type MfaValues = z.infer<typeof mfaSchema>;

function minutes(seconds: number): string {
  const value = Math.max(1, Math.ceil(seconds / 60));
  return `${value} minute${value === 1 ? '' : 's'}`;
}

/** Turn a sign-in failure into a message the user can act on. */
export function loginErrorMessage(error: unknown): string {
  if (isApiError(error)) {
    if (error.is('INVALID_CREDENTIALS')) return 'The email or password is incorrect.';
    if (error.is('ACCOUNT_LOCKED')) {
      return error.retryAfterSeconds
        ? `Too many failed sign-in attempts. This account is locked — try again in about ${minutes(error.retryAfterSeconds)}.`
        : 'Too many failed sign-in attempts. This account is temporarily locked — try again later.';
    }
    if (error.is('RATE_LIMITED')) {
      return error.retryAfterSeconds
        ? `Too many sign-in attempts from this network. Wait ${error.retryAfterSeconds} seconds and try again.`
        : 'Too many sign-in attempts from this network. Wait a moment and try again.';
    }
    if (error.is('VALIDATION_ERROR')) return 'Check your email address and password, then try again.';
  }
  return getErrorMessage(error, 'Could not sign in. Please try again.');
}

export default function LoginPage() {
  useDocumentTitle('Sign in');
  const { state, login, verifyMfa } = useAuth();
  const navigate = useNavigate();
  const [searchParams] = useSearchParams();
  const returnTo = safeReturnTo(searchParams.get('returnTo')) ?? '/';

  const [mfaToken, setMfaToken] = useState<string | null>(null);
  const [formError, setFormError] = useState<string | null>(null);
  const [showPassword, setShowPassword] = useState(false);

  const credentials = useForm<CredentialsValues>({
    resolver: zodResolver(credentialsSchema),
    defaultValues: { email: '', password: '' },
  });
  const mfa = useForm<MfaValues>({ resolver: zodResolver(mfaSchema), defaultValues: { code: '' } });

  if (state.status === 'loading') {
    return (
      <div className="flex min-h-dvh items-center justify-center">
        <PageLoader label="Loading" />
      </div>
    );
  }
  // Already signed in (or just signed in): continue to where the user was going.
  if (state.status === 'authenticated') return <Navigate to={returnTo} replace />;

  const sessionNotice =
    state.status === 'unauthenticated' && state.reason === 'expired'
      ? 'Your session expired. Sign in again to pick up where you left off.'
      : state.status === 'unauthenticated' && state.reason === 'revoked'
        ? 'Your session was ended. Sign in again to continue.'
        : null;

  const onCredentials = credentials.handleSubmit(async ({ email, password }) => {
    setFormError(null);
    try {
      const result = await login(email, password);
      if (result.kind === 'mfa') {
        setMfaToken(result.challenge.mfaToken);
        mfa.reset({ code: '' });
        return;
      }
      void navigate(returnTo, { replace: true });
    } catch (error) {
      setFormError(loginErrorMessage(error));
      credentials.resetField('password');
      credentials.setFocus('password');
    }
  });

  const onMfa = mfa.handleSubmit(async ({ code }) => {
    if (!mfaToken) return;
    setFormError(null);
    try {
      await verifyMfa(mfaToken, code);
      void navigate(returnTo, { replace: true });
    } catch (error) {
      setFormError(
        isApiError(error) && error.is('INVALID_CREDENTIALS')
          ? 'That code is not valid. Check your authenticator app and try again.'
          : loginErrorMessage(error),
      );
      mfa.reset({ code: '' });
      mfa.setFocus('code');
    }
  });

  return (
    <main className="flex min-h-dvh flex-col items-center justify-center bg-app px-4 py-10">
      <div className="w-full max-w-sm">
        <Brand className="mb-6 justify-center" />
        <div className="rounded-card border border-border bg-surface p-6 shadow-card">
          {mfaToken === null ? (
            <>
              <h1 className="text-lg font-semibold text-text">Sign in</h1>
              <p className="mt-1 text-sm text-muted">Use your work email and password.</p>

              {sessionNotice && !formError && (
                <p
                  role="status"
                  className="mt-4 rounded-control bg-info-soft px-3 py-2 text-sm text-info-text"
                >
                  {sessionNotice}
                </p>
              )}

              <form
                key="credentials"
                className="mt-5 flex flex-col gap-4"
                onSubmit={(event) => void onCredentials(event)}
                noValidate
              >
                <FormError>{formError}</FormError>
                <FormField label="Email" error={credentials.formState.errors.email?.message}>
                  <Input
                    type="email"
                    autoComplete="username"
                    autoFocus
                    inputMode="email"
                    {...credentials.register('email')}
                  />
                </FormField>
                <FormField label="Password" error={credentials.formState.errors.password?.message}>
                  <div className="relative">
                    <Input
                      type={showPassword ? 'text' : 'password'}
                      autoComplete="current-password"
                      className="pr-11"
                      {...credentials.register('password')}
                    />
                    <button
                      type="button"
                      aria-label={showPassword ? 'Hide password' : 'Show password'}
                      aria-pressed={showPassword}
                      onClick={() => setShowPassword((value) => !value)}
                      className="absolute inset-y-0 right-1 my-auto inline-flex size-8 items-center justify-center rounded-md text-muted hover:text-text"
                    >
                      {showPassword ? (
                        <EyeOff className="size-4" aria-hidden="true" />
                      ) : (
                        <Eye className="size-4" aria-hidden="true" />
                      )}
                    </button>
                  </div>
                </FormField>
                <Button type="submit" size="lg" loading={credentials.formState.isSubmitting}>
                  Sign in
                </Button>
              </form>
              <p className="mt-4 text-xs text-muted">
                Forgot your password? Ask an administrator to reset it for you.
              </p>
            </>
          ) : (
            <>
              <div
                className="mb-3 flex size-10 items-center justify-center rounded-full bg-primary-soft text-primary"
                aria-hidden="true"
              >
                <ShieldCheck className="size-5" />
              </div>
              <h1 className="text-lg font-semibold text-text">Two-factor verification</h1>
              <p className="mt-1 text-sm text-muted">
                Enter the 6-digit code from your authenticator app to finish signing in.
              </p>

              <form
                key="mfa"
                className="mt-5 flex flex-col gap-4"
                onSubmit={(event) => void onMfa(event)}
                noValidate
              >
                <FormError>{formError}</FormError>
                <FormField label="Verification code" error={mfa.formState.errors.code?.message}>
                  <Input
                    inputMode="numeric"
                    autoComplete="one-time-code"
                    maxLength={6}
                    autoFocus
                    className="text-center font-mono text-lg tracking-[0.4em]"
                    {...mfa.register('code')}
                  />
                </FormField>
                <Button type="submit" size="lg" loading={mfa.formState.isSubmitting}>
                  Verify and sign in
                </Button>
                <Button
                  variant="ghost"
                  onClick={() => {
                    setMfaToken(null);
                    setFormError(null);
                    credentials.reset({ email: credentials.getValues('email'), password: '' });
                  }}
                >
                  Back to sign in
                </Button>
              </form>
            </>
          )}
        </div>

        {DevLoginHint && (
          <Suspense fallback={null}>
            <DevLoginHint
              onPick={(email, password) => {
                credentials.setValue('email', email);
                credentials.setValue('password', password);
              }}
            />
          </Suspense>
        )}
      </div>
    </main>
  );
}

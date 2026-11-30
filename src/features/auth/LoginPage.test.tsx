import { screen, waitFor } from '@testing-library/react';
import type { UserEvent } from '@testing-library/user-event';
import { http } from 'msw';
import { describe, expect, it } from 'vitest';
import { apiErrorResponse, apiUrl, renderApp, server, signInAs } from '@/test';

const PASSWORD = 'ChangeMe!12345';

async function signIn(user: UserEvent, email: string, password = PASSWORD) {
  await user.type(await screen.findByLabelText('Email'), email);
  await user.type(screen.getByLabelText('Password'), password);
  await user.click(screen.getByRole('button', { name: 'Sign in' }));
}

describe('login', () => {
  it('redirects signed-out visitors to the login page', async () => {
    const { router } = renderApp('/');
    expect(await screen.findByRole('heading', { name: 'Sign in' })).toBeInTheDocument();
    expect(router.state.location.pathname).toBe('/login');
    expect(document.title).toContain('Sign in');
  });

  it('signs an admin in and lands on the dashboard', async () => {
    const { user, router } = renderApp('/login');
    await signIn(user, 'admin@demo.local');

    expect(await screen.findByRole('heading', { level: 1, name: 'Dashboard' })).toBeInTheDocument();
    expect(router.state.location.pathname).toBe('/dashboard');
    expect(screen.getByRole('button', { name: /Account menu for Arjun Mehta/ })).toBeInTheDocument();
  });

  it('lands an employee (attendance:self only) on the employee Overview', async () => {
    const { user, router } = renderApp('/login');
    await signIn(user, 'employee@demo.local');

    expect(await screen.findByRole('heading', { level: 1, name: 'Overview' })).toBeInTheDocument();
    expect(router.state.location.pathname).toBe('/me/overview');
  });

  it('validates the form before calling the API', async () => {
    const { user } = renderApp('/login');
    await user.click(await screen.findByRole('button', { name: 'Sign in' }));

    expect(await screen.findByText('Enter your email address')).toBeInTheDocument();
    expect(screen.getByText('Enter your password')).toBeInTheDocument();
    expect(screen.getByLabelText('Email')).toHaveAttribute('aria-invalid', 'true');
    expect(screen.getByLabelText('Email')).toHaveAccessibleDescription('Enter your email address');
  });

  it('shows a clear message for wrong credentials and clears the password', async () => {
    const { user, router } = renderApp('/login');
    await signIn(user, 'admin@demo.local', 'wrong-password');

    expect(await screen.findByRole('alert')).toHaveTextContent('The email or password is incorrect.');
    expect(screen.getByLabelText('Password')).toHaveValue('');
    expect(screen.getByLabelText('Email')).toHaveValue('admin@demo.local');
    expect(router.state.location.pathname).toBe('/login');
  });

  it('locks the account after five failed attempts and says when to retry', async () => {
    const { user } = renderApp('/login');
    await user.type(await screen.findByLabelText('Email'), 'manager@demo.local');

    for (let attempt = 1; attempt <= 5; attempt++) {
      await user.type(screen.getByLabelText('Password'), `wrong-${attempt}`);
      await user.click(screen.getByRole('button', { name: 'Sign in' }));
      await waitFor(() => expect(screen.getByLabelText('Password')).toHaveValue(''));
    }

    expect(await screen.findByRole('alert')).toHaveTextContent(
      /account is locked — try again in about 15 minutes/i,
    );

    // Even the correct password is refused while locked.
    await user.type(screen.getByLabelText('Password'), PASSWORD);
    await user.click(screen.getByRole('button', { name: 'Sign in' }));
    await waitFor(() => expect(screen.getByLabelText('Password')).toHaveValue(''));
    expect(screen.getByRole('alert')).toHaveTextContent(/locked/i);
    expect(screen.queryByRole('heading', { name: 'Dashboard' })).not.toBeInTheDocument();
  });

  it('explains rate limiting using the Retry-After header', async () => {
    server.use(
      http.post(apiUrl('/auth/login'), () =>
        apiErrorResponse(429, 'RATE_LIMITED', 'Too many requests', undefined, { 'Retry-After': '42' }),
      ),
    );
    const { user } = renderApp('/login');
    await signIn(user, 'admin@demo.local');

    expect(await screen.findByRole('alert')).toHaveTextContent('Wait 42 seconds and try again.');
  });

  it('asks for a verification code when MFA is required, rejects a bad code, accepts a good one', async () => {
    const { user, router } = renderApp('/login');
    await signIn(user, 'mfa@demo.local');

    expect(await screen.findByRole('heading', { name: 'Two-factor verification' })).toBeInTheDocument();
    const code = screen.getByLabelText('Verification code');
    expect(code).toHaveFocus();

    await user.type(code, '12');
    await user.click(screen.getByRole('button', { name: 'Verify and sign in' }));
    expect(await screen.findByText('Enter the 6-digit code from your authenticator app')).toBeInTheDocument();

    await user.clear(code);
    await user.type(code, '000000');
    await user.click(screen.getByRole('button', { name: 'Verify and sign in' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('That code is not valid.');
    expect(router.state.location.pathname).toBe('/login');

    await user.type(screen.getByLabelText('Verification code'), '123456');
    await user.click(screen.getByRole('button', { name: 'Verify and sign in' }));
    expect(await screen.findByRole('heading', { level: 1, name: 'Dashboard' })).toBeInTheDocument();
  });

  it('lets the user go back from the MFA step', async () => {
    const { user } = renderApp('/login');
    await signIn(user, 'mfa@demo.local');
    await user.click(await screen.findByRole('button', { name: 'Back to sign in' }));

    expect(screen.getByRole('heading', { name: 'Sign in' })).toBeInTheDocument();
    expect(screen.getByLabelText('Email')).toHaveValue('mfa@demo.local');
    expect(screen.getByLabelText('Password')).toHaveValue('');
  });

  it('sends users who must change their password to account security and unlocks the app afterwards', async () => {
    const { user, router } = renderApp('/login');
    await signIn(user, 'newhire@demo.local');

    expect(await screen.findByRole('heading', { level: 1, name: 'Account security' })).toBeInTheDocument();
    expect(router.state.location.pathname).toBe('/account/security');
    expect(screen.getByText('Finish securing your account to continue')).toBeInTheDocument();
    // No navigation is offered while the account is restricted.
    expect(screen.queryByRole('link', { name: 'Overview' })).not.toBeInTheDocument();

    await user.type(screen.getByLabelText(/^Current password/), PASSWORD);
    await user.type(screen.getByLabelText(/^New password/), 'a-much-better-passphrase');
    await user.type(screen.getByLabelText(/^Confirm new password/), 'a-much-better-passphrase');
    await user.click(screen.getByRole('button', { name: 'Change password' }));

    expect(await screen.findByRole('link', { name: 'Overview' })).toBeInTheDocument();
    expect(screen.queryByText('Finish securing your account to continue')).not.toBeInTheDocument();
  });

  it('returns the user to the page they asked for after signing in', async () => {
    const { user, router } = renderApp('/employees?status=INACTIVE');
    await waitFor(() => expect(router.state.location.pathname).toBe('/login'));
    expect(router.state.location.search).toBe(
      `?returnTo=${encodeURIComponent('/employees?status=INACTIVE')}`,
    );

    await signIn(user, 'admin@demo.local');

    expect(await screen.findByRole('heading', { level: 1, name: 'Employees' })).toBeInTheDocument();
    expect(router.state.location.pathname + router.state.location.search).toBe('/employees?status=INACTIVE');
  });

  it('ignores returnTo values that point off-site', async () => {
    const { user, router } = renderApp('/login?returnTo=//evil.example/steal');
    await signIn(user, 'admin@demo.local');

    expect(await screen.findByRole('heading', { level: 1, name: 'Dashboard' })).toBeInTheDocument();
    expect(router.state.location.pathname).toBe('/dashboard');
  });

  it('skips the login page when a session already exists', async () => {
    signInAs('auditor');
    const { router } = renderApp('/login');

    expect(await screen.findByRole('heading', { level: 1, name: 'Dashboard' })).toBeInTheDocument();
    expect(router.state.location.pathname).toBe('/dashboard');
  });
});

describe('session lifecycle', () => {
  it('signs out from the user menu and returns to the login page', async () => {
    signInAs('admin');
    const { user, router } = renderApp('/dashboard');
    await user.click(await screen.findByRole('button', { name: /Account menu for Arjun Mehta/ }));
    await user.click(await screen.findByRole('menuitem', { name: 'Sign out' }));

    expect(await screen.findByRole('heading', { name: 'Sign in' })).toBeInTheDocument();
    expect(router.state.location.pathname + router.state.location.search).toBe('/login');
  });
});

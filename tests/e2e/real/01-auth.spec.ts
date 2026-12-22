import { ApiSession } from './support/api';
import { NEW_PASSWORD, createLogin } from './support/data';
import { API_ORIGIN, SEED_PASSWORD, SEED_USERS } from './support/env';
import { expect, expectToast, signIn, signInWithForm, signOut, test, trackErrors } from './support/fixtures';
import { msUntilNextTotpWindow, totp } from './support/totp';

test.describe('sign in and sign out', () => {
  test('signs in with the form, survives a reload and signs out', async ({ page }) => {
    const errors = trackErrors(page);
    await page.goto('/');
    await expect(page).toHaveURL(/\/login$/);

    await signInWithForm(page, SEED_USERS.admin);
    await expect(page).toHaveURL(/\/dashboard$/);
    await expect(page.getByRole('heading', { level: 1, name: 'Dashboard' })).toBeVisible();

    // The session lives in HttpOnly cookies set by the API origin: scripts cannot read them.
    const cookies = await page.context().cookies();
    const byName = Object.fromEntries(cookies.map((cookie) => [cookie.name, cookie]));
    expect(byName.cctv_at).toMatchObject({ httpOnly: true, sameSite: 'Lax', path: '/' });
    expect(byName.cctv_rt).toMatchObject({ httpOnly: true, sameSite: 'Lax', path: '/api/v1/auth' });
    expect(byName.cctv_csrf).toMatchObject({ httpOnly: false, sameSite: 'Lax' });
    expect(await page.evaluate(() => document.cookie)).not.toContain('cctv_at');

    await page.reload();
    await expect(page.getByRole('heading', { level: 1, name: 'Dashboard' })).toBeVisible();

    await signOut(page);
    await expect(page).toHaveURL(/\/login$/);
    // Signed out for real: the protected page sends us back to the form.
    await page.goto('/employees');
    await expect(page).toHaveURL(/\/login\?returnTo=%2Femployees$/);
    expect(errors).toEqual([]);
  });

  test('rejects a wrong password without saying which part was wrong', async ({ page }) => {
    await page.goto('/login');
    await signInWithForm(page, SEED_USERS.employee, 'definitely-not-the-password');
    await expect(page.getByRole('alert')).toHaveText('The email or password is incorrect.');
    await expect(page).toHaveURL(/\/login$/);
    await expect(page.getByLabel('Password', { exact: true })).toHaveValue('');
  });

  test('locks an account after five failed attempts and says for how long', async ({ page, admin }) => {
    const login = await createLogin(admin, { roleKey: 'EMPLOYEE' });
    await page.goto('/login');
    for (let attempt = 1; attempt <= 5; attempt++) {
      await signInWithForm(page, login.email, `wrong-password-${attempt}`);
      await expect(page.getByRole('alert')).toBeVisible();
      await expect(page.getByRole('button', { name: 'Sign in' })).toBeEnabled();
    }
    // Locked: even the right password is refused now, with the remaining time.
    await signInWithForm(page, login.email, login.password);
    await expect(page.getByRole('alert')).toHaveText(
      /Too many failed sign-in attempts\. This account is locked — try again in about 1[45] minutes\./,
    );
    await expect(page).toHaveURL(/\/login$/);
  });
});

test.describe('session lifetime', () => {
  test('renews an expired access cookie silently and keeps the user on the page', async ({ page }) => {
    await signIn(page, 'admin', '/employees');
    await expect(page.getByRole('table', { name: 'Employees' })).toBeVisible();

    // The 15-minute access token is gone; the refresh cookie is still there.
    await page.context().clearCookies({ name: 'cctv_at' });
    const refreshed = page.waitForResponse(
      (response) => response.url().endsWith('/auth/refresh') && response.status() === 200,
    );
    await page.getByRole('searchbox', { name: 'Search' }).fill('EMP-0001');
    await refreshed;

    await expect(page.getByRole('table', { name: 'Employees' }).getByRole('rowheader')).toHaveCount(1);
    await expect(page).toHaveURL(/\/employees\?q=EMP-0001$/);
    expect((await page.context().cookies(API_ORIGIN)).some((cookie) => cookie.name === 'cctv_at')).toBe(true);
  });

  test('returns to the login form when the session is gone, then back to the same page', async ({ page }) => {
    await signIn(page, 'admin', '/employees?status=ACTIVE');
    await expect(page.getByRole('table', { name: 'Employees' })).toBeVisible();

    await page.context().clearCookies({ name: 'cctv_at' });
    await page.context().clearCookies({ name: 'cctv_rt' });
    await page.getByRole('searchbox', { name: 'Search' }).fill('EMP-0002');

    await expect(page).toHaveURL(/\/login\?returnTo=/);
    await expect(page.getByRole('main').getByRole('status')).toHaveText(
      'Your session expired. Sign in again to pick up where you left off.',
    );
    await signInWithForm(page, SEED_USERS.admin);
    await expect(page).toHaveURL(/\/employees\?status=ACTIVE&q=EMP-0002$/);
    await expect(page.getByRole('table', { name: 'Employees' }).getByRole('rowheader')).toHaveCount(1);
  });

  test('sends a signed-out visitor to login and back to the page they asked for', async ({ page }) => {
    await page.goto('/departments?status=ARCHIVED');
    await expect(page).toHaveURL(/\/login\?returnTo=%2Fdepartments%3Fstatus%3DARCHIVED$/);
    await signInWithForm(page, SEED_USERS.auditor);
    await expect(page).toHaveURL(/\/departments\?status=ARCHIVED$/);
    await expect(page.getByRole('heading', { level: 1, name: 'Departments' })).toBeVisible();
  });

  test('recovers from a stale CSRF token by fetching a new one and retrying', async ({ page }) => {
    await signIn(page, 'superadmin', '/settings/sites');
    await expect(page.getByRole('table', { name: 'Sites' })).toBeVisible();

    // The cookie the in-memory token belongs to disappears (cleared storage, another tab…).
    await page.context().clearCookies({ name: 'cctv_csrf' });
    const refused = page.waitForResponse(
      (response) => response.request().method() === 'POST' && response.url().endsWith('/sites') && response.status() === 403,
    );
    const name = `CSRF Site ${Date.now()}`;
    await page.getByRole('button', { name: 'Add site' }).click();
    const dialog = page.getByRole('dialog');
    await dialog.getByLabel('Name').fill(name);
    await dialog.getByRole('button', { name: 'Add site' }).click();
    await refused;

    await expectToast(page, `${name} created`);
    await expect(page.getByRole('table', { name: 'Sites' }).getByRole('rowheader', { name })).toBeVisible();
  });

  test('ends the session in the browser when an administrator revokes it', async ({ page, admin }) => {
    const login = await createLogin(admin, { roleKey: 'AUDITOR' });
    await signIn(page, login, '/employees');
    await expect(page.getByRole('table', { name: 'Employees' })).toBeVisible();

    await admin.post(`/users/${login.userId}/revoke-sessions`);
    await page.getByRole('searchbox', { name: 'Search' }).fill('x');

    await expect(page).toHaveURL(/\/login\?returnTo=/);
    await expect(page.getByRole('main').getByRole('status')).toHaveText(
      /Your session (was ended|expired)\. Sign in again/,
    );
  });
});

test.describe('account security', () => {
  test('forces a new user to replace the temporary password before anything else', async ({ page, admin }) => {
    const login = await createLogin(admin, { roleKey: 'AUDITOR', activated: false });
    await page.goto('/login');
    await signInWithForm(page, login.email, login.password);

    await expect(page).toHaveURL(/\/account\/security$/);
    await expect(page.getByText('Finish securing your account to continue')).toBeVisible();
    await expect(page.getByRole('navigation', { name: 'Main' }).getByRole('link')).toHaveCount(0);
    // Every other page leads back here, and the API refuses the data behind them.
    await page.goto('/employees');
    await expect(page).toHaveURL(/\/account\/security$/);
    const refused = await page.evaluate(async (url) => {
      const response = await fetch(url, { credentials: 'include' });
      return { status: response.status, code: ((await response.json()) as { error: { code: string } }).error.code };
    }, `${API_ORIGIN}/api/v1/employees`);
    expect(refused).toEqual({ status: 403, code: 'PASSWORD_CHANGE_REQUIRED' });

    const form = page.getByRole('form', { name: 'Password' });
    await form.getByLabel('Current password').fill('not-the-temporary-password');
    await form.getByLabel(/^New password/).fill(NEW_PASSWORD);
    await form.getByLabel('Confirm new password').fill(NEW_PASSWORD);
    await form.getByRole('button', { name: 'Change password' }).click();
    // 401 INVALID_CREDENTIALS here means "wrong current password" — the user stays signed in.
    await expect(form.getByText('Current password is incorrect')).toBeVisible();

    await form.getByLabel('Current password').fill(login.password);
    await form.getByLabel(/^New password/).fill(NEW_PASSWORD);
    await form.getByLabel('Confirm new password').fill(NEW_PASSWORD);
    await form.getByRole('button', { name: 'Change password' }).click();
    await expectToast(page, 'Password changed. Other devices have been signed out.');

    // The restriction is lifted without signing in again.
    await expect(page.getByRole('navigation', { name: 'Main' }).getByRole('link', { name: 'Dashboard' })).toBeVisible();
    await signOut(page);
    await signInWithForm(page, login.email, NEW_PASSWORD);
    await expect(page).toHaveURL(/\/dashboard$/);
  });

  test('changing the password signs the other devices out', async ({ page, admin, secondBrowser }) => {
    const login = await createLogin(admin, { roleKey: 'AUDITOR' });
    const other = await secondBrowser();
    await signIn(other.page, login, '/employees');
    await expect(other.page.getByRole('table', { name: 'Employees' })).toBeVisible();

    await signIn(page, login, '/account/security');
    const form = page.getByRole('form', { name: 'Password' });
    const replacement = `${NEW_PASSWORD}-again`;
    await form.getByLabel('Current password').fill(login.password);
    await form.getByLabel(/^New password/).fill(replacement);
    await form.getByLabel('Confirm new password').fill(replacement);
    await form.getByRole('button', { name: 'Change password' }).click();
    await expectToast(page, 'Password changed. Other devices have been signed out.');

    // This device keeps working…
    await page.getByRole('navigation', { name: 'Main' }).getByRole('link', { name: 'Employees' }).click();
    await expect(page.getByRole('table', { name: 'Employees' })).toBeVisible();
    // …the other one is sent to the login form at its next request.
    await other.page.getByRole('searchbox', { name: 'Search' }).fill('x');
    await expect(other.page).toHaveURL(/\/login\?returnTo=/);
  });

  test('enrols in two-factor authentication, signs in with a code and turns it off again', async ({ page, admin }) => {
    test.slow();
    const login = await createLogin(admin, { roleKey: 'AUDITOR' });
    await signIn(page, login, '/account/security');

    await page.getByRole('button', { name: 'Set up two-factor authentication' }).click();
    const secret = (await page.getByTestId('mfa-secret').innerText()).replace(/\s+/g, '');
    await expect(page.getByRole('img', { name: 'Two-factor setup QR code' })).toBeVisible();

    await page.getByLabel('Verification code').fill('000000');
    await page.getByRole('button', { name: 'Turn on' }).click();
    await expect(page.getByText('That code is not valid. Check the app and try again.')).toBeVisible();

    await page.getByLabel('Verification code').fill(totp(secret));
    await page.getByRole('button', { name: 'Turn on' }).click();
    await expectToast(page, 'Two-factor authentication is on');
    await expect(page.getByRole('button', { name: 'Turn off two-factor authentication' })).toBeVisible();

    // Next sign-in: password, then the code.
    await signOut(page);
    await signInWithForm(page, login.email, login.password);
    await expect(page.getByRole('heading', { name: 'Two-factor verification' })).toBeVisible();
    await page.getByLabel('Verification code').fill('000000');
    await page.getByRole('button', { name: 'Verify and sign in' }).click();
    await expect(page.getByRole('alert')).toHaveText(
      'That code is not valid. Check your authenticator app and try again.',
    );
    // A code is single-use: wait for the next 30 s window before using the app again.
    await page.waitForTimeout(msUntilNextTotpWindow() + 500);
    await page.getByLabel('Verification code').fill(totp(secret));
    await page.getByRole('button', { name: 'Verify and sign in' }).click();
    await expect(page).toHaveURL(/\/dashboard$/);

    await page.goto('/account/security');
    await page.getByRole('button', { name: 'Turn off two-factor authentication' }).click();
    const off = page.getByRole('form', { name: 'Turn off two-factor authentication' });
    await off.getByLabel('Password').fill(login.password);
    await page.waitForTimeout(msUntilNextTotpWindow() + 500);
    await off.getByLabel('Verification code').fill(totp(secret));
    await off.getByRole('button', { name: 'Turn off' }).click();
    await expectToast(page, 'Two-factor authentication is off');

    // And the API agrees: a plain password sign-in is enough again.
    const session = await ApiSession.login(login.email, login.password);
    expect(await session.get<{ mfaEnabled: boolean }>('/auth/me')).toMatchObject({ mfaEnabled: false });
    await session.dispose();
  });

  test('the seed password still works for the seed logins (nothing above touched them)', async () => {
    const session = await ApiSession.login(SEED_USERS.manager, SEED_PASSWORD);
    expect(await session.get<{ email: string }>('/auth/me')).toMatchObject({ email: SEED_USERS.manager });
    await session.dispose();
  });
});

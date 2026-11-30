import { http } from 'msw';
import { recordAudit } from '../db/seeds/audit';
import { MOCK_MFA_CODE, buildMe, users } from '../db/seeds/identity';
import { nowIso } from '../db/store';
import { MockApiError, Validator, apiUrl, errors, noContent, ok, route } from '../http';
import { mockSession } from '../session';

const MAX_FAILURES = 5;
const LOCK_MS = 15 * 60_000;
const MOCK_SECRET = 'JBSWY3DPEHPK3PXP';

function passwordPolicy(validator: Validator, path: string, value: string | undefined) {
  if (value !== undefined && value.length < 10) validator.fail(path, 'Must be at least 10 characters');
  if (value !== undefined && value.length > 128) validator.fail(path, 'Must be at most 128 characters');
}

export const handlers = [
  http.get(
    apiUrl('/auth/csrf'),
    route({ public: true }, () => ok({ csrfToken: mockSession.issueCsrfToken() })),
  ),

  http.post(
    apiUrl('/auth/login'),
    route({ public: true }, ({ body }) => {
      const validator = new Validator(body);
      const email = validator.email('email');
      const password = validator.string('password');
      validator.assert();

      const key = email!;
      const failures = mockSession.loginFailures.get(key);
      if (failures && failures.lockedUntil > Date.now()) {
        const retryAfterSeconds = Math.ceil((failures.lockedUntil - Date.now()) / 1000);
        throw new MockApiError(
          423,
          'ACCOUNT_LOCKED',
          'Account is temporarily locked after too many failed sign-in attempts',
          [{ retryAfterSeconds }],
        );
      }

      const user = users.find((row) => row.email === key);
      if (!user || user.password !== password || user.status !== 'ACTIVE') {
        const count = (failures?.count ?? 0) + 1;
        if (count >= MAX_FAILURES) {
          mockSession.loginFailures.set(key, { count: 0, lockedUntil: Date.now() + LOCK_MS });
          throw new MockApiError(
            423,
            'ACCOUNT_LOCKED',
            'Account is temporarily locked after too many failed sign-in attempts',
            [{ retryAfterSeconds: LOCK_MS / 1000 }],
          );
        }
        mockSession.loginFailures.set(key, { count, lockedUntil: 0 });
        recordAudit(null, 'auth.login_failed', 'user', user?.id ?? null, { reason: 'INVALID_CREDENTIALS' });
        throw new MockApiError(401, 'INVALID_CREDENTIALS', 'Invalid email or password');
      }

      mockSession.loginFailures.delete(key);

      if (user.mfaEnabled) {
        const mfaToken = `mfa_${crypto.randomUUID()}`;
        mockSession.mfaChallenges.set(mfaToken, user.id);
        return ok({ mfaRequired: true, mfaToken });
      }

      users.update(user.id, { lastLoginAt: nowIso() });
      mockSession.signIn(user.id);
      recordAudit(user, 'auth.login', 'user', user.id, { method: 'password' });
      return ok({ user: buildMe(user) });
    }),
  ),

  http.post(
    apiUrl('/auth/mfa/verify'),
    route({ public: true }, ({ body }) => {
      const validator = new Validator(body);
      const mfaToken = validator.string('mfaToken');
      const code = validator.string('code');
      validator.assert();

      const user = users.get(mockSession.mfaChallenges.get(mfaToken!));
      if (!user || code !== MOCK_MFA_CODE) {
        throw new MockApiError(401, 'INVALID_CREDENTIALS', 'Invalid verification code');
      }
      mockSession.mfaChallenges.delete(mfaToken!);
      users.update(user.id, { lastLoginAt: nowIso() });
      mockSession.signIn(user.id);
      recordAudit(user, 'auth.login', 'user', user.id, { method: 'password+totp' });
      return ok({ user: buildMe(user) });
    }),
  ),

  http.post(
    apiUrl('/auth/refresh'),
    route({ public: true }, () => {
      const user = users.get(mockSession.userId);
      if (mockSession.revoked) throw new MockApiError(401, 'SESSION_REVOKED', 'Session has been revoked');
      if (!user || user.status !== 'ACTIVE') throw errors.unauthenticated();
      mockSession.renewAccess();
      return ok({ user: buildMe(user) });
    }),
  ),

  http.post(
    apiUrl('/auth/logout'),
    route({ allowRestricted: true }, ({ user }) => {
      recordAudit(user, 'auth.logout', 'user', user.id);
      mockSession.signOut();
      return noContent();
    }),
  ),

  http.get(
    apiUrl('/auth/me'),
    route({ allowRestricted: true }, ({ user }) => ok(buildMe(user))),
  ),

  http.post(
    apiUrl('/auth/change-password'),
    route({ allowRestricted: true }, ({ body, user }) => {
      const validator = new Validator(body);
      const currentPassword = validator.string('currentPassword');
      const newPassword = validator.string('newPassword');
      passwordPolicy(validator, 'newPassword', newPassword);
      if (newPassword !== undefined && newPassword === currentPassword) {
        validator.fail('newPassword', 'New password must be different from the current password');
      }
      validator.assert();
      // Contract §9a: a wrong current password is 401 INVALID_CREDENTIALS; the session stays valid.
      if (currentPassword !== user.password) {
        throw new MockApiError(401, 'INVALID_CREDENTIALS', 'Current password is incorrect');
      }

      users.update(user.id, { password: newPassword!, mustChangePassword: false, updatedAt: nowIso() });
      recordAudit(user, 'auth.password_changed', 'user', user.id);
      return noContent();
    }),
  ),

  http.post(
    apiUrl('/auth/mfa/setup'),
    route({ allowRestricted: true }, ({ user }) => {
      if (user.mfaEnabled) throw errors.conflict('Two-factor authentication is already enabled');
      users.update(user.id, { pendingMfaSecret: MOCK_SECRET });
      const label = encodeURIComponent(`CCTV CRM:${user.email}`);
      return ok({
        otpauthUrl: `otpauth://totp/${label}?secret=${MOCK_SECRET}&issuer=${encodeURIComponent('CCTV CRM')}`,
        secret: MOCK_SECRET,
      });
    }),
  ),

  http.post(
    apiUrl('/auth/mfa/enable'),
    route({ allowRestricted: true }, ({ body, user }) => {
      const validator = new Validator(body);
      const code = validator.string('code');
      validator.assert();
      if (!user.pendingMfaSecret) throw errors.conflict('Start two-factor setup before enabling it');
      if (code !== MOCK_MFA_CODE)
        throw new MockApiError(401, 'INVALID_CREDENTIALS', 'Invalid verification code');
      users.update(user.id, { mfaEnabled: true, pendingMfaSecret: null, updatedAt: nowIso() });
      recordAudit(user, 'auth.mfa_enabled', 'user', user.id);
      return noContent();
    }),
  ),

  http.post(
    apiUrl('/auth/mfa/disable'),
    route({ allowRestricted: true }, ({ body, user }) => {
      const validator = new Validator(body);
      const password = validator.string('password');
      const code = validator.string('code');
      validator.assert();
      if (password !== user.password || code !== MOCK_MFA_CODE) {
        throw new MockApiError(401, 'INVALID_CREDENTIALS', 'Invalid password or verification code');
      }
      users.update(user.id, { mfaEnabled: false, updatedAt: nowIso() });
      recordAudit(user, 'auth.mfa_disabled', 'user', user.id);
      return noContent();
    }),
  ),
];

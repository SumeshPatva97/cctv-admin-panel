import { MOCK_MFA_CODE, SEED_PASSWORD } from './db/seeds/identity';

const ACCOUNTS: { email: string; role: string }[] = [
  { email: 'superadmin@demo.local', role: 'Super Admin' },
  { email: 'admin@demo.local', role: 'Admin' },
  { email: 'manager@demo.local', role: 'Manager' },
  { email: 'operator@demo.local', role: 'Security Operator' },
  { email: 'employee@demo.local', role: 'Employee' },
  { email: 'auditor@demo.local', role: 'Auditor' },
  { email: 'mfa@demo.local', role: `Admin with MFA (code ${MOCK_MFA_CODE})` },
  { email: 'newhire@demo.local', role: 'Employee, must change password' },
];

/**
 * Development-only: quick-fill buttons for the mock seed logins. This module lives under
 * `src/mocks` and is only imported behind `import.meta.env.DEV`, so it never ships.
 */
export default function DevLoginHint({ onPick }: { onPick: (email: string, password: string) => void }) {
  return (
    <aside
      aria-label="Mock accounts"
      className="mt-4 rounded-card border border-dashed border-border-control bg-surface p-4 text-xs text-muted"
    >
      <p className="font-semibold text-text">Mock API is on — seed accounts</p>
      <p className="mt-1">
        Password for all: <code className="font-mono text-text">{SEED_PASSWORD}</code>
      </p>
      <ul className="mt-2 flex flex-col gap-1">
        {ACCOUNTS.map((account) => (
          <li key={account.email}>
            <button
              type="button"
              className="w-full rounded px-1.5 py-1 text-left hover:bg-neutral-soft"
              onClick={() => onPick(account.email, SEED_PASSWORD)}
            >
              <span className="font-mono text-text">{account.email}</span> — {account.role}
            </button>
          </li>
        ))}
      </ul>
    </aside>
  );
}

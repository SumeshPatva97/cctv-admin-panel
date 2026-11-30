import { useState } from 'react';
import { ChevronDown, KeyRound, LogOut } from 'lucide-react';
import { useNavigate } from 'react-router';
import {
  DropdownMenu,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
} from '@/components/ui/DropdownMenu';
import { ACCOUNT_SECURITY_PATH } from '@/state/auth/guards';
import { useAuth, useCurrentUser } from '@/state/auth/hooks';

function initials(name: string): string {
  const parts = name.trim().split(/\s+/).filter(Boolean);
  const first = parts[0]?.[0] ?? '';
  const last = parts.length > 1 ? (parts[parts.length - 1]?.[0] ?? '') : '';
  return (first + last).toUpperCase() || '?';
}

export function UserMenu() {
  const user = useCurrentUser();
  const { logout } = useAuth();
  const navigate = useNavigate();
  const [signingOut, setSigningOut] = useState(false);
  const roleNames = [...new Set(user.roles.map((role) => role.name))].join(', ');

  return (
    <DropdownMenu
      label="Account"
      trigger={
        <button
          type="button"
          aria-label={`Account menu for ${user.fullName}`}
          className="flex items-center gap-2 rounded-control py-1 pr-1.5 pl-1 text-left hover:bg-neutral-soft"
        >
          <span
            className="flex size-8 shrink-0 items-center justify-center rounded-full bg-primary-soft text-xs font-semibold text-primary"
            aria-hidden="true"
          >
            {initials(user.fullName)}
          </span>
          <span className="hidden min-w-0 sm:block">
            <span className="block max-w-40 truncate text-sm font-medium text-text">{user.fullName}</span>
            <span className="block max-w-40 truncate text-xs text-muted">{roleNames || 'No role'}</span>
          </span>
          <ChevronDown className="size-4 shrink-0 text-muted" aria-hidden="true" />
        </button>
      }
    >
      <DropdownMenuLabel>
        <span className="block truncate text-sm font-medium text-text">{user.fullName}</span>
        <span className="block truncate">{user.email}</span>
      </DropdownMenuLabel>
      <DropdownMenuSeparator />
      <DropdownMenuItem icon={<KeyRound />} onSelect={() => void navigate(ACCOUNT_SECURITY_PATH)}>
        Account security
      </DropdownMenuItem>
      <DropdownMenuItem
        icon={<LogOut />}
        disabled={signingOut}
        onSelect={() => {
          setSigningOut(true);
          void logout();
        }}
      >
        Sign out
      </DropdownMenuItem>
    </DropdownMenu>
  );
}

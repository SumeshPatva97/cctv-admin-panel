import { Navigate } from 'react-router';
import { EmptyState } from '@/components/ui/feedback';
import { useDocumentTitle } from '@/hooks/useDocumentTitle';
import { landingPath } from '@/routes/navigation';
import { useCurrentUser } from '@/state/auth/hooks';

/** `/` — sends each user to the landing page for their role. */
export function HomeRedirect() {
  const user = useCurrentUser();
  const target = landingPath(user);
  useDocumentTitle(target ? null : 'No access');

  if (target) return <Navigate to={target} replace />;

  return (
    <EmptyState
      className="flex-1"
      title="Your account has no pages yet"
      description={
        user.permissions.includes('attendance:self') && !user.employee
          ? 'Your login is not linked to an employee record yet. Ask an administrator to link it so you can record attendance.'
          : 'No role with page access has been assigned to your account. Ask an administrator to assign you a role.'
      }
    />
  );
}

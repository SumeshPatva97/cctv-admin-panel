import { useState, type ReactNode } from 'react';
import { QueryClientProvider, type QueryClient } from '@tanstack/react-query';
import { Toaster } from '@/components/ui/Toaster';
import { TooltipProvider } from '@/components/ui/Tooltip';
import { RealtimeProvider } from '@/services/realtime/RealtimeProvider';
import { createQueryClient } from '@/services/query/queryClient';
import { AuthProvider } from '@/state/auth/AuthProvider';

/**
 * Global providers, in dependency order: server-state cache → session → realtime → UI.
 * Tests pass their own `queryClient` (see `src/test/render.tsx`).
 */
export function AppProviders({ children, queryClient }: { children: ReactNode; queryClient?: QueryClient }) {
  const [client] = useState(() => queryClient ?? createQueryClient());

  return (
    <QueryClientProvider client={client}>
      <AuthProvider>
        <RealtimeProvider>
          <TooltipProvider delayDuration={300}>
            {children}
            <Toaster />
          </TooltipProvider>
        </RealtimeProvider>
      </AuthProvider>
    </QueryClientProvider>
  );
}

import { createFileRoute, redirect } from '@tanstack/react-router';
import { isUnauthorized } from '@/api/client';
import { meQueryOptions } from '@/api/session';
import { AppShell } from '@/components/app-shell';
import { SessionError } from '@/components/session-error';

// Hiding routes is not the authorization barrier: the API authorizes every call.
export const Route = createFileRoute('/_authenticated')({
  beforeLoad: async ({ context, location }) => {
    try {
      await context.queryClient.query({ ...meQueryOptions, staleTime: 'static' });
    } catch (error) {
      if (isUnauthorized(error)) throw redirect({ to: '/', search: { returnTo: location.href } });
      throw error;
    }
  },
  errorComponent: SessionError,
  component: AppShell,
});

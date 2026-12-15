import { productName } from '@app/platform/contracts';
import { createFileRoute, redirect } from '@tanstack/react-router';
import { z } from 'zod';
import { isUnauthorized } from '@/api/client';
import { meQueryOptions } from '@/api/session';
import { SessionError } from '@/components/session-error';
import { Alert, AlertDescription } from '@/components/ui/alert';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';

const loginErrorMessages = {
  not_registered: 'Tu cuenta no está registrada en ninguna entidad.',
  failed: 'No se pudo iniciar sesión. Intenta de nuevo.',
  email_not_verified:
    'Tu correo no está verificado. Verifícalo con tu proveedor de identidad e intenta de nuevo.',
} as const;

// An unknown login_error is dropped, never echoed; "//host" and "/\host" would leave the origin.
const searchSchema = z.object({
  login_error: z
    .enum(['not_registered', 'failed', 'email_not_verified'])
    .optional()
    .catch(undefined),
  returnTo: z
    .string()
    .regex(/^\/(?![/\\])/)
    .optional()
    .catch(undefined),
});

export const Route = createFileRoute('/')({
  validateSearch: searchSchema,
  beforeLoad: async ({ context }) => {
    const actor = await context.queryClient
      .query({ ...meQueryOptions, staleTime: 'static' })
      .catch((error: unknown) => {
        if (isUnauthorized(error)) return null;
        throw error;
      });
    if (actor) throw redirect({ to: '/home' });
  },
  errorComponent: SessionError,
  component: SignInPage,
});

function SignInPage() {
  const { login_error: loginError, returnTo } = Route.useSearch();
  const loginHref = `/api/auth/login?${new URLSearchParams({ returnTo: returnTo ?? '/home' }).toString()}`;
  return (
    <main className="flex min-h-svh items-center justify-center p-4">
      <Card className="w-full max-w-sm">
        <CardHeader>
          <CardTitle>{productName}</CardTitle>
          <CardDescription>Plataforma de gestión de control interno</CardDescription>
        </CardHeader>
        <CardContent className="flex flex-col gap-4">
          {loginError && (
            <Alert variant="destructive">
              <AlertDescription>{loginErrorMessages[loginError]}</AlertDescription>
            </Alert>
          )}
          <Button asChild>
            <a href={loginHref}>Iniciar sesión</a>
          </Button>
        </CardContent>
      </Card>
    </main>
  );
}

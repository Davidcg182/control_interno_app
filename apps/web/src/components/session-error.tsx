import { type ErrorComponentProps, useRouter } from '@tanstack/react-router';
import { ApiProblem } from '@/api/client';
import { Alert, AlertDescription, AlertTitle } from '@/components/ui/alert';
import { Button } from '@/components/ui/button';

export function SessionError({ error }: ErrorComponentProps) {
  const router = useRouter();
  const correlationId = error instanceof ApiProblem ? error.correlationId : null;
  return (
    <main className="mx-auto flex max-w-md flex-col gap-4 p-8">
      <Alert variant="destructive">
        <AlertTitle>No se pudo cargar tu sesión.</AlertTitle>
        {correlationId && <AlertDescription>Código para soporte: {correlationId}</AlertDescription>}
      </Alert>
      <Button
        className="self-start"
        onClick={() => {
          void router.invalidate();
        }}
      >
        Reintentar
      </Button>
    </main>
  );
}

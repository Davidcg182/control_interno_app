import { useMutation } from '@tanstack/react-query';
import { useRouteContext } from '@tanstack/react-router';
import { LogOut } from 'lucide-react';
import { logout } from '@/api/session';
import { Button } from '@/components/ui/button';

export function LogoutButton() {
  const { navigateExternal } = useRouteContext({ from: '__root__' });
  const signOut = useMutation({
    mutationFn: logout,
    onSuccess: ({ logoutUrl }) => {
      navigateExternal(logoutUrl);
    },
  });
  return (
    <div className="flex items-center gap-3">
      {signOut.isError && (
        <p role="alert" className="text-sm text-destructive">
          No se pudo cerrar la sesión. Intenta de nuevo.
        </p>
      )}
      <Button
        variant="outline"
        size="sm"
        disabled={signOut.isPending || signOut.isSuccess}
        onClick={() => {
          signOut.mutate();
        }}
      >
        <LogOut aria-hidden />
        Cerrar sesión
      </Button>
    </div>
  );
}

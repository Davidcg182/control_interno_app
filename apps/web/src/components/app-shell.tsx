import { productName } from '@app/platform/contracts';
import { Link, Outlet } from '@tanstack/react-router';
import { useActor } from '@/api/session';
import { LogoutButton } from './logout-button';
import { ModuleNav } from './module-nav';
import { ReminderBell } from './reminder-bell';

export function AppShell() {
  const { displayName } = useActor();
  return (
    <div className="min-h-svh">
      <header className="border-b">
        <div className="mx-auto flex max-w-5xl flex-wrap items-center gap-x-6 gap-y-2 px-4 py-3">
          <Link to="/home" className="font-semibold">
            {productName}
          </Link>
          <ModuleNav />
          <div className="ml-auto flex flex-wrap items-center gap-2">
            <span className="text-sm text-muted-foreground">{displayName}</span>
            <ReminderBell />
            <LogoutButton />
          </div>
        </div>
      </header>
      <main className="mx-auto max-w-5xl px-4 py-8">
        <Outlet />
      </main>
    </div>
  );
}

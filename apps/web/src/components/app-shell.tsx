import { Link, Outlet } from '@tanstack/react-router';
import { LogoutButton } from './logout-button';
import { ModuleNav } from './module-nav';
import { ReminderBell } from './reminder-bell';

export function AppShell() {
  return (
    <div className="min-h-svh">
      <header className="border-b">
        <div className="mx-auto flex max-w-5xl items-center gap-6 px-4 py-3">
          <Link to="/home" className="font-semibold">
            Control Interno
          </Link>
          <ModuleNav />
          <div className="ml-auto flex items-center gap-2">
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

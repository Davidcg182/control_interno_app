import { createFileRoute, Link } from '@tanstack/react-router';
import { useActor } from '@/api/session';
import { useHomeSummary } from '@/api/use-home-summary';
import { HomeProgress } from '@/components/home-progress';
import { HomeTasks } from '@/components/home-tasks';
import { Card, CardHeader, CardTitle } from '@/components/ui/card';
import { visibleModules } from '@/modules/registry';

export const Route = createFileRoute('/_authenticated/home')({ component: HomePage });

function HomePage() {
  const modules = visibleModules(useActor());
  const summary = useHomeSummary();
  return (
    <section className="flex flex-col gap-6">
      <h1 className="text-2xl font-semibold">Inicio</h1>
      <HomeTasks summary={summary} />
      <HomeProgress summary={summary} />
      {modules.length === 0 ? (
        <p className="text-muted-foreground">No tienes módulos asignados.</p>
      ) : (
        <ul className="grid gap-4 sm:grid-cols-2">
          {modules.map(({ label, icon: Icon, to }) => (
            <li key={to}>
              <Link to={to}>
                <Card className="transition-colors hover:bg-muted">
                  <CardHeader>
                    <CardTitle className="flex items-center gap-2">
                      <Icon aria-hidden className="size-5" />
                      {label}
                    </CardTitle>
                  </CardHeader>
                </Card>
              </Link>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}

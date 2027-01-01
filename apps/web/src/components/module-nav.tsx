import { Link } from '@tanstack/react-router';
import { useActor } from '@/api/session';
import { visibleModules } from '@/modules/registry';

export function ModuleNav() {
  const modules = visibleModules(useActor());
  return (
    <nav aria-label="Módulos">
      <ul className="flex flex-wrap gap-1">
        {modules.map(({ label, icon: Icon, to }) => (
          <li key={to}>
            <Link
              to={to}
              className="flex items-center gap-2 rounded-md px-3 py-1.5 text-sm hover:bg-muted"
              activeProps={{ className: 'bg-muted font-medium' }}
            >
              <Icon aria-hidden className="size-4" />
              {label}
            </Link>
          </li>
        ))}
      </ul>
    </nav>
  );
}

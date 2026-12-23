import type { LinkProps } from '@tanstack/react-router';
import { Building2, ClipboardList, type LucideIcon, Scale, Users } from 'lucide-react';

/** How the web shows a module; `key` is the module key the API lists in `actor.modules`. */
export interface ModuleEntry {
  key: string;
  label: string;
  icon: LucideIcon;
  to: NonNullable<LinkProps['to']>;
}

export const moduleRegistry: readonly ModuleEntry[] = [
  { key: 'audits', label: 'Auditorías', icon: ClipboardList, to: '/audits' },
  { key: 'platform', label: 'Equipo', icon: Users, to: '/team' },
  { key: 'operator', label: 'Entidades', icon: Building2, to: '/entities' },
  { key: 'regulations', label: 'Normas', icon: Scale, to: '/regulations' },
];

export const visibleModules = (actorModules: readonly string[]) =>
  moduleRegistry.filter((entry) => actorModules.includes(entry.key));

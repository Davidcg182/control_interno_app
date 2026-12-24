import type { ActorDto } from '@app/platform/contracts';
import type { LinkProps } from '@tanstack/react-router';
import { Building2, ClipboardList, FileText, type LucideIcon, Scale, Users } from 'lucide-react';

/** How the web shows a module; `key` is the module key the API lists in `actor.modules`. */
export interface ModuleEntry {
  key: string;
  // For a screen that not everyone in the module may open.
  capability?: string;
  label: string;
  icon: LucideIcon;
  to: NonNullable<LinkProps['to']>;
}

export const moduleRegistry: readonly ModuleEntry[] = [
  { key: 'audits', label: 'Auditorías', icon: ClipboardList, to: '/audits' },
  { key: 'platform', label: 'Equipo', icon: Users, to: '/team' },
  {
    key: 'platform',
    capability: 'platform:form_template:read',
    label: 'Formatos',
    icon: FileText,
    to: '/form-templates',
  },
  { key: 'operator', label: 'Entidades', icon: Building2, to: '/entities' },
  { key: 'regulations', label: 'Normas', icon: Scale, to: '/regulations' },
];

export const visibleModules = ({ modules, capabilities }: ActorDto) =>
  moduleRegistry.filter(
    ({ key, capability }) =>
      modules.includes(key) && (!capability || capabilities.includes(capability)),
  );

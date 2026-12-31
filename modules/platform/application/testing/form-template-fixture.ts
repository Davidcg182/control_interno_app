import { newId } from '@app/kernel/id';
import type { DesignTag } from '../../domain/form-design.ts';
import type { Actor } from '../actor.ts';
import type { FormTemplateDeps } from '../form-template-support.ts';
import type { RenderFormDeps } from '../render-form.ts';
import {
  registerFormTemplateVersion,
  type RegisterFormTemplateVersionInput,
} from '../register-form-template-version.ts';
import { createInMemoryFormTemplates } from './in-memory-form-templates.ts';
import { createTeamFixture } from './team-fixture.ts';

export const design = new TextEncoder().encode('docx bytes');

export const designTags: DesignTag[] = [
  { name: 'auditTitle', kind: 'value', children: [] },
  { name: 'findings', kind: 'section', children: [{ name: 'title', kind: 'value', children: [] }] },
];

// Two entities with their head of control and a design of two fields; today is 2026-06-15.
export async function createFormTemplateFixture() {
  const team = createTeamFixture();
  const entityId = await team.plantTeamEntity('Alcaldía');
  const head = await team.plantMember(entityId, 'Jefe de Control', 'jefa');
  const otherHead = await team.plantMember(
    await team.plantTeamEntity('Gobernación'),
    'Jefe de Control',
    'otro',
  );
  const templates = createInMemoryFormTemplates();
  templates.designHasTags(designTags);
  const deps = {
    templates: templates.repository,
    designs: templates.designs,
    inspector: templates.inspector,
    definitions: templates.definitions,
    renderer: templates.renderer,
    pdf: templates.pdf,
    activityLog: team.platform.activityLog,
    policy: team.deps.policy,
    today: () => '2026-06-15',
  } satisfies FormTemplateDeps & RenderFormDeps;
  const register = (overrides: Partial<RegisterFormTemplateVersionInput> = {}) =>
    registerFormTemplateVersion(deps, {
      actor: head,
      versionId: newId(),
      code: 'FO-EM-05',
      formVersion: '02',
      title: '  Informe de auditoría  ',
      effectiveFrom: '2024-09-09',
      sourceFile: 'FO-EM-05.docx',
      design,
      ...overrides,
    });
  const planted = async (overrides: Partial<RegisterFormTemplateVersionInput> = {}) => {
    const registered = await register(overrides);
    if (!registered.ok) throw new Error(registered.error);
    return registered.value.versionId;
  };
  const withoutForms: Actor[] = [
    await team.plantMember(entityId, 'Auditor', 'auditor'),
    await team.plantMember(entityId, 'Auxiliar', 'auxiliar'),
    await team.plantOperator(),
  ];
  const entries = () =>
    team.platform.store.activityEntries.filter((e) =>
      e.action.startsWith('platform:form_template:'),
    );
  return {
    deps,
    templates,
    entityId,
    head,
    otherHead,
    withoutForms,
    register,
    planted,
    entries,
    team,
  };
}

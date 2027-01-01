import { useQuery } from '@tanstack/react-query';
import { auditOverviewQueryOptions } from './audits';
import { regulationRequestsQueryOptions } from './entity-regulations';
import { formTemplatesQueryOptions } from './form-templates';
import { pendingRequestsQueryOptions } from './regulations';
import { useActor } from './session';
import { teamQueryOptions } from './team';

/** What the home shows, in parallel: without its capability a query is never sent. */
export function useHomeSummary() {
  const { capabilities } = useActor();
  const can = (...needed: string[]) => ({ enabled: needed.every((c) => capabilities.includes(c)) });
  return {
    audits: useQuery({ ...auditOverviewQueryOptions, ...can('audits:audit:read') }),
    team: useQuery({
      ...teamQueryOptions,
      ...can('platform:user:read', 'platform:user:invite'),
    }),
    forms: useQuery({ ...formTemplatesQueryOptions, ...can('platform:form_template:read') }),
    requests: useQuery({ ...regulationRequestsQueryOptions, ...can('regulations:request:read') }),
    pendingRequests: useQuery({
      ...pendingRequestsQueryOptions,
      ...can('regulations:request:resolve'),
    }),
  };
}

export type HomeSummary = ReturnType<typeof useHomeSummary>;

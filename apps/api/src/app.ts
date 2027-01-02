import type { Writable } from 'node:stream';
import type { AccessPolicy } from '@app/platform/application';
import Fastify, { type FastifyRequest, LogController } from 'fastify';
import {
  serializerCompiler,
  validatorCompiler,
  type ZodTypeProvider,
} from 'fastify-type-provider-zod';
import type { Config } from './config.ts';
import { healthRoutes } from './health-routes.ts';
import type { IdentityProvider } from './identity/identity-provider.ts';
import {
  annualAuditPlanRoutes,
  type AnnualAuditPlanRouteUseCases,
} from './modules/audits/annual-audit-plan-routes.ts';
import {
  type AuditRegulationRouteUseCases,
  auditRegulationRoutes,
} from './modules/audits/audit-regulation-routes.ts';
import {
  auditChecklistRoutes,
  type AuditChecklistRouteUseCases,
} from './modules/audits/audit-checklist-routes.ts';
import {
  type AuditPlanApprovalRouteUseCases,
  auditPlanApprovalRoutes,
} from './modules/audits/audit-plan-approval-routes.ts';
import {
  auditPlanRoutes,
  type AuditPlanRouteUseCases,
} from './modules/audits/audit-plan-routes.ts';
import {
  auditPlanSuggestionRoutes,
  type AuditPlanSuggestionRouteUseCases,
} from './modules/audits/audit-plan-suggestion-routes.ts';
import { type AuditRouteUseCases, auditRoutes } from './modules/audits/audit-routes.ts';
import {
  type ParticipantRouteUseCases,
  participantRoutes,
} from './modules/audits/participant-routes.ts';
import { authRoutes } from './modules/platform/auth-routes.ts';
import {
  type FormTemplateRouteUseCases,
  formTemplateRoutes,
} from './modules/platform/form-template-routes.ts';
import { meRoutes } from './modules/platform/me-routes.ts';
import { type OperatorRouteUseCases, operatorRoutes } from './modules/platform/operator-routes.ts';
import { type ReminderRouteUseCases, reminderRoutes } from './modules/platform/reminder-routes.ts';
import { type TeamRouteUseCases, teamRoutes } from './modules/platform/team-routes.ts';
import {
  type EntityDocumentRouteUseCases,
  entityDocumentRoutes,
} from './modules/regulations/entity-document-routes.ts';
import {
  type OperatorRegulationRouteUseCases,
  operatorRegulationRoutes,
} from './modules/regulations/operator-regulation-routes.ts';
import {
  type RegulationRouteUseCases,
  regulationRoutes,
} from './modules/regulations/regulation-routes.ts';
import { correlationId, correlationIdOf } from './plugins/correlation-id.ts';
import { problemDetails } from './plugins/problem-details.ts';
import { security } from './plugins/security.ts';
import { session, type SessionUseCases } from './plugins/session.ts';

export interface AppDeps {
  config: Pick<Config, 'publicOrigin' | 'cookieSecret' | 'logLevel' | 'trustProxy'>;
  identityProvider: IdentityProvider;
  sessions: SessionUseCases;
  accessPolicy: AccessPolicy;
  auditPlan: AuditPlanRouteUseCases &
    AuditPlanSuggestionRouteUseCases &
    AuditPlanApprovalRouteUseCases;
  checklist: AuditChecklistRouteUseCases;
  annualAuditPlans: AnnualAuditPlanRouteUseCases;
  audits: AuditRouteUseCases & AuditRegulationRouteUseCases & ParticipantRouteUseCases;
  reminders: ReminderRouteUseCases;
  team: TeamRouteUseCases;
  operator: OperatorRouteUseCases;
  formTemplates: FormTemplateRouteUseCases;
  regulations: RegulationRouteUseCases & OperatorRegulationRouteUseCases;
  documents: EntityDocumentRouteUseCases;
  logStream?: Writable;
}

// Queries that never reach the logs: the authorization code of the callback, and the name and the
// data of an uploaded file.
const privateQueries = [
  '/api/auth/callback',
  '/api/operator/regulations',
  '/api/form-templates',
  '/api/regulations/documents',
];
const withoutPrivateQuery = (url: string) =>
  privateQueries.some((path) => url.startsWith(path)) ? (url.split('?')[0] ?? url) : url;

export function buildApp(deps: AppDeps) {
  const { config } = deps;
  const app = Fastify({
    logger: {
      level: config.logLevel,
      ...(deps.logStream ? { stream: deps.logStream } : {}),
      redact: {
        paths: ['req.headers.cookie', 'req.headers.authorization', 'res.headers["set-cookie"]'],
        censor: '[redacted]',
      },
      serializers: {
        req: (request: FastifyRequest) => ({
          method: request.method,
          url: withoutPrivateQuery(request.url),
          remoteAddress: request.ip,
        }),
      },
    },
    genReqId: correlationIdOf,
    requestIdHeader: false,
    logController: new LogController({ requestIdLogLabel: 'correlationId' }),
    bodyLimit: 100 * 1024,
    trustProxy: config.trustProxy,
  }).withTypeProvider<ZodTypeProvider>();

  app.setValidatorCompiler(validatorCompiler);
  app.setSerializerCompiler(serializerCompiler);

  // Order matters: the 404 handler of problemDetails uses the rate limiter that security registers.
  app.register(correlationId);
  app.register(security, { publicOrigin: config.publicOrigin });
  app.register(problemDetails);
  app.register(session, {
    cookieSecret: config.cookieSecret,
    sessions: deps.sessions,
    accessPolicy: deps.accessPolicy,
  });

  app.register(healthRoutes);
  app.register(authRoutes, {
    publicOrigin: config.publicOrigin,
    identityProvider: deps.identityProvider,
    sessions: deps.sessions,
  });
  app.register(meRoutes);
  app.register(teamRoutes, { team: deps.team });
  app.register(operatorRoutes, { operator: deps.operator });
  app.register(formTemplateRoutes, { formTemplates: deps.formTemplates });
  app.register(regulationRoutes, { regulations: deps.regulations });
  app.register(entityDocumentRoutes, { documents: deps.documents });
  app.register(operatorRegulationRoutes, { regulations: deps.regulations });
  app.register(auditRoutes, { audits: deps.audits });
  app.register(auditRegulationRoutes, { audits: deps.audits });
  app.register(auditPlanRoutes, { auditPlan: deps.auditPlan });
  app.register(auditPlanSuggestionRoutes, { auditPlan: deps.auditPlan });
  app.register(auditPlanApprovalRoutes, { auditPlan: deps.auditPlan });
  app.register(auditChecklistRoutes, { checklist: deps.checklist });
  app.register(annualAuditPlanRoutes, { annualAuditPlans: deps.annualAuditPlans });
  app.register(participantRoutes, { audits: deps.audits });
  app.register(reminderRoutes, { reminders: deps.reminders });
  return app;
}

export type App = ReturnType<typeof buildApp>;

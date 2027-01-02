# @app/web

SPA (aplicación de una sola página) de la plataforma: React 19 + Vite 8, TanStack Router (rutas por
archivo) y TanStack Query, Tailwind 4 y shadcn/ui. Inicia sesión por el BFF de la API y arma la
navegación con los módulos del actor. El porqué del diseño: `docs/diseno/006-F0-06-shell-web.md`;
las reglas de seguridad: `docs/diseno/000-D0-6-seguridad-base.md`.

## Reglas

- **Solo importa `contracts`** de los módulos (`@app/platform/contracts`, `@app/audits/contracts`, `@app/regulations/contracts`); la regla
  `web-only-contracts` de `pnpm boundaries` lo verifica. Nada de `application`, `infrastructure` ni
  `packages/`.
- **Ningún token en el navegador**: la sesión es la cookie `__Host-session` (`HttpOnly`) que pone la
  API. La web no usa `localStorage` ni `sessionStorage` para datos de sesión.
- **Toda respuesta se valida** con el esquema Zod del contrato; si no cumple, es un error
  (`ApiProblem` con `code: 'invalid_response'`) y la web falla cerrado.
- **Ocultar no es autorizar**: la navegación oculta lo que el actor no ve, pero la barrera es la API.
- Textos de interfaz en español; identificadores y rutas en inglés (`docs/glosario.md` § Web).

## Qué hay

| Ruta | Qué es |
|---|---|
| `src/main.tsx` | Arranque: `createApp` con `navigateExternal = window.location.assign` |
| `src/app.tsx` | `createApp({ navigateExternal, history? })` → `{ router, queryClient }` y `<App />`. Un 401 sobre datos que ya estaban cargados (sesión vencida o revocada) limpia la caché y vuelve a `/` |
| `src/router-context.ts` | Contexto del router: `queryClient` y `navigateExternal` |
| `src/api/client.ts` | `getJson` / `postJson` / `putJson` / `patchJson(path, schema, { body?, headers? })` y `deleteResource(path)` (espera 204) del mismo origen (cuerpo JSON con `content-type: application/json`, o un `File` tal cual, con su tipo; `src/api/uploads.ts` se lo fija, porque un equipo sin Word lo deja vacío) y `ApiProblem` (`status`, `code`, `correlationId` de la cabecera `x-correlation-id` y `extensions`, los demás miembros del problema) |
| `src/api/use-home-summary.ts` | `useHomeSummary()`: las cinco consultas de Inicio en paralelo, cada una con `enabled` según la capacidad. Lo que cuenta es `isEnabled`: una desactivada sigue en `pending`. `src/lib/home-summary.ts` separa lo pendiente de lo que está en espera |
| `src/api/audits.ts` | `auditsQueryOptions`, `auditOverviewQueryOptions`, `auditQueryOptions(id)` (sin consultas al enfocar la ventana), `createAudit({ title, leadUserId }, idempotencyKey)`, `leadCandidatesQueryOptions`, `assignLead`, los participantes (`auditParticipantsQueryOptions`, `addParticipant`, `removeParticipant`), las normas (`auditRegulationsQueryOptions`, `changeAuditRegulations`), el plan (`auditPlanQueryOptions`, `saveAuditPlan`, `downloadAuditPlan`), su aprobación (`approveAuditPlan`, `addSignedPlanDocument`, `startPlanVersion`, `downloadPlanDocument`), sus sugerencias (`planSuggestionsQueryOptions`, `suggestAuditPlan`, `rejectPlanSuggestion`; las une `use-plan-suggestions.ts`) y las etiquetas en español del tipo, del papel y de los pasos con su estado |
| `src/api/checklists.ts` | `checklistQueryOptions` (sin consultas en bucle ni al enfocar), `addChecklistItem`, `changeChecklistItem`, `moveChecklistItem`, `removeChecklistItem` (las cuatro responden la lista al día), `downloadChecklist` y las etiquetas de las fases |
| `src/api/annual-audit-plans.ts` | `annualAuditPlansQueryOptions`, `uploadAnnualAuditPlan`, `annulAnnualAuditPlan` (las dos responden la lista al día) y `downloadAnnualAuditPlan` |
| `src/api/team.ts` | `teamQueryOptions`, `inviteMember`, `revokeInvitation`, `changeMemberRole`, `setMemberStatus` y `memberStateLabel` |
| `src/api/entities.ts` | `entitiesQueryOptions`, `inviteEntity`, `inviteHead`, `resendHeadInvitation`, `revokeHeadInvitation`, `setEntityStatus` (operador) |
| `src/api/regulations.ts` | `regulationsQueryOptions` (consulta cada 5 s **solo** mientras haya una carga en curso), `versionComparisonQueryOptions(id)` y las acciones del operador sobre las normas |
| `src/api/entity-regulations.ts` | Las del Jefe: `regulationsInForceQueryOptions`, `regulationRequestsQueryOptions`, `createRequest` y `cancelRequest` |
| `src/api/form-templates.ts` | `formTemplatesQueryOptions`, `inspectionQueryOptions` (lee el .docx elegido sin guardar), `registerFormVersion` y `annulFormVersion` |
| `src/api/entity-documents.ts` | `entityDocumentsQueryOptions`, `registerDocument`, `retireDocument` y `annulDocumentEvent` |
| `src/api/use-attempt-key.ts` | `useAttemptKey()`: la misma `Idempotency-Key` al reintentar los mismos datos, otra si cambian |
| `src/api/reminders.ts` | `reminderNoticesQueryOptions` (clave `['reminders']`, sin consultas en bucle ni al enfocar), `reminderQueryOptions(subject)` (un 404 es `null`), `scheduleReminder`, `completeReminder` y `noticeText` |
| `src/api/session.ts` | `meQueryOptions` (`GET /api/me`, sin consultas en bucle ni al enfocar la ventana), `useActor()` y `logout()` |
| `src/lib/format-day.ts` | `formatDay`: una fecha `YYYY-MM-DD` en español, en UTC para que no se corra un día |
| `src/routes/` | Rutas por archivo; el plugin genera `src/routeTree.gen.ts` (versionado, fuera de ESLint y Prettier) |
| `src/modules/registry.ts` | `moduleRegistry`: clave del módulo → etiqueta, ícono y ruta; una entrada puede pedir además una capacidad (`Formatos`) |
| `src/components/` | Marco (`AppShell`, `ModuleNav`, `ReminderBell`, `LogoutButton`), los de Inicio (`HomeTasks`, `HomeProgress`, `HomeList`), `ReminderDialog`, `AuditTimeline`, `AuditParticipants`, `AuditRegulationsForm`, `AuditRegulationsSummary`, los del plan (`AuditPlanForm`, `AuditPlanCriteria`, `AuditPlanAgenda`, `AuditPlanDownload`, `AuditPlanSuggest`, `PlanSuggestionCards`, `AuditPlanApproval`, `ApprovePlanDialog`, `SignaturePad`, `AuditPlanVersions`), `ConfirmDialog` (antes de perder algo), `TeamProblem`, `InvitationEmailStatus`, los de "Normas" (`AddRegulationForm`, `RegulationCard`, `RegulationProblem`; `CorpusAdministration`, `PendingRequests` y `ChangeArticlesDialog` del operador; `EntityRegulations` y `EntityDocuments` del Jefe), `FormVersionForm`, `DocumentVersionForm`, `DecisionDialog` (fecha y motivo antes de decidir), `FileField`, `FormField`, `NoAccess`, `SessionError`; `ui/` son los de shadcn |
| `e2e/` | Playwright contra Keycloak, Postgres, API y Vite reales (`pnpm e2e`) |

## Rutas

| Ruta | Qué muestra |
|---|---|
| `/` | Sin sesión: "Iniciar sesión" (enlace a `/api/auth/login?returnTo=…`) y el aviso de `login_error` (`not_registered`, `failed`, `email_not_verified`; otro valor se ignora). Con sesión, redirige a `/home` |
| `_authenticated` | Diseño sin segmento: exige sesión en `beforeLoad` (sin sesión → `/?returnTo=<ruta>`) y pinta el marco |
| `/home` | "Por hacer" (pendientes por grupo, de a 5, cada uno con enlace a donde se resuelve, o "Estás al día.") y "Cómo va" (auditorías por paso, invitaciones sin aceptar y solicitudes de normas). Cada consulta sale solo con su capacidad; si una falla, lo dice con su código y las demás se ven. Debajo, los módulos visibles o "No tienes módulos asignados." |
| `/audits` | Auditorías que el actor ve (título, paso actual, tipo, papel y fecha) o "Aún no tienes auditorías."; botón "Nueva auditoría" solo con `audits:audit:create`; "Plan anual" solo con `audits:annual_plan:read` |
| `/audits/annual-plans` | "Plan anual" (`AnnualAuditPlans`), solo con `audits:annual_plan:read`: el vigente de cada año, "Ver historial", descargar, anular y subir un PDF |
| `/audits/new` | Solo con `audits:audit:create` ("Sin acceso" sin ella). "Título", "Auditor líder" (obligatorio, sin preselección) y "Crear auditoría". Cada intento lleva una `Idempotency-Key` (`useAttemptKey`): "Reintentar" reenvía la misma clave; otros datos, otra. Al crear, siembra el detalle en la caché, descarta la lista (para no mostrar una copia sin la auditoría nueva) y navega a sus normas |
| `/audits/$auditId` | Título, tipo, papel del actor y fecha; un 404 muestra "No encontramos esta auditoría.". Botón "Programar recordatorio" o "Recordatorio: vence el …", que abre `ReminderDialog`; lista de participantes y, para quien puede compartir, agregar y quitar; con `canAssignLead`, "Cambiar auditor líder" (`lead-select.tsx`). Quien solo lee ve "No participas". "Pasos" (`AuditTimeline`): los seis con su estado. Los dos primeros son enlaces al plan y a la lista; los otros cuatro avisan "Disponible próximamente". Son botones con `aria-disabled`, no `disabled`, para que reciban foco; el aviso es un `Tooltip` controlado que se abre también al tocar. "Normas": la lista o el aviso "Faltan las normas", y el enlace a su pantalla |
| `/audits/$auditId/regulations` | Normas de la auditoría (`audits_.$auditId.regulations.tsx`, fuera del anidamiento del detalle): casillas con las vigentes; las que agregó otra persona o usa un criterio del plan, bloqueadas. "Guardar normas" envía solo lo que cambia y vuelve al detalle; "Elegir después" sale sin elegir. Si la lista estaba desactualizada (400, 403 o 409), lo explica y la recarga. Quien no edita, solo la ve; con el plan aprobado nadie las cambia, y dice por qué |
| `/audits/$auditId/plan` | El FO-EM-03 en el orden del formato. Lo editan el Jefe y el líder; los demás ven lo mismo sin controles. "Guardar plan" es explícito, sin autoguardado. Si otra persona guardó antes, dice quién, deja en pantalla lo escrito y ofrece "Cargar la versión guardada", con confirmación. Salir o cerrar la pestaña con cambios pide confirmación. "Sugerir con IA" parte de lo guardado y dice qué falta; cada sugerencia aparece bajo su campo con Aceptar (agrega al final, no reemplaza), Editar y Rechazar, y cuenta como usada al guardar. "Documento del plan": Word y PDF, desactivados sin normas o con cambios sin guardar; solo en borrador. "Aprobación del plan": lo que falta, con enlace a cada campo; "Aprobar plan" abre el diálogo con una casilla por firma del formato. Un rechazo que dice que lo visto ya no es cierto cierra el diálogo y relee el plan; uno pasajero lo deja abierto con las firmas. Aprobado: descargar el PDF, las firmas que faltan, subir el firmado y crear una versión nueva. "Versiones anteriores" |
| `/audits/$auditId/checklist` | El FO-EM-04 (`AuditChecklist`), en una columna y con controles de 44 px, pensado para celular: las cuatro fases con su conteo. Una pregunta se escribe a la vez, en su sitio y con "Guardar pregunta"; al agregar queda lista la siguiente con el mismo criterio. "Subir" y "Bajar" conservan el foco. Si otra persona la cambió, muestra las dos versiones y ofrece "Guardar la mía" o "Dejar la guardada". Se pone al día al abrir, al guardar y con "Actualizar". En pausa, o sin permiso, solo se lee. `FormDownload` (Word y PDF) y `UnsavedChangesGuard` los comparte con el plan |
| `/team` | "Equipo": invitar (con la pista del correo oficial), miembros e invitaciones, cambiar rol, anular, deshabilitar y reactivar (con aviso y "Reintentar" si la cuenta del proveedor no siguió el cambio). Cada control sale solo con su capacidad; "Sin acceso" sin el módulo `platform` |
| `/form-templates` | "Formatos" (`platform:form_template:read`): por formato, sus versiones con estado, firma y anulación; subir uno nuevo o su siguiente versión, viendo los campos y los cambios al elegir el archivo; anular la última |
| `/entities` | "Entidades" (operador): invitar una entidad con su primer Jefe; por entidad, sus Jefes con el estado de la invitación y del correo, invitar otro Jefe, reenviar y anular; dar de baja (con nota opcional) y reactivar, con aviso y "Reintentar" si alguna cuenta del proveedor no siguió el cambio. "Sin acceso" sin el módulo `operator` |
| `/regulations` | "Normas". **Jefe:** normas vigentes, "Solicitar un cambio", "Mis solicitudes" y "Documentos de tu entidad" (registrar, nueva versión, retirar y anular). **Operador** (`regulations:source:read`): "Solicitudes pendientes", "Por revisar", registrar una norma y una tarjeta por norma con su estado, historial, última carga y acciones (buscar cambios, cambiar artículos o subir el PDF, retirar, reactivar). `?recalibrate=<código>` avisa que falta recalibrar la búsqueda |
| `/regulations/versions/$versionId` | Solo con `regulations:source:read`. Qué cambia una versión frente a la última aprobada, artículo por artículo, y aprobar o descartar. El texto de la norma se pinta como texto, nunca como HTML |

Las seis rutas de `/audits` pintan "Sin acceso" si `audits` no está en `actor.modules`.

## Recordatorios

- **Campana** (`ReminderBell`, en el encabezado): "Avisos: N", la lista con el texto de cada aviso
  (enlace a la auditoría) y "Marcar como hecho". Consulta `GET /api/reminders` al cargar la app y tras
  cada cambio; nunca en bucle ni al enfocar la ventana (cada consulta despierta la base).
- **Diálogo** (`ReminderDialog({ subject })`): trae su propio botón y el recordatorio actual. Fecha con
  `<input type="date">` nativo (`min` en mañana; la API decide con la fecha de Colombia), aviso previo
  de 1 o 2 días, Guardar, Marcar como hecho (si existe) y Cancelar. Es reutilizable para otros objetos
  (Fase 1: al guardar o descargar el informe).
- Una fecha `YYYY-MM-DD` se formatea con `timeZone: 'UTC'`; el proyecto `web` de Vitest corre con
  `TZ=America/Bogota` para que una prueba atrape el día corrido en cualquier máquina.

## Agregar un módulo a la navegación

1. Una entrada en `moduleRegistry` con la clave que la API publica en `actor.modules`.
2. Sus rutas en `src/routes/_authenticated/<clave>/`; la página comprueba `actor.modules` y pinta
   `NoAccess` si no está.

## Desarrollo

`pnpm dev:web` (desde la raíz) sirve `http://localhost:5173` y reenvía `/api/*` a la API
(`127.0.0.1:3100`) sin `changeOrigin`, para que el `Origin` del navegador llegue intacto a la
verificación CSRF. `PUBLIC_ORIGIN` debe ser `http://localhost:5173`. Componentes nuevos de shadcn:
`pnpm dlx shadcn@4.23.1 add <componente>` dentro de `apps/web`.

## Probar

- `src/app.test.tsx`, `src/home.test.tsx`, `src/audits.test.tsx`, `src/annual-audit-plans.test.tsx`, `src/audit-regulations.test.tsx`, `src/audit-plan.test.tsx`, `src/audit-plan-suggestions.test.tsx`, `src/audit-plan-approval.test.tsx`, `src/audit-checklist.test.tsx`, `src/reminders.test.tsx`, `src/team.test.tsx`, `src/entities.test.tsx`, `src/regulations.test.tsx`, `src/entity-regulations.test.tsx`, `src/form-templates.test.tsx` y `src/entity-documents.test.tsx` (proyecto `web` de Vitest, jsdom): monta el router real con
  `createMemoryHistory` y responde la API con MSW (`src/test/setup.ts`, `server.use(...)` en cada
  prueba; `GET /api/reminders` y las consultas de Inicio responden vacío por defecto). Se prueba lo que el usuario ve y la solicitud que salió, no los componentes internos.
- `pnpm e2e`: el recorrido de sesión (`e2e/session.spec.ts`) el de crear una auditoría vacía
  (`e2e/audits.spec.ts`: el Jefe crea y asigna, ve los pasos, toca uno en un celular simulado, elige una norma y empieza el plan; el auditor suma otra norma y quita solo la suya, termina el plan y lo descarga, y el Jefe cambia el líder; y el del plan aprobado, mirando en cada punto lo pendiente en Inicio: firmar con mouse y con el dedo, aprobar, subir el firmado crear una versión nueva y, con ella aprobada, el auxiliar agrega una pregunta a 360 px y el líder la edita y descarga la lista; el formato base queda registrado como oficial mientras dura) y el de programar un recordatorio y marcarlo
  como hecho desde la campana (`e2e/reminders.spec.ts`) y el del equipo: invitar, activar la cuenta con el enlace del correo, compartir y
  no registrado (`e2e/team.spec.ts`) y el del operador (`e2e/operator.spec.ts`; de las normas, solo lectura, porque el corpus es inmutable; el Jefe solicita una y la anula; y la baja y reactivación de una entidad), con Keycloak real. Antes: `pnpm dev:up && pnpm db:setup &&
  pnpm db:seed` y, una vez, `pnpm --filter @app/web exec playwright install chromium`. Levanta la
  API y Vite si no están arriba. Lee `KEYCLOAK_AUDITOR_PASSWORD` del `.env`. Corre con un solo proceso: en paralelo supera el límite de solicitudes por minuto de la API. No corre en
  `pnpm check` ni en la integración continua (necesita Keycloak).

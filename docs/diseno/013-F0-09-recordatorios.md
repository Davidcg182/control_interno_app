# 013 · F0-09 · Recordatorios

**Fase:** 0 · **Fecha de cierre:** 2026-12-09 · **Tipo:** feature
**Módulos y rutas:** `modules/platform` (`domain/{calendar-date,reminder,form-template-version}.ts`,
`application/{ports,schedule-reminder,get-reminder,complete-reminder,list-reminder-notices,index}.ts`,
`application/testing/{in-memory-platform,fake-reminder-subjects,reminder-subjects-contract,reminder-fixture,index}.ts`,
`infrastructure/{platform.schema,drizzle-reminder-repository,index}.ts`, `contracts/index.ts`,
`README.md`), `packages/database/migrations/20261209224411_reminders`, `apps/api`
(`src/{app,server,composition-root,today-in}.ts`, `src/modules/platform/reminder-routes.ts`,
`src/testing/in-memory-deps.ts`, `README.md`), `apps/web` (`src/api/{client,reminders}.ts`,
`src/components/{app-shell,reminder-bell,reminder-dialog}.tsx`, `src/components/ui/{dialog,popover}.tsx`,
`src/routes/_authenticated/audits/$auditId.tsx`, `src/test/setup.ts`, `vitest.config.ts`,
`e2e/reminders.spec.ts`, `README.md`), `docs/glosario.md`.

## Qué entrega

El auditor programa sobre una auditoría en la que participa un recordatorio de "volver a revisar",
con la fecha y el aviso previo (1 o 2 días) que elige. Una campana en el encabezado muestra hasta
tres avisos: próxima a vencer, vence hoy y vencida, hasta marcarlo como hecho. Es la primera pieza de
notificaciones; el modal se reutiliza en la Fase 1 al guardar o descargar el informe. Se verificó con
Playwright y Keycloak reales, curl con dos entidades y un colega que no participa (404 cruzado, una
fila tras repetir el `PUT`) y `psql` como `app_runtime` (RLS).

## Decisiones

| Decisión | Motivo | Quién |
|---|---|---|
| Sin festivos ni días hábiles: el usuario elige un día que le sirva | Riesgo aceptado; el calendario entra con los recordatorios por defecto del jefe | Usuario |
| Recordatorio genérico de `platform` sobre un `subject` (tipo + id; hoy `audit`). `platform` pregunta por el puerto `ReminderSubjects` si el actor ve el objeto y cuál es su etiqueta, y guarda una copia de la etiqueta. Sin FK hacia el objeto | Plataforma por módulos: `platform` no importa a `audits`; la raíz conecta el puerto a `getAudit` (`reminderSubjectsOf`), con prueba de contrato contra el falso y contra el adaptador real | Usuario (opción b); forma técnica de Claude |
| `reminderSubjectsOf` es un `Record<ReminderSubjectType, …>` | Un tipo nuevo no compila hasta conectarlo; cualquier error del módulo dueño resuelve `null` (falla cerrado, 404) | Claude |
| Uno por usuario y objeto (`unique`); programar otra vez reprograma y conserva el `id`; marcar como hecho lo borra | Nota personal sin historial que auditar | Usuario |
| Cualquier fecha posterior a hoy en `America/Bogota`; la raíz da `today` (`todayIn`), el dominio recibe `YYYY-MM-DD` y calcula en UTC | El dominio no conoce zonas horarias ni la del proceso | Usuario (fecha); Claude (forma) |
| Aviso previo de 1 o 2 días, 1 por defecto (`check in (1, 2)` y tipo `EarlyNoticeDays`) | El modelo guarda los días como dato para los avisos por defecto del jefe | Usuario |
| Avisos calculados al leer (`noticeFor`, regla única para todo canal): `upcoming` desde `dueOn − días`, `due_today`, `overdue` hasta completarlo. Orden por `dueOn` (los vencidos quedan primero) | Sin trabajo programado ni consultas en bucle: Neon escala a cero. El trabajo diario futuro reutiliza `noticeFor` | Usuario (avisos); Claude (orden) |
| Sin capacidad propia: programar lo autoriza el objeto (`audits:audit:read` + participación, vía el puerto); leer y borrar lo propio solo exige sesión | `platform` aún no publica catálogo (F0-12); es dato personal del actor, como `/api/me` | Claude |
| `PUT`/`DELETE` por `(subjectType, subjectId)` sin `Idempotency-Key` | Ya son idempotentes por definición | Claude |
| `GET /api/reminders` en lugar de `/api/audits/reminders` | No depender de la prioridad de rutas fijas contra `/api/audits/:auditId` | Claude |
| Sin bitácora ni `RecordChange` | Nota personal, no una propuesta de la IA ni una decisión sobre un documento | Claude |
| Web: `<input type="date">` nativo, radios nativos, `Dialog` y `Popover` de shadcn (sin dependencias nuevas). `ReminderDialog({ subject })` trae su botón y su consulta | KISS; reutilizable en la Fase 1 con solo el objeto | Usuario delegó; Claude |
| La campana consulta al cargar la app y tras cada cambio, nunca en bucle ni al enfocar | Cada consulta despierta la base | Usuario |
| La fecha se formatea con `timeZone: 'UTC'`; Vitest web corre con `TZ=America/Bogota` | `new Date('YYYY-MM-DD')` es medianoche UTC: al oeste de UTC se veía el día anterior. Fijar la zona hace que la prueba lo atrape en cualquier máquina | Claude |

## Alternativas descartadas

- **Selector de fecha de shadcn (Calendar/DayPicker):** sin festivos no aporta y suma dependencias.
- **Crear el catálogo `platform:reminder:*`:** adelanta F0-12 sin consumidor.
- **Tiempo real (Durable Objects, Ably, Pusher) o trabajo diario que empuje avisos:** sin correo ni
  canal no hay nada que empujar; los avisos se calculan al abrir la app.
- **`if (subject.type !== 'audit') return null` en la raíz:** con un solo tipo es código muerto; el
  `Record` exhaustivo cierra igual y obliga a conectar los tipos nuevos.
- **Bitácora o historial del recordatorio:** ver Decisiones.

## Mediciones

- `pnpm e2e`: 3 pruebas en 3,9 s; `reminders.spec.ts`, 3,0 s.
- Log de la API tras la validación: 55 solicitudes a `/api/reminders`, 0 apariciones de títulos,
  fechas, `dueOn` o cookies.

## Desvíos del plan

- El falso de `ReminderSubjects` nació mínimo en la tarea 4 (los casos de uso lo necesitaban); la
  suite de contrato dio su rojo real con la capacidad `audits:audit:read`.
- `todayIn` quedó en `apps/api/src/today-in.ts` (probado aparte, con `now` inyectable para el reloj
  falso) en lugar de dentro de `composition-root.ts`.
- `ReminderView` lleva `id` (CA2 en el caso de uso); la API no lo expone.
- `shadcn add dialog` quiso sobrescribir `button.tsx`; se conservó el existente.

## Fuentes

- `docs/diseno/007-F0-07-auditoria-vacia.md` (puertos del consumidor, participación, 404 cruzado).
- `packages/database/README.md` § Crear una tabla (RLS, FK compuestas).
- Tipos de drizzle-orm 1.0.0-rc.6 (`onConflictDoUpdate`: `target`, `set`) y de Zod 4.6.7
  (`z.iso.date()`, que rechaza días inexistentes).
- `Intl.DateTimeFormat` con `America/Bogota` en Node 24, confirmado por `today-in.test.ts`.
- Precios de Cloudflare Durable Objects, Ably y Pusher (leídos el 09/12/2026, para descartar tiempo
  real).

## Queda abierto

- Festivos (Ley 51 de 1983) y días hábiles: con los recordatorios por defecto del jefe.
- Correo de avisos: F0-12. Trabajo diario (Cloud Scheduler → Cloud Run Job) que reutilice `noticeFor`.
- Recordatorios por defecto por formato, hasta tres avisos previos y avisos a otros actores: después
  del MVP.
- El modal al guardar o descargar el informe: Fase 1.
- Catálogo `platform:*` (F0-12): si llega antes de otro tipo de objeto, revisar la decisión de "sin
  capacidad propia".

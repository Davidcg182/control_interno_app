# 027 · F1-01 · Creación y asignación de auditorías por el Jefe

**Fase:** 1 · **Fecha de cierre:** 2026-12-30 · **Tipo:** feature
**Módulos y rutas:** `modules/audits`, `modules/platform` (`domain/activity-log-entry.ts`, bitácora), `apps/api`
(`modules/audits/audit-routes.ts`, `composition-root.ts`), `apps/web` (`routes/_authenticated/audits`, `components/lead-select.tsx`),
`packages/database` (migraciones `activity-log-details` y `audit-create-head-only`)

## Qué entrega

Solo el Jefe de Control crea auditorías, con auditor líder obligatorio (puede ser él mismo), puede cambiarlo después y
edita cualquier auditoría de su entidad sin participar en ella. Verificado por
HTTP real (401, 403, 400, 422, 404 entre entidades, reintentos) y por extremo a extremo: el Jefe crea y asigna, el auditor la ve como líder.

## Decisiones

| Decisión | Motivo | Quién |
|---|---|---|
| Cambiar el líder entra aquí; el anterior queda como acompañante | No pierde el acceso a lo que ya trabajó | Usuario |
| El Jefe participa en cualquier paso sin figurar en la auditoría: `audits:audit:update_all`, con migración a los roles de Jefe | Elabora el plan y elige las normas; no puede quedarse sin permisos al asignar a otro | Usuario (regla), Claude (capacidad) |
| El líder asignado puede terminar, aprobar y firmar un plan sin terminar | Ya puede editar; aprobación y firma llegan con F1-08 | Usuario |
| Asignable = usuario activo que puede editar auditorías; ni auxiliares ni invitados | El líder tiene que poder trabajar la auditoría | Usuario |
| No existe la auditoría sin líder | Título y líder obligatorios | Usuario |
| Cambiar el líder exige `audits:participant:assign_all`, sin capacidad nueva | Hoy solo la tiene el Jefe | Claude |
| La migración quita `audits:audit:create` a todo rol sin `platform:role:assign` | Cubre roles renombrados o propios; mismo criterio de Jefe que F0-21 | Claude |
| `details` en la bitácora, solo UUID | Dice quién quedó y quién estaba sin guardar nombres | Usuario (contenido), Claude (regla) |
| Si la bitácora falla al cambiar el líder, se restaura el anterior | Sin esto el reintento ve "sin cambios" y el cambio queda sin registro | Claude |
| El reintento de creación no vuelve a validar al líder | Pudo cambiar o quedar deshabilitado entre tanto | Claude |
| 422 idéntico para todo líder no asignable | No revela usuarios de otra entidad | Claude |
| La respuesta de creación se lee con `includeAll` | Un rol propio con `create` sin `read_all` habría recibido un 500 | Claude |
| Quitar un participante solo se registra si se borró algo | El repositorio ya no borra líderes; la bitácora no puede afirmar lo contrario | Claude |

## Alternativas descartadas

- **Quitar `create` al rol llamado "Auditor":** deja fuera los roles renombrados o propios.
- **Historial por fila (`RecordChange`) para el cambio de líder:** no se construye todavía; la bitácora basta (usuario).

## Mediciones

- Sin `select … for update` en `assignLead`, la prueba de cambios simultáneos falla 3 de 3 veces (`23505`, índice de un solo líder).
- Migración sobre la base local: roles Auditor con `audits:audit:create`, de 33 a 0; `update` y `participant:assign` sin cambios (33);
  los 33 Jefes la conservan.

## Desvíos del plan

- No estaban en el plan: la lectura con `includeAll`, el registro de salida condicionado y `update_all` (pedido por el usuario al revisar).
- En las pruebas de extremo a extremo de recordatorios y de compartir, el Jefe lidera la auditoría: con dos usuarios por prueba la suite
  pasaba de 20 inicios de sesión por minuto y el límite de la ruta la hacía fallar.

## Fuentes

`documentos/decisiones_mvp_copiloto_auditor.md`, sección 0 (paso 0 del flujo). El supuesto sobre bloqueos de fila en `read committed`
se confirmó con la prueba de integración, no con documentación.

## Queda abierto

- Si al cambiar el líder falla la bitácora, quien iba a liderar queda como acompañante sin entrada, aunque el líder se restaure; el
  reintento lo corrige. Si falla también la restauración, el cambio queda sin registro.
- Deshabilitar a un líder no avisa que sus auditorías quedan sin quien las gestione: sin ítem.
- Si alguien se deshabilita entre la validación y la escritura, queda como líder; se corrige cambiándolo.
- El encabezado de la web desborda en celular (ya ocurría): sin ítem.

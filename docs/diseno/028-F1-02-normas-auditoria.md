# 028 · F1-02 · Pantalla de normas de la auditoría

**Fase:** 1 · **Fecha de cierre:** 2026-12-30 · **Tipo:** feature
**Módulos y rutas:** `modules/audits` (`domain/audit-regulations.ts`, `application/change-audit-regulations.ts`), `apps/api`
(`modules/audits/audit-regulation-routes.ts`), `apps/web` (`routes/_authenticated/audits_.$auditId.regulations.tsx`,
`components/audit-regulations-form.tsx`, `components/audit-regulations-summary.tsx`), `packages/database` (migración
`audit-regulations-added-by`)

## Qué entrega

El Jefe elige las normas nacionales de una auditoría al crearla o después, y el auditor suma otras y quita solo las suyas. El detalle
avisa mientras falten. Verificado por HTTP real (permisos, última norma, retiros simultáneos, 404 entre entidades) y por extremo a extremo.

## Decisiones

| Decisión | Motivo | Quién |
|---|---|---|
| El auditor quita solo las normas que él sumó; el Jefe, cualquiera | El Jefe responde por el plan | Usuario |
| Las normas son obligatorias antes de generar el plan, no al crear: se puede salir con aviso | El Jefe puede crear y asignar antes de tenerlas claras | Usuario |
| Se eligen normas completas; los artículos se precisan en los criterios del plan | La IA los propone sobre las normas cargadas | Usuario |
| Una vez elegidas, siempre queda al menos una | Los pasos siguientes parten de ellas | Plan |
| `PATCH` con `add` y `remove` reemplaza al `PUT` de la lista completa | Dos personas no se pisan, y una norma elegida que luego se retira no impide guardar | Claude |
| La regla vive en el dominio (`changeSelection`) y el repositorio la aplica con la auditoría bloqueada (`updateSelection`) | Se cumple también con cambios simultáneos, sin repetirla en SQL | Claude |
| "Quien quita cualquiera" = `audits:audit:update_all` | Hoy solo la tiene el Jefe; no hace falta otra capacidad | Claude |
| Las normas anteriores quedan sin autor (`added_by` nulo) | No se puede saber quién las eligió; las quita quien edita cualquier auditoría | Claude |
| La respuesta trae `canRemove` y no el nombre de quien la agregó | Basta para la pantalla y no expone a nadie | Claude |
| La pantalla recuerda lo que la persona quiere por norma, no un cambio de estado | Si otra persona guarda lo mismo, recargar la lista no invierte la elección | Claude |

## Alternativas descartadas

- **Conservar el `PUT` con control de versión:** obliga a resolver conflictos entre dos personas que solo suman normas distintas.
- **Decir en la bitácora qué normas cambiaron:** `details` solo admite UUID (F1-01); ampliarlo es decisión de `platform`.

## Mediciones

- Sin `select … for update`, dos retiros simultáneos dejan la auditoría sin normas; con él, uno recibe `regulations_required`.
- Migración en la base local: las 4 filas existentes se conservan, todas sin autor.

## Desvíos del plan

- `updateSelection` responde además `not_found` cuando la auditoría no es de la entidad.
- `apps/api/src/participant-routes.test.ts` y `apps/web/src/test/setup.ts` también cambiaron: el primero usaba el `PUT` retirado.

## Fuentes

`documentos/decisiones_mvp_copiloto_auditor.md`, sección 0; PostgreSQL,
[bloqueos de fila](https://www.postgresql.org/docs/current/explicit-locking.html); TanStack Router,
[nombres de archivo](https://tanstack.com/router/latest/docs/framework/react/routing/file-naming-conventions).

## Queda abierto

- Exigir al menos una norma para generar y aprobar el plan: F1-06, F1-07 y F1-08.
- Qué pasa si se quita una norma ya usada en los criterios del plan: F1-06.
- La bitácora dice quién y cuándo cambió las normas, no cuáles. Si falla al escribir, el cambio ya quedó guardado y el reintento no
  lo registra (ocurría igual con el `PUT`): sin ítem.
- Quitar a un participante deja las normas que sumó; solo el Jefe puede quitarlas.
- Los informes reales citan normas fuera del corpus (Ley 80 de 1993, Decreto 1082 de 2015, Ley 1480 de 2011): revisar qué cargar
  antes de la beta.

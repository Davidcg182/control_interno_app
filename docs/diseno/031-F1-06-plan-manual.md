# 031 · F1-06 · Plan de auditoría manual

**Fase:** 1 · **Fecha de cierre:** 2026-12-31 · **Tipo:** feature
**Módulos y rutas:** `modules/audits` (`domain/audit-plan.ts`, `get-audit-plan.ts`, `save-audit-plan.ts`, `audit-plan-document.ts`),
`packages/database` (migración `audit-plans`), `apps/api` (`audit-plan-routes.ts`), `apps/web` (ruta `/audits/$auditId/plan`,
`audit-plan-form.tsx`, `audit-plan-criteria.tsx`, `audit-plan-agenda.tsx`)

## Qué entrega

El Jefe o el auditor líder escribe el plan (FO-EM-03) desde el paso 1 y lo guarda aunque esté incompleto; quien ve la auditoría lo
lee y lo descarga con esos datos. Verificado por HTTP real con Jefe, líder, acompañante y auxiliar, 404 entre entidades, la base con
el rol de aplicación, los documentos con el formato base y el oficial, y extremo a extremo.

## Decisiones

| Decisión | Motivo | Quién |
|---|---|---|
| Editan solo el Jefe y el líder | Uno de los dos responde por el documento | Usuario |
| Sin normas se redacta, pero no se descarga | Las normas son obligatorias antes de generar el plan | Usuario |
| Criterios como lista ligada a normas, también sin norma; una norma en uso no se quita, ni el Jefe | El criterio quedaría sin respaldo | Usuario |
| Un plan aprobado lo cambian el Jefe o el líder, con motivo obligatorio, guardado en la versión anulada (F1-08) | `details` de la bitácora solo admite UUID | Usuario |
| El contenido va en una columna `jsonb`; al leer se completa con vacíos | Se lee y se escribe entero; un campo nuevo no pide migrar datos | Claude |
| El `PUT` lleva la `revision` leída; si cambió, 409 | No se mezclan los textos de dos personas | Claude |
| Guardar lo mismo responde bien y repite la misma entrada de bitácora, con su autor original | Un reintento tras fallar la bitácora la completa una sola vez | Claude |
| Editar no pide una capacidad nueva: `update` y ser líder, o `update_all` | El papel en la auditoría ya lo distingue | Claude |
| Una norma elegida y luego retirada se puede usar | Sigue siendo de la auditoría | Claude |
| El número de auditoría no se valida como único | Lo lleva la entidad | Claude |
| Los campos con fechas en desorden se nombran con la posición enviada | Al guardar se descartan filas vacías y la posición cambiaría | Claude |
| La descarga pasa a la pantalla del plan y se desactiva con cambios sin guardar | Bajaría lo guardado, no lo que se ve | Claude |
| Lo escrito mientras se guarda se conserva sobre la versión recién guardada | Si no, se perdería al llegar la respuesta | Claude |

## Alternativas descartadas

- **Una columna por campo y tablas para criterios y agenda:** nadie los consulta por separado.
- **Autoguardado:** cada guardado despierta la base y llenaría la bitácora.
- **Cambios propuestos por los acompañantes:** los descartó el usuario.
- **Comparar contenidos como texto JSON en el servidor:** `jsonb` no conserva el orden de las claves.

## Mediciones

- Un plan con todos los topes llenos, a tres bytes por carácter, cabe en los 512 KB del `PUT`.
- Descarga en desarrollo: Word 0,35 s; PDF 0,46 a 0,48 s.

## Desvíos del plan

- `updatePlan` recibe además los ids del plan y del cambio y quién lo hace.
- «Metodología» va en la sección de referencias y «Observaciones» no lleva título propio: se repetía con el del campo.

## Fuentes

[PostgreSQL, tipos JSON](https://www.postgresql.org/docs/18/datatype-json.html);
[Drizzle, tipos de columna](https://orm.drizzle.team/docs/column-types/pg);
[TanStack Router, bloqueo de navegación](https://tanstack.com/router/latest/docs/framework/react/guide/navigation-blocking);
[Fastify, rutas](https://fastify.dev/docs/latest/Reference/Routes/); `docs/diseno/028`, `029` y `030`;
`documentos/decisiones_mvp_copiloto_auditor.md` § 0.

## Queda abierto

- La columna FECHA de la agenda es angosta en los dos formatos y parte el año en dos líneas: por decidir con el usuario.
- F1-08: estado, motivo y anulación en `audit_plans`; campos obligatorios para aprobar; versión del texto de cada norma usada; normas
  fijas tras la firma.
- F1-07: las sugerencias de criterios salen como `{ regulationCode, text }`.
- Si la bitácora falla y otra persona guarda algo distinto antes del reintento, el primer cambio queda sin entrada.
- La bitácora de los cambios de normas conserva el hueco de F1-02.

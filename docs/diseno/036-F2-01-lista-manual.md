# 036 · F2-01 · Lista manual y descarga

**Fase:** 2 · **Fecha de cierre:** 2027-01-01 · **Tipo:** feature
**Módulos y rutas:** `modules/audits` (`domain/checklist.ts`, `checklist-form.ts`; los siete casos de uso de la lista y
`deliver-audit-form.ts` en `application/`; `drizzle-checklist-repository.ts` y `forms/fo-em-04.base.docx` en `infrastructure/`),
`packages/database` (migraciones `checklist-items` y `grant-checklist-update`), `apps/api` (`/api/audits/:auditId/checklist`),
`apps/web` (`/audits/$auditId/checklist`, `audit-checklist.tsx`, `form-download.tsx`)

## Qué entrega

Con el plan aprobado, todo el equipo, incluido el auxiliar, escribe las preguntas del FO-EM-04 por fase (planear, hacer, verificar,
actuar), varias personas a la vez, y las descarga en Word o PDF. Verificado por HTTP con Jefe, auditor, auxiliar y operador, en el
navegador a 360 px y con las filas de Postgres leídas con el rol de aplicación.

## Decisiones

| Decisión | Motivo | Quién |
|---|---|---|
| Una pregunta cuyo criterio sale del plan se conserva y se marca; nunca se borra sola | No perder trabajo | Usuario |
| Se guarda por pregunta, con su propia `revision` | Con un solo documento, como el plan, dos auditores en campo chocarían a cada momento | Claude, confirmada por el usuario |
| La pregunta guarda una copia del criterio (norma y texto) | Los criterios del plan no tienen id. Corregir una tilde también la marca: el texto que se audita cambió | Claude, confirmada por el usuario |
| Cualquiera que edita cambia o quita lo de otro; quitar pide confirmación y conserva la fila | Es trabajo de equipo, y el reintento necesita la fila para completar la bitácora | Claude, confirmada por el usuario |
| Capacidad `audits:checklist:update`; la migración la da a quien edita auditorías y al rol «Auxiliar» | Un rol de solo consulta debe seguir igual | Claude, confirmada por el usuario |
| Orden con «Subir» y «Bajar» dentro de la fase, sin bitácora | Sirve con el dedo y el teclado. Una entrada por toque llenaría una tabla de solo escritura | Claude, confirmada por el usuario |
| El paso 2 siempre abre la pantalla; bloqueada, explica por qué y enlaza al plan | Evita otro dato en la auditoría | Claude, confirmada por el usuario |
| Se descarga sin preguntas, pero no en pausa | Sirve para llenarla a mano; en pausa, el encabezado saldría de un plan sin aprobar | Claude, confirmada por el usuario |
| «Fecha» sale vacía; el auxiliar no sale en el encabezado; no se dice el criterio de cada pregunta | El formato no aclara la fecha (la pondrá F2-05) ni tiene esas casillas | Claude, confirmada por el usuario |
| Cada fase del formato es una lista de filas, no de preguntas | F2-03 podrá enviar una fila por hallazgo sin cambiar los marcadores | Claude, confirmada por el usuario |
| Topes: 1000 caracteres y 200 preguntas | Acotar lo que llega | Claude, confirmada por el usuario |
| En pantalla se escribe una pregunta a la vez, y al agregar queda lista la siguiente con el mismo criterio | En un celular, dos a medias se pierden fácil; en campo se escriben seguidas | Claude |

## Alternativas descartadas

- **Ver en vivo lo que escriben los demás:** consultar en bucle mantendría la base encendida. Hay un botón «Actualizar».
- **Dar id a los criterios del plan:** obligaba a migrar los planes ya aprobados.
- **Arrastrar para ordenar:** no sirve con teclado y es impreciso en un celular.

## Mediciones

Con Gotenberg, en los dos diseños: vacío con el encabezado lleno, 1 página; 25, 1, 0 y 12 preguntas, 3 páginas con los títulos en todas;
12 criterios largos, 2 páginas, porque la casilla «Criterios» crece y empuja la tabla.

## Desvíos del plan

- `recordPlanEvent` pasó a `recordAuditEvent`, y lo común de las dos descargas quedó en `deliver-audit-form.ts`.
- `auditPlanOutputSchema` y `downloadAuditPlanRequestSchema` pasaron a `auditFormOutputSchema` y `downloadAuditFormRequestSchema`.
- `UnsavedChangesGuard` salió de la pantalla del plan, para usarlo en las dos.

## Fuentes

[PostgreSQL 18, tipos JSON](https://www.postgresql.org/docs/18/datatype-json.html); FO-EM-04 v02 y PR-EM-01 de la entidad.

## Queda abierto

- La letra de la fase sale una vez por celda: si la fase pasa de página, la siguiente no la repite.
- Corregir un criterio usado en muchas preguntas obliga a ligarlas una por una. Si molesta, agregar un cambio en grupo.
- F2-03: qué pasa al quitar una pregunta con hallazgos. F2-05: llenar «Fecha» y si un criterio retirado impide finalizar.

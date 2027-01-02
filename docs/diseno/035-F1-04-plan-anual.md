# 035 · F1-04 · Plan anual de auditorías

**Fase:** 1 · **Fecha de cierre:** 2027-01-01 · **Tipo:** feature
**Módulos y rutas:** `modules/audits` (`domain/annual-audit-plan.ts`, `application/*annual-audit-plan*.ts`, `application/pdf-file.ts`,
`infrastructure/drizzle-annual-audit-plan-repository.ts`, `object-storage-annual-audit-plans.ts`, `verified-objects.ts`),
`packages/database` (tres migraciones), `apps/api` (`/api/annual-audit-plans`), `apps/web` (pantalla `/audits/annual-plans`)

## Qué entrega

El Jefe guarda el plan anual (FO-EM-02) ya elaborado y aprobado por fuera, y encuentra siempre el que rige cada año. Es opcional: no se
liga a las auditorías ni condiciona crearlas, y la app no lee su contenido. Verificado por HTTP con Jefe, auditor, auxiliar, operador y el
Jefe de otra entidad; en el navegador; y en Postgres con el rol de aplicación.

## Decisiones

| Decisión | Motivo | Quién |
|---|---|---|
| Solo PDF, y solo lo ve el Jefe | Versión mínima: es un archivo de consulta del Jefe | Usuario |
| Rige uno por año; subir otro lo reemplaza y el anterior queda en el historial | Corregir un plan no debe borrar el que rigió | Usuario |
| Se anula solo el último, con motivo; vuelve a regir el anterior | Anular uno intermedio no cambia lo que rige | Usuario |
| Va dentro de Auditorías, sin entrada en el menú ni pendiente en Inicio | Un pendiente lo haría parecer obligatorio | Usuario y Claude |
| Un número por año, asignado bajo candado | `now()` es el inicio de la transacción: no ordena dos cargas que esperan el mismo candado. Una anulada conserva el suyo | Claude |
| Repositorio y archivos en puertos propios, aparte de `AuditRepository` | No toca auditorías | Claude |
| La regla de anular no se comparte con la de los formatos | Vive en otro módulo y ordena por otro dato | Claude |
| No se guarda el nombre original del archivo | Puede traer datos personales. Se descarga como `plan-anual-<año>-v<versión>.pdf` | Claude |
| Descargar es un `GET` y no deja rastro | Lo ven solo los Jefes y no escribe nada | Claude |
| Años desde 2000 hasta el siguiente, en hora de Colombia | Permite cargar historia y preparar el plan antes de que empiece el año | Claude |
| El archivo se guarda antes que la fila, fuera de `audits/` | Si algo falla queda un archivo que nadie alcanza, nunca un plan sin archivo. Lo recoge la limpieza semanal | Claude |
| Las capacidades llegan a los Jefes existentes por migración, a quien tenga `platform:role:assign` | Los roles son datos: el nombre no cuenta | Claude |

## Alternativas descartadas

- **Una sección en `/audits`:** así se entregó primero. Debajo de la lista había que bajar por todas las auditorías para llegar (revisión
  manual del usuario), y arriba las empujaría cada año más.
- **Word o Excel, leerlo con IA o ligarlo a las auditorías:** fuera del MVP.
- **Un estado guardado (`vigente`, `reemplazado`):** serían dos verdades; se calcula de las versiones y sus anulaciones.
- **Guardar la fila antes que el archivo:** podría dejar un plan vigente sin archivo.
- **Un recorrido de Playwright en el repositorio:** no es parte del criterio de salida de la fase.

## Mediciones

— ninguna.

## Desvíos del plan

- El plan pedía una sección dentro de `/audits`; es una pantalla propia, con un botón junto a «Nueva auditoría».
- `whoAndWhen` salió de `audit-plan-versions.tsx` a `lib/who-and-when.ts`, y los falsos de archivos comparten `in-memory-objects.ts`.
- En 390 px los botones aplastaban el texto de cada versión. Ninguna prueba lo ve: apareció en la captura, y se corrigió.
- Si otra persona sube y anula una versión mientras se anula la anterior, el almacén rechaza el cambio y la segunda comprobación lo da por
  nuevo. El caso de uso responde `not_latest` y no escribe en la bitácora. `annulFormTemplateVersion` tenía el mismo hueco y se corrigió igual.

## Fuentes

[PostgreSQL, candados consultivos](https://www.postgresql.org/docs/current/functions-admin.html#FUNCTIONS-ADVISORY-LOCKS),
[`now()` y el inicio de la transacción](https://www.postgresql.org/docs/current/functions-datetime.html#FUNCTIONS-DATETIME-CURRENT) y
[RLS y llaves foráneas](https://www.postgresql.org/docs/current/ddl-rowsecurity.html); skill `fastify-best-practices`; PR-EM-01,
«Programar las Auditorías»; FO-EM-02, versión 03.

## Queda abierto

- El PR-EM-01 permite aprobar aparte el plan de Calidad: si llegan dos archivos, se unen en un solo PDF antes de subirlos.
- Un PDF subido no pasa por antivirus, igual que el plan firmado: al planear el despliegue.
- La limpieza semanal de huérfanos incluye `annual-plans/` (usuario): con el despliegue, reglas en `000-D0-6-seguridad-base.md`.

# 022 · F0-17 · Solicitudes y alcance de normas

**Fase:** 0 · **Fecha de cierre:** 2026-12-24 · **Tipo:** feature
**Módulos y rutas:** `modules/regulations` (`domain/`: `article-scope.ts`, `regulation-request.ts`, `corpus-version.ts`;
`application/`: `create-`, `cancel-`, `resolve-` y `list-regulation-request(s).ts`, `list-regulations-in-force.ts`,
`reactivate-corpus-source.ts`, `embed-missing.ts`, `ingest-corpus-source.ts`; `infrastructure/`:
`drizzle-regulation-request-repository.ts`, `drizzle-corpus-repository.ts`), `modules/platform`
(`list-entity-names.ts`), `apps/api` (`/api/regulations`, `/api/operator/regulations`), `apps/web` (pantalla "Normas" del
Jefe y del operador), `packages/database` (tres migraciones)

## Qué entrega

El Jefe de Control ve las normas vigentes y solicita incluir, cambiar o quitar una; el operador responde. El operador cambia
los artículos cargados de una norma y reactiva una retirada sin volver a cargarla. Verificado con API real y cuatro
sesiones, Playwright, y un recorrido contra la Cancillería y Gemini en una base temporal.

## Decisiones

| Decisión | Motivo | Quién |
|---|---|---|
| F0-17 se parte: los formatos y documentos de la entidad pasan a F0-21 | Son otra pantalla y otras tablas | Usuario, a propuesta de Claude |
| Una solicitud no cambia ninguna norma: el operador la cierra a mano, con respuesta | El corpus es común: decidir sobre él es otra acción, con su propia revisión | Usuario, a propuesta de Claude |
| El Jefe puede anular su solicitud mientras esté pendiente; vale cualquier Jefe de la entidad | La solicitud es de la entidad, no de la persona | Usuario (anular) y Claude (cualquiera) |
| El alcance es un dato de la **versión**; el de la fuente queda como el inicial | La fuente es inmutable, y la versión debe decir con qué artículos se cargó | Claude |
| Se agregan y se quitan títulos, capítulos o artículos; cada carga es todo o nada | Una versión incompleta en silencio haría responder "sin fuente" sin que nadie lo sepa | Usuario |
| "Sin cambios" se mide contra la última aprobada o una candidata viva, con texto y alcance | Medirlo contra versiones superadas impediría deshacer un cambio | Claude |
| Una carga reutiliza los vectores de los fragmentos que la norma ya tuvo, también en versiones descartadas | El vector depende solo del encabezado, el cuerpo y el modelo, y la cuota diaria es de 1000 | Usuario (reutilizar) y Claude (también las descartadas) |
| Reactivar es otra fila en `corpus_version_approvals`, cuya llave pasa a ser norma y fecha | Conserva los dos hechos en el historial sin tabla nueva | Usuario |
| El punto final del alcance es opcional | Exigirlo haría fallar a quien lo olvide. `2.2.5` no cubre `2.2.50.1` en ningún caso | Claude |
| El operador lee las solicitudes con una función que solo devuelve ids y luego entra a cada entidad con su RLS | El contenido nunca sale del aislamiento | Claude |
| `regulation_requests` cambia de estado una vez, no es de solo escritura | La bitácora ya guarda cada hecho; una tabla de cierres sumaría una unión a cada lectura | Claude |

## Alternativas descartadas

- **Exigir el punto final** para distinguir un título de un artículo → error fácil de cometer y difícil de ver.
- **Editar el alcance de la fuente** → la fuente es inmutable y los informes viejos perderían con qué se citó.
- **Una tabla de reactivaciones** → la vigencia ya se calcula con aprobaciones y retiros.
- **Leer las solicitudes de todas las entidades en paralelo** → una lista larga tomaría todas las conexiones.
- **Recalibrar desde la pantalla** → sigue siendo trabajo técnico; la pantalla solo avisa.

## Mediciones

En una base temporal, contra la Cancillería y Gemini reales, el 24/12/2026, con la Ley 87:

| Carga | Fragmentos con vector | Textos enviados a Gemini |
|---|---|---|
| Artículos 1 y 2 | 11 | 11 |
| Norma completa | 62 | 51 |
| Artículo inexistente (1 y 99) | — (falló, dice `99`) | 0 |
| Volver a los artículos 1 y 2 | 11 | 0 |

Se contaron las respuestas 200 de la API de Gemini.

## Desvíos del plan

- El repositorio normaliza al leer los alcances guardados con punto final: esas filas no se pueden actualizar.
- Una norma de prueba pedía títulos que su texto no traía; con la regla nueva la carga falla, y se corrigió el dato.
- Sin cuerpo, Fastify entrega `null` y no `undefined`: el esquema de la carga admite los dos.
- Se corrigió una prueba inestable anterior: el `watch` de `scripts/regulations.int.test.ts` creaba candidatas en las
  normas de otros archivos, porque la base de integración es compartida.

## Fuentes

PostgreSQL: aislamiento *Read Committed*, `jsonb_to_recordset`, RLS y dueño de la tabla, `CREATE FUNCTION`, `ALTER TABLE`.
Registros `014`, `017`, `020` y `021`; documento de decisiones § 5.

## Queda abierto

- **Recalibrar** tras cada norma nueva o ampliada: consultas en `evaluation/retrieval/corpus-queries.json` y
  `pnpm evaluation:retrieval`. Trabajo del equipo.
- **El reuso de vectores no nota un cambio en `embeddingTextOf`:** hay que excluirlos si ese texto cambia (`014`,
  § Reprocesar el corpus).
- El operador no recibe aviso de una solicitud nueva: la ve al abrir la pantalla.
- Formatos y documentos de la entidad: resuelto en **F0-21** (`023-F0-21-formatos-documentos-entidad.md`).

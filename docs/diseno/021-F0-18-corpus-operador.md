# 021 · F0-18 · Corpus desde la pantalla del operador

**Fase:** 0 · **Fecha de cierre:** 2026-12-23 · **Tipo:** feature
**Módulos y rutas:** `modules/regulations` (`domain/`: `version-comparison.ts`, `regulation-ingestion.ts`,
`corpus-version.ts`; `application/`: `corpus-overview.ts`, `compare-corpus-version.ts`, `request-ingestion.ts`,
`run-ingestion.ts`, `dismiss-corpus-version.ts`, `decide.ts`; `infrastructure/`: `in-process-launcher.ts`,
`drizzle-regulation-ingestion-repository.ts`), `modules/platform/domain/operator.ts`, `apps/api`
(`/api/operator/regulations`, `idempotent-requests.ts`), `apps/web` (pantalla "Normas"), `packages/ai`,
`packages/database` (tres migraciones)

## Qué entrega

El operador administra el corpus nacional desde la pantalla "Normas": registra una norma o una guía, carga su texto,
ve qué cambió artículo por artículo, aprueba, descarta y retira, firmando con su cuenta. Reemplaza a cinco comandos
que firmaban con un texto libre y aprobaban sin mostrar el texto. Verificado con API real y cuatro sesiones,
Playwright, y un recorrido completo contra la Cancillería y Gemini en una base temporal.

## Decisiones

| Decisión | Motivo | Quién |
|---|---|---|
| La carga corre en segundo plano y la pantalla consulta su estado cada 5 s, solo mientras haya una en curso | Una norma larga tarda minutos y Cloudflare corta a los 125 s. Sin nada en curso no se consulta: Neon puede dormir | Usuario, a propuesta de Claude |
| Tope de 10 min por carga; a los 15 min, una sin cerrar cuenta como interrumpida | Los reintentos se contaban por lote y la carga completa no tenía tope. El segundo plazo es mayor para que no haya dos cargas vivas de la misma norma | Usuario, a propuesta de Claude |
| `IngestionLauncher` es un puerto; hoy corre dentro del proceso de la API | En Cloud Run la CPU se retira al responder: allá el adaptador será un Job, sin tocar los casos de uso | Claude |
| Comparar por artículo o sección contra la última versión **aprobada**, sin contar páginas ni orden | Es la vigente, salvo que haya una programada, y una aprobación nueva siempre va después de esa | Usuario (texto completo) y Claude (la base) |
| Una candidata se descarta con motivo y su texto se puede volver a cargar | Una guía subida con la versión mal escrita bloqueaba para siempre ese texto | Usuario, a propuesta de Claude |
| El descarte va en una tabla inmutable del corpus; la carga, en `regulation_ingestions`, con `entity_id` y RLS | El descarte es un hecho de la versión. La carga cambia de estado y no es corpus: no amplía la excepción al aislamiento | Claude |
| Un candado consultivo por norma en cada decisión, que vuelve a comprobar la regla | Sin él, aprobar y descartar a la vez guardaban las dos cosas. `FOR UPDATE` exige un permiso de `UPDATE` que el corpus no da | Claude |
| Cada catálogo declara qué capacidades reserva a "Plataforma" (`operatorOnly`) | La regla miraba el prefijo `operator:`; ahora hay dos módulos del operador y `platform` no puede conocer a `regulations` | Claude |
| Aprobación, descarte y retiro guardan id y nombre; lo anterior conserva su texto | Las tablas son inmutables y no había una cuenta que asignarles | Claude, aceptado por el usuario |
| El PDF se recibe en su propio plugin de Fastify y el permiso se revisa antes de leer el cuerpo | Ninguna otra ruta acepta 20 MB y nadie sin permiso hace leer un archivo | Claude |
| La API de desarrollo escucha en el puerto 3100, no en el 3000 | Chocaba con otro proyecto del equipo. El navegador entra por el 5173 y no lo nota | Usuario |
| La API exige `OBJECT_STORAGE_*` y `GEMINI_API_KEY` al arrancar | Falla al desplegar y no en la primera carga | Claude |

## Alternativas descartadas

- **Esperar la carga dentro de la solicitud** → el borde la corta y salir de la pantalla la perdería.
- **El descarte como estado de la versión** → el corpus no se edita.
- **Consultar siempre, o `LISTEN/NOTIFY`** → mantiene la base encendida.
- **Buscar en pantalla y resaltar palabra por palabra** → no hacen falta para decidir.
- **Subir el límite de ingresos para el e2e** → es una defensa; las pruebas nuevas reutilizan ingresos existentes.

## Mediciones

En una base temporal, contra la Cancillería y Gemini reales, el 23/12/2026:

- **Ley 87:** 6 s, 65 fragmentos (62 con vector), 18 unidades en la revisión. **Guía V5:** 25 y 91 s, 109 fragmentos
  (99 con vector); la diferencia es la espera por la cuota de Gemini.
- **Decreto 1083 completo:** 2616 fragmentos, 2160 con vector. Se detuvo a los 10:00 exactos con
  `time_limit_exceeded`, sin guardar versión.
- **Cuota:** la capa gratuita de Gemini da **1000 vectores al día**. El 1083 completo no cabe en un día, sea cual sea el
  tope. Los Títulos 2.2.21 a 2.2.23, que regulan el control interno y el MIPG (alcance de F0-10), piden 301;
  tardaron 208 s en F0-10. Aquí no se pudieron volver a medir: la cuota del día ya estaba agotada (`embedding_unavailable`).
- **Sin el candado,** fallan las carreras aprobar/descartar y retirar/retirar
  (`expected [ true, true ] to have a length of 1`).
- **e2e:** 16 ingresos por corrida, con un tope de 20 por minuto: dos corridas en el mismo minuto dan 429.
- **Búsqueda con el 1083 ampliado a Talento Humano** (28/12/2026, 124 consultas, 62 de validación): exactas 14/14,
  semánticas 33/36 (91,7 %; fallan S16, S41 y S81), "sin fuente" 12/12. Cumple CA10 y el umbral calibrado sigue en 0,764.
  El margen entre la ajena más parecida (0,740) y la respondida más débil (0,766) es de 0,026.

## Desvíos del plan

- `saveSource` y `saveRetirement` también dicen si ganaron, y el retiro toma el candado: aprobar y retirar a la vez
  dejaba fechas fuera de orden.
- Quien repite la aprobación de otra persona recibe la que ya existe y no queda firmándola en la bitácora.
- 413 y 415 tienen `code` propio en toda la API. La consulta de estas rutas no va a los logs: lleva el nombre del
  archivo.
- Los pasos de "Normas" en el e2e van dentro de las pruebas que ya ingresaban: dos ingresos más agotaban el límite de 20
  por minuto.

## Fuentes

Cloudflare 524; Cloud Run (*billing settings*, *quotas*); Fastify (`ContentTypeParser`, `Routes`, `Lifecycle`) y skill
`fastify-best-practices`; PostgreSQL (índices parciales, `SELECT … FOR UPDATE`, candados consultivos); TanStack Query
(*polling*). Registros `014`, `018` y `020`.

## Queda abierto

- **Cargar una norma muy larga completa** (como el 1083) exige la capa de pago de Gemini y volver a medir el tope de
  10 min. Mientras tanto se carga por artículos. Con la cuota del día agotada, la pantalla dice que se
  renueva a las 3 a. m. (resuelto en F0-21).
- **Un retiro no se revierte con el mismo texto:** cargarlo otra vez responde "sin cambios". Resuelto en F0-17 con
  "Reactivar" (`022-F0-17-solicitudes-alcance-normas.md`).
- **Aprobar una norma puede mover el umbral de "sin fuente".** La calibración sigue siendo un comando del equipo.
  S1-01 (`026-S1-01-regla-sin-fuente.md`) decidió reemplazar el umbral por `gemini-decision-2`, cuyo corte también se recalibra.
- **Despliegue:** adaptador de `IngestionLauncher` con Cloud Run Jobs, `regulations:watch` programado y correo al
  operador.
- **Alcance del Decreto 1083:** los tres títulos cargados dicen cómo se hace el control interno, pero auditar Talento
  Humano puede exigir otros (nombramientos, 2.2.5; evaluación del desempeño, 2.2.8). El alcance de una norma registrada no
  se editaba: F0-17 permite cambiarlo y que el Jefe lo pida por artículos. **Resuelto el 27/12/2026:** versión con 372
  artículos (989 fragmentos con vector), con los títulos de Talento Humano elegidos por criterio técnico; los auditores de
  la beta dirán si falta algo. Lista en `apps/api/README.md` § Corpus normativo.
- La copia de un PDF rechazado después de guardarse queda huérfana en el almacenamiento.
- **F0-17** liberó de `operatorOnly` las capacidades del Jefe.

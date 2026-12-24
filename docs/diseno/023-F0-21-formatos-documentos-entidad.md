# 023 · F0-21 · Formatos y documentos de la entidad

**Fase:** 0 · **Fecha de cierre:** 2026-12-24 · **Tipo:** feature
**Módulos y rutas:** `packages/documents` (`isolated-reader.ts`, `reader-process.ts`, `pdf-layout.ts`,
`docx-template.ts`, `docx-template-inspector.ts`), `modules/platform` (`domain/`: `form-design.ts`, `form-schema.ts`,
`form-template-version.ts`; `application/`: `list-form-templates.ts`, `inspect-form-design.ts`, `register-` y
`annul-form-template-version.ts`), `modules/regulations` (`domain/`: `document-history.ts`, `pdf-file-name.ts`;
`application/`: `list-entity-documents.ts`, `register-` y `retire-entity-document.ts`,
`annul-entity-document-event.ts`), `apps/api` (`/api/form-templates`, `/api/regulations/documents`), `apps/web`
("Formatos" y "Normas › Documentos de tu entidad"), `packages/database` (cinco migraciones)

## Qué entrega

El Jefe de Control sube, programa y anula los formatos de su entidad, y registra, retira y anula sus documentos (PR-EM,
Estatuto), sin el equipo técnico. Los archivos se leen en un proceso aislado. Se borraron los comandos
`form-template:register`, `regulations:document:register` y `regulations:document:retire`. Verificado con API real y cuatro
sesiones, Playwright, y PR-EM-01 y el Estatuto contra Gemini en una base temporal.

## Decisiones

| Decisión | Motivo | Quién |
|---|---|---|
| Los campos salen de los marcadores del .docx; el Jefe no sube un esquema | Un esquema en JSON es trabajo técnico, y podía contradecir al diseño | Usuario, a propuesta de Claude |
| Antes de registrar, el Jefe ve los campos y qué cambia frente a la última versión viva | Reemplaza la comprobación "marcadores = esquema", que ya no puede fallar | Usuario, a propuesta de Claude |
| El formato por defecto es el vigente hoy, sin marca aparte | Una marca sería un segundo dato que contradice la vigencia | Usuario, a propuesta de Claude |
| La última versión se anula con motivo: deja de regir y sigue en el historial | Corrige un error sin borrar | Usuario, a propuesta de Claude |
| Anular vale también para el último retiro de un documento | Un retiro con la fecha equivocada bloquearía el documento | Claude |
| Solo se anula el último hecho vivo | Quitar uno intermedio cambiaría lo que rigió sin que se note | Claude |
| Cualquier Jefe de la entidad anula lo que registró otro | Los formatos y documentos son de la entidad | Claude |
| Se valida la extensión, además del tipo declarado y del contenido | El contenido decide: un archivo renombrado tampoco entra | Usuario |
| Sin restricciones únicas de versión, fecha y texto: se comprueban bajo un candado por entidad y código | Una restricción única contaría lo anulado e impediría volver a subir la "02" | Claude |
| Una sección sin marcadores adentro, o usada como `{^x}`, es opcional; con marcadores se propone lo de la versión anterior o "se repite", y el Jefe lo cambia | El .docx no dice cuál de las dos es | Claude |
| **Proceso aparte, no un hilo**, con vigilancia de la memoria residente | El tope de un hilo y el de V8 no cuentan los *buffers* (ver Mediciones) | Claude |
| El proceso no recibe variables de entorno y solo puede leer su propio código | Un archivo hostil no alcanza secretos. `--permission` no restringe la red | Claude |
| Una lectura a la vez por instancia; quien espera más de 20 s recibe 503 | Varias a la vez multiplicarían la memoria | Claude |
| Registrar un documento responde en la misma solicitud, con tope de 100 s | Son 30 a 54 textos por documento, y el proxy corta a los 120-125 s | Claude |
| Los documentos reutilizan los vectores que la entidad ya tiene, con texto idéntico y el mismo modelo | El cupo gratuito es de 1000 textos al día para toda la plataforma y no se amplía en el MVP | Usuario, a propuesta de Claude |
| Con el cupo diario agotado se falla de inmediato. El operador ve la causa y la hora de renovación; el Jefe, que se comunique con soporte | Reintentar no sirve ese día, y el Jefe no puede hacer nada con la causa | Usuario |
| El mensaje del último intento se borra al cambiar un campo, una sección o el archivo | Un error viejo parece del dato nuevo | Usuario, a propuesta de Claude |
| Lo registrado por comando conserva su firma en texto, sin usuario | Las tablas son de solo escritura | Claude |

**Anular cambia lo que responde la búsqueda para una fecha pasada.** Es un desvío declarado de `016`: lo ya citado conserva
su `versionId`, su texto y su PDF. Permitirlo solo en versiones futuras no serviría: el error se nota cuando ya rige.

## Alternativas descartadas

- **Hilo (*worker*) con `resourceLimits`** → no cuenta los *buffers* y el proceso entero puede caer.
- **Dejar que el proceso lea todo el repositorio** → alcanzaría el `.env`.
- **Índices únicos parciales que ignoren lo anulado** → la anulación vive en otra tabla y un índice no la ve.
- **Una tabla de anulaciones por tipo de hecho** → el Jefe ve una sola historia por documento.
- **Varios diseños vigentes del mismo formato** → descartado por el usuario.
- **Cola en segundo plano para los documentos** → no hace falta mientras quepan en 100 s; es la salida si dejan de caber.

## Mediciones

El 24/12/2026, en el equipo de desarrollo (Node 24.12):

| Qué | Resultado |
|---|---|
| Hilo con tope de 256 MB que reserva *buffers* | Reservó 900 MB; el proceso llegó a 991 |
| PR-EM-01, hilo → proceso (misma salida) | 725 → 935 ms; 159 MB |
| Guía del DAFP V5, hilo → proceso (misma salida) | 2529 → 2684 ms; 308 MB, con tope de 512 |
| .docx de 65 KB que infla hasta el tope, contra la API real | Rechazado en 975 ms; mientras tanto, 26 respuestas de `/api/me`, la más lenta en 11 ms |
| `frameLines` con 18.000 líneas iguales | Más de 55 s antes, 29 ms ahora; igual resultado en 400 documentos al azar |
| Registrar PR-EM-01 (16 páginas, 53 secciones buscables) con Gemini real | 3 s la primera vez; **80 s** al registrarlo otra vez unos segundos después (75 s eran pausas por el cupo por minuto; ya no se envía de nuevo) |
| Texto nuevo con el cupo diario agotado de verdad | Rechazado en 1,8 s; antes, a los 100 s y con el mensaje equivocado |
| Registrar el Estatuto (26 páginas, 31 secciones) | 2,8 s |

## Desvíos del plan

- El repositorio de documentos entrega la historia completa (`findHistory`, `list`): la regla la necesita entera.
- `frameLines` se reescribió: era cuadrática y ahora corre dentro de la API.
- Topes de 5000 marcadores y 20 niveles dentro del proceso: el árbol lo recorre después la API.
- Los comandos se borraron con cada parte, y no al final: dejaban de compilar.
- La casilla "Opcional" esperaba la respuesta del servidor para marcarse. Lo mostró el navegador real; ahora responde al
  instante.
- Las pruebas web esperan hasta 5 s por consulta (antes 1 s): bajo carga fallaban al azar, también antes de esta feature.
- La primera entrega trataba igual el cupo por minuto y el diario: lo encontró la verificación manual del usuario. Gemini
  los distingue en `QuotaFailure.violations[].quotaId` (`…PerDay…`), leído de una respuesta real del 24/12/2026.

## Fuentes

Node 24: `worker_threads` (`resourceLimits`), `child_process.fork`, `--permission`. Registros `010`, `016`, `021`, `022` y
`000-D0-6`; documento de decisiones § 1 y § 5.

## Queda abierto

- **El margen de los 100 s sigue corto para un documento nuevo** si Gemini hace esperar por su cupo por minuto.
- **La carga es todo o nada también en el cupo:** si falla a mitad, los textos ya enviados se gastan y no se guardan.
- El reuso no nota un cambio en `embeddingTextOf` (igual que en `022`).
- **Un título o tipo equivocado en el primer registro no se corrige anulando:** `entity_documents` es de solo escritura y el
  código responde `document_conflict`.
- **El FO-EM-05 de S0-02 se rechaza tal cual** (`{#x}{x}{/x}` y `{.}`). Se resuelve con el definitivo, en la Fase 1, que
  también comprueba los campos que llena la IA.
- Registrar documentos puede estrechar el margen de "sin fuente"; recalibrar sigue siendo un comando del equipo.
- El cupo de Gemini (1000 textos al día) es de toda la plataforma: los tres PR-EM y el Estatuto suman 142.
- Un archivo guardado cuyo registro falla después queda huérfano en el almacenamiento, sin efecto.
- **Al planear el despliegue:** confirmar que Cloud Run cuenta la memoria de los procesos hijos. La instancia necesita al
  menos 1 GiB (`000-D0-6`).

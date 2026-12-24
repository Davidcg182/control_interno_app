# 010 · F0-08 · Plantillas versionadas

**Fase:** 0 · **Fecha de cierre:** 2026-12-05 · **Tipo:** feature
**Módulos y rutas:** `modules/platform` (`domain/{form-schema,form-design,form-template-version}.ts`,
`application/{ports,register-form-template-version,get-effective-form-template-version,index}.ts`,
`application/testing/{in-memory-form-templates,index}.ts`,
`infrastructure/{platform.schema,drizzle-form-template-repository,docx-form-design-inspector,object-storage-form-design-store,index}.ts`,
`contracts/index.ts`, `package.json`, `README.md`), `packages/documents` (nuevo:
`src/docx-template-inspector.ts`, `test/make-docx.ts`), `packages/storage` (nuevo:
`src/{object-storage,s3-object-storage}.ts`, `test/{global-setup,harness}.ts`),
`packages/database/migrations/20261206040507_form-template-versions` y
`20261206040508_form-template-versions-append-only`, `apps/api` (`src/{composition-root,config}.ts`,
`scripts/register-form-template.ts`, `README.md`), `compose.yaml` (servicio `garage`),
`infra/garage/dev/garage.toml`, `.env.example`, `vitest.config.ts`, `package.json`
(`form-template:register`), `docs/glosario.md`.

## Qué entrega

La plantilla de cada formato oficial es un dato versionado de la entidad: el `.docx` con marcadores
en almacenamiento de objetos (Garage en local, R2 en el beta) y su esquema de campos, versión oficial y
vigencia en `form_template_versions`, inmutable. Al registrarla por el comando del operador se rechaza
si los marcadores no coinciden con el esquema (todas las diferencias, con su ruta) o si el archivo es
hostil o ilegible. Se verificó con Postgres y Garage reales (Testcontainers y el entorno de
desarrollo): fila y objeto con el mismo SHA-256, aislamiento bajo RLS, `42501`/`2F003` al editar y
falla cerrado con el almacenamiento caído.

## Decisiones

| Decisión | Motivo | Quién |
|---|---|---|
| Alcance: registro, almacenamiento y validación al cargar; llenado, fotos, PDF, FO-EM-04 y FO-EM-15 pasan a la Fase 1 (o la 3) | Sin consumidor hasta la descarga del informe (Fase 1, entregable 8) | Usuario |
| Se prueba con plantillas de prueba; el FO-EM-05 definitivo y su esquema, en la Fase 1 | La forma del hallazgo depende de S0-04 | Usuario |
| Registro por comando del operador (`pnpm form-template:register`); ruta HTTP con `platform:form_template:register` en F0-12 | Aún no hay catálogo de `platform` ni rol que la reciba; el caso de uso no cambia | Usuario |
| Plantilla por entidad (`entity_id` + RLS); versión inmutable; vigente = mayor vigencia ≤ fecha; únicas (entidad, código, versión oficial) y (entidad, código, vigencia) | Dos versiones con la misma vigencia harían ambigua la vigente; corregir es registrar otra | Usuario (la segunda unicidad, Claude) |
| La plantilla vive en la plataforma; no se sube en cada uso | Documento de decisiones § 1 | Usuario |
| **Garage** `dxflrs/garage:v2.6.0` como S3 local y de pruebas; se corrigió el documento de decisiones (§ 6) | MinIO comunitario se archivó el 25/04/2026 sin imágenes | Usuario, a propuesta de Claude |
| Esquema propio y mínimo: `text` ↔ `{x}`, `condition` ↔ `{#x}`/`{^x}`, `list` ↔ ciclo con `fields`, `photos` ↔ `{@x}`; hasta 3 niveles y 300 campos; nombres `^[a-z][a-zA-Z0-9]*$` únicos por nivel | Es lo que el diseño puede expresar con docxtemplater y lo que la comparación necesita; JSON Schema no aporta | Claude |
| Coincidencia exacta en los dos sentidos (`unknown_tag`, `unused_field`, `kind_mismatch` con `expected`/`found`); todas a la vez; los hijos de una `condition` se comparan contra el nivel que la contiene | El documento pide "deben coincidir"; docxtemplater no cambia el alcance con un booleano | Claude |
| Una sola tabla `form_template_versions`, sin padre `form_templates` | El código agrupa; la tabla padre no tendría datos propios | Claude |
| Primero el objeto (clave `entities/<entityId>/form-templates/<versionId>.docx`), luego la fila | Si falla la fila queda un objeto que nada referencia; al revés quedaría una fila que apunta a nada | Claude |
| Guardas antes de abrir el zip: ≤ 10 MB, ≤ 1000 entradas, ≤ 50 MB declarados, sin cifrado ni ZIP64, y cada entrada se infla con tope en su tamaño declarado; `[Content_Types].xml` y `word/document.xml`; sin `vbaProject.bin` ni tipo `macroEnabled` | El archivo lo sube hoy el operador y mañana la entidad (D0-6). PizZip confía en el tamaño del directorio y solo lo compara **después** de inflar: un zip que miente agotaría la memoria | Claude |
| De un `TemplateError` solo salen `id` y marcador | La explicación y el contexto de docxtemplater traen XML del documento | Claude |
| `packages/documents` y `packages/storage` son motores técnicos; `platform/infrastructure` los adapta a sus puertos (`FormDesignInspector`, `FormDesignStore`) | D0-4: sin datos de negocio en `packages/` | Claude |
| `ObjectStorage.put` escribe una sola vez: consulta antes (`HeadObject`) y además envía `If-None-Match: *`; los mismos bytes son un no-op y otros bytes lanzan | Garage **ignora** `If-None-Match` y sobrescribe (medido); en R2 el encabezado cierra la carrera | Claude |
| `composeFormTemplates(db, objectStorage)` aparte de `composePlatform`; `loadObjectStorageConfig` solo la lee quien guarda objetos | El servidor, la semilla y los trabajos de depuración no exigen configuración de almacenamiento | Claude |
| El caso de uso recibe el esquema ya con forma (`formSchemaInputSchema`, Zod estricto en `contracts`); el dominio valida las reglas | El dominio no importa Zod; una clave mal escrita (`feilds`) no pasa en silencio | Claude |

## Alternativas descartadas

- **MinIO** en local: archivado, sin imágenes publicadas. **RustFS**: más joven que Garage.
- **JSON Schema** para el esquema de campos: no expresa la correspondencia con los tipos de marcador.
- **Tabla padre `form_templates`**: sin datos propios hoy.
- **Confiar en `If-None-Match`** para escribir una sola vez: Garage lo ignora.
- **Confiar en el chequeo de tamaño de PizZip**: infla todo antes de comparar.
- **Validar en el dominio un esquema `unknown`**: duplicaría Zod sin poder usarlo.

## Mediciones

- Garage v2.6.0: `PutObject` con `If-None-Match: *` sobre una clave existente responde éxito y deja los
  bytes nuevos (sonda con `@aws-sdk/client-s3` 3.1185.0).
- *Timeout* de 300 ms contra un servidor TCP que acepta y no responde: `put`, `get` y `exists` fallan
  en < 2 s (prueba de integración).
- Con Garage detenido y `OBJECT_STORAGE_TIMEOUT_MS=2000`, el comando falla en ~1,1 s
  (`ECONNREFUSED`) sin dejar fila.
- El `.docx` etiquetado del FO-EM-05 de S0-02 (31 KB) se inspecciona y registra al instante: 27 campos
  de primer nivel y 5 listas.

## Desvíos del plan

- `findEffective` devuelve una vista plana (`FormTemplateVersionView`), no la entidad: no hay que
  rehidratar en el adaptador.
- Sin índice `(entity_id, code, effective_from)` aparte: lo crea la restricción única. Se agregó la
  llave foránea a `entities`.
- El comando no expone `--version-id`: repetirlo responde `duplicate_version` sin duplicar nada.
- Compose reutiliza `OBJECT_STORAGE_*` como `GARAGE_DEFAULT_*`; solo `GARAGE_RPC_SECRET` es propia.
- `{#x}` sin cerrar es `unclosed_loop` (el plan decía `unclosed_tag`, que es `{x` sin llave).
- La validación usó una copia del `.docx` de S0-02 sin dos modismos que el esquema mínimo no expresa
  (ver "Queda abierto"); el original se rechaza con esas diferencias, como corresponde.

## Fuentes

- docxtemplater: <https://docxtemplater.com/docs/api/>, <https://docxtemplater.com/docs/errors/>,
  <https://docxtemplater.com/docs/tag-types/>, <https://docxtemplater.com/docs/faq/>; y el paquete
  3.71.1 instalado (`js/inspect-module.js`: `getAllStructuredTags()` sin `render`; el `.d.ts` declara
  `export default class` pero el archivo es CommonJS).
- PizZip 3.3.0 (`js/zipEntry.js`); especificación ZIP (APPNOTE) § 4.3.12 y § 4.3.16; `node:zlib`
  `maxOutputLength`.
- Garage: <https://garagehq.deuxfleurs.fr/documentation/quick-start/>,
  `.../reference-manual/configuration/`, `.../reference-manual/s3-compatibility/`,
  `.../reference-manual/admin-api/`, `.../operations/debugging/`.
- Cloudflare R2: <https://developers.cloudflare.com/r2/api/s3/api/>.
- MinIO: <https://github.com/minio/minio> (README, repositorio archivado).
- `packages/database/README.md` (tablas aisladas y de solo escritura); `docs/diseno/008-S0-02-plantilla-docx-pdf.md`.
- Plan y journal locales: `tmp/mvp/fase-0/010-F0-08-plantillas-versionadas/`.

## Queda abierto

- **Fase 1 — lenguaje del esquema:** el `.docx` etiquetado de S0-02 usa `{#x}{x}{/x}` (texto opcional)
  y `{.}` en una lista de textos simples; ninguno de los dos cabe en `text`/`list`. Decidirlo al
  diseñar el FO-EM-05 definitivo, igual que `{^lista}` ("si no hay elementos"), que hoy da
  `kind_mismatch`.
- **Objetos huérfanos:** cada registro rechazado como `duplicate_*` deja el objeto ya escrito (2
  objetos para 1 versión en la validación). Inofensivo; si molesta, comprobar duplicados antes del
  `put` o conciliar con un trabajo programado.
- **Fase 1:** `DocumentRenderer`, fotos por XML crudo, `PdfConverter` con Gotenberg 9.12.0, FO-EM-04,
  FO-EM-05 definitivo y fijar la versión a la auditoría al crearla.
- **Fase 3 (o antes):** plantillas `.xlsx` del FO-EM-15 con la forma de su hoja.
- **Resuelto en F0-21** (`023-F0-21-formatos-documentos-entidad.md`: pantalla del Jefe; el esquema sale del diseño; el comando ya no existe). Antes, **F0-12:** ruta HTTP con `platform:form_template:register`, qué rol la recibe y bitácora del
  operador.
- **Despliegue:** bucket de R2 privado, credenciales solo sobre él, región `auto`.
- **Pendiente 8 del documento de decisiones** (control documental de la entidad): sigue abierto.

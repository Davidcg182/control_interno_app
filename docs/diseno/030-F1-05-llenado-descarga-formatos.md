# 030 · F1-05 · Llenado y descarga de formatos

**Fase:** 1 · **Fecha de cierre:** 2026-12-31 · **Tipo:** feature
**Módulos y rutas:** `packages/documents` (`docx-filler.ts`, `docx-renderer.ts`, `gotenberg-pdf-converter.ts`), `modules/platform`
(`form-definition.ts`, `describe-form.ts`, `render-form.ts`, `get-base-form.ts`), `modules/audits` (`audit-plan-form.ts`,
`download-audit-plan.ts`, `infrastructure/forms/`), `packages/database` (migración `audit-form-versions`), `apps/api`
(`audit-plan-routes.ts`), `apps/web` (`audit-plan-download.tsx`, "Formatos")

## Qué entrega

Quien ve una auditoría descarga su plan (FO-EM-03) en Word, o en PDF a pedido, con el formato oficial de su entidad o con uno base
provisional si aún no hay. Hoy lleva líder, acompañantes y normas. Verificado por HTTP real con Jefe, auditor y auxiliar, 404 entre
entidades, el recorrido base → oficial → anulada → base, la base de datos con el rol de aplicación y extremo a extremo.

## Decisiones

| Decisión | Motivo | Quién |
|---|---|---|
| Sin formato oficial se usa uno base de la app, con aviso; el auditor no sube plantillas | Su archivo no tendría marcadores y dos auditorías de la entidad saldrían distintas | Usuario |
| Si se anula la versión fijada, la auditoría pasa a la que corresponda mientras el plan no esté aprobado | Se anula porque era un error | Usuario |
| Al subir: un marcador desconocido o de otro tipo se rechaza; uno que falta se avisa | Lo primero saldría vacío o roto; lo segundo es decisión de la entidad | Usuario |
| La versión se elige así: la fijada si vive → la del día en que se creó la auditoría → la de hoy → la base | Una versión nueva no cambia auditorías en curso | Claude |
| Descarga todo el que ve la auditoría, también el auxiliar | El documento no muestra nada que no esté en pantalla | Claude |
| La descarga es `POST`; fija la versión y escribe la bitácora antes de entregar | Cambia datos, así que exige `Origin` propio; sin rastro no hay entrega | Claude |
| El módulo dueño declara los campos y el diseño base; `platform` los recibe por `FormDefinitions` | `platform` no conoce los formatos de cada módulo | Claude |
| Las firmas y las casillas de aprobación ya están en el catálogo y salen vacías | F1-08 no obligará a subir el formato otra vez | Claude |
| Al completar los campos manda el tipo del esquema de la versión, no el del catálogo | Una versión subida antes del catálogo puede pedir otro tipo | Claude |
| `{@x}` sale siempre vacío en el motor | Su contenido entra como XML sin escapar | Claude |
| Un `.docx` que toma contenido de fuera se rechaza al subirlo (`external_content`) | Defensa en profundidad: quien convierte no debe visitar direcciones que elige otro | Claude |
| Se llena en el proceso aislado que ya leía archivos, con un solo turno | El diseño lo sube una persona: se trata como hostil | Claude |
| La versión fijada va en `audit_form_versions`, sin FK a `platform` | Vienen otros cuatro formatos; un módulo no referencia tablas de otro | Claude |
| `composeAuditPlan` va aparte de `composeAudits` | El trabajo de recordatorios no debe pedir almacenamiento ni Gotenberg | Claude |
| Un formato sin datos sale igual al original: marcar solo agrega, nunca quita renglones, filas ni recuadros | Lo que la app no llena se llena a mano | Usuario |
| `{x}{^x}____{/x}` cuenta como un solo campo de texto | El renglón lo decide el diseño, no la app, y sirve para los demás formatos | Claude |
| `audits` envía la agenda con nueve filas, vacías las que falten | Son las del formato original; una fila de más por actividad solo a partir de la décima | Claude |
| El `.docx` base se versiona, sin logo, nombres ni metadatos de autor | No es un documento real; una prueba lo comprueba | Claude |

## Alternativas descartadas

- **Guardar cada documento generado:** solo importa al firmar (F1-08).
- **Una columna en `audits` para la versión:** serían cinco, una por formato.
- **`stripInvalidXMLChars` de docxtemplater:** deja pasar U+FFFE y mitades sueltas de pares de caracteres.
- **Leer las relaciones del `.docx` con expresiones regulares:** se podían burlar; se usa `@xmldom/xmldom`.
- **Cambiar los recuadros SI/NO por texto enmarcado:** quitaba los del original; la marca va dentro de ellos.
- **Un párrafo propio para las normas y una fila normal para las firmas:** las dos líneas de más pasaban el formato a dos hojas.

## Mediciones

En un portátil, contra la API de desarrollo (31/12/2026):

- Word: 0,3 s. PDF: 1,0 s con Gotenberg recién iniciado y 0,4 a 0,7 s después.
- Con Gotenberg detenido, el PDF responde 503 en 0,3 s y el Word sigue en 0,3 s.
- Ni Gotenberg 9.12.0 ni LibreOffice 26.8 visitan una imagen enlazada ni un campo `INCLUDEPICTURE` (con control positivo).

## Desvíos del plan

- `API_DISABLE` no existe en Gotenberg 9.12.0: se usan las opciones por función y las `LIBREOFFICE_DENY_*`.
- `FormDefinitions` no tiene `find`, y `FormDesignStore.get` recibe el diseño registrado (clave y SHA-256), no solo la clave.
- Los rechazos se llaman `busy`, `failed` y `pdf_unavailable` en `audits`; la API responde `reader_busy` al primero.
- `.gitignore` excluía el diseño base (`*.docx`): se agregó la excepción `*.base.docx` de `infrastructure/forms/`.
- También se quitó el autor de los metadatos del formato oficial con marcadores, que no se versiona.

## Fuentes

`documentos/decisiones_mvp_copiloto_auditor.md` §§ 0, 1 y 6; `FO-EM-03 Plan de Auditoría.doc`;
[Gotenberg, LibreOffice](https://gotenberg.dev/docs/libreoffice/convert) y
[configuración](https://gotenberg.dev/docs/configuration), más `gotenberg --help` de la imagen 9.12.0;
[docxtemplater, tipos de marcador](https://docxtemplater.com/docs/tag-types/) y
[configuración](https://docxtemplater.com/docs/configuration/); código instalado de Fastify 5 (`lib/reply.js`: un `Buffer` no pasa
por el serializador).

## Queda abierto

- Los demás campos del FO-EM-03 y exigir una norma: F1-06.
- Firmas, documento guardado con su *hash*, conservar la versión de un plan aprobado e impedir aprobar con el formato
  provisional: F1-08.
- Fotos dentro del documento y los demás formatos: Fases 2 a 5.
- Gotenberg en Cloud Run y su autenticación; medir allí el arranque en frío: despliegue.

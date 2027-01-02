# 033 · F1-08 · Aprobación y firma del plan

**Fase:** 1 · **Fecha de cierre:** 2027-01-01 · **Tipo:** feature
**Módulos y rutas:** `modules/audits` (`domain/plan-approval.ts`, `domain/drawn-signature.ts`, `application/approve-audit-plan.ts`,
`add-signed-plan-document.ts`, `start-plan-version.ts`, `download-plan-document.ts`, `infrastructure/audit-plan-versions.ts`,
`object-storage-plan-documents.ts`), `packages/documents` (`stroke-image.ts`, `docx-images.ts`), `modules/platform` (`render-form.ts`),
`packages/database` (migraciones `audit-plan-approvals*`), `apps/api` (`audit-plan-approval-routes.ts`), `apps/web`
(`signature-pad.tsx`, `approve-plan-dialog.tsx`, `audit-plan-approval.tsx`, `audit-plan-versions.tsx`)

## Qué entrega

El Jefe o el auditor líder aprueba el plan. Queda bloqueado, con sus normas, y guardado en PDF con cero, una o dos firmas
dibujadas en la app; se habilita el paso 2. Después se puede subir el PDF firmado o crear una versión nueva con motivo.
Verificado por HTTP real (permisos, 404 entre entidades, Gotenberg detenido), en el navegador con mouse y toque, y en la base
con el rol de aplicación.

## Decisiones

El usuario aprobó el 01/01/2027 las que en el plan figuraban como «De Claude, para revisar» (D10 a D19).

| Decisión | Motivo | Quién |
|---|---|---|
| Aprobar bloquea el plan y habilita el paso 2, aunque falten firmas; la que falte se avisa | Firmar por fuera no debe frenar la auditoría | Usuario |
| Firman el auditor líder y el líder del proceso, dibujando cada vez o en un PDF firmado | Ni imágenes de firmas ni firmas guardadas | Usuario |
| Las firmas se dibujan al aprobar; después solo entra el documento firmado, reemplazable | El documento aprobado no cambia | Usuario |
| La firma del líder se puede dibujar en la sesión del Jefe | La bitácora dice quién aprobó | Usuario |
| Todas las casillas son obligatorias menos observaciones, y el formato debe ser el oficial | Un plan aprobado no puede estar a medias | Usuario |
| Basta con que apruebe el Jefe o el auditor líder. La aprobación del Secretario, que pide el PR-EM-01, la gestionan ellos y la app no la controla | Es responsabilidad de ellos socializar el plan, por fuera de la app o con ella | Usuario |
| El navegador envía puntos y el servidor los dibuja | Nadie puede pasar una imagen como firma, ni llamando a la API, y no se abren imágenes ajenas | Claude |
| El documento aprobado se entrega solo en PDF | De un Word, la imagen de la firma se copia con un clic | Claude |
| Sin PDF no se aprueba (503) | Aprobar sin documento dejaría un *hash* de nada | Claude |
| El archivo se guarda antes de la transacción | Al revés podría quedar un plan aprobado sin documento. El costo es un posible huérfano | Claude |
| Tres tablas de solo escritura y ninguna columna de estado | El estado se deduce; no hay dos verdades | Claude |
| La aprobación guarda la versión del formato y la del texto de cada norma | Todo lo normativo está versionado | Claude |
| Subir el firmado quita el aviso de las dos firmas, con una confirmación | La app no puede comprobar qué firmas trae un PDF | Claude |
| La firma flota sobre un renglón de 1 punto y mide 3 × 1 cm | Ver «Mediciones» | Claude |
| Un rechazo que dice que lo visto cambió cierra el diálogo; uno pasajero lo deja con las firmas | Hay que revisar lo nuevo antes de firmarlo; por un PDF caído nadie debe firmar dos veces | Claude |

## Alternativas descartadas

- **Imagen de la firma en la línea:** ninguna altura útil cabe en la hoja del formato oficial.
- **Fondo blanco en la imagen:** taparía los renglones; la transparencia funciona en Gotenberg.
- **Aprobar sin documento y generarlo después:** dejaría aprobado algo que nadie puede mostrar.
- **Columna de estado en `audit_plans`:** podría contradecir a las filas de aprobación y anulación.

## Mediciones

Del 01/01/2027, con Gotenberg local y el FO-EM-03 oficial:

- Imagen en la línea, de 2 a 17 mm de alto: 2 páginas. Flotante sobre un renglón de 10 puntos: 2. Flotante sobre uno de 1 punto: 1.
- Con 12 mm la firma tapa la fecha de entrega; con 10 mm solo roza el borde de la casilla SI.
- La firma más larga que se acepta (3000 puntos de lado a lado) se dibuja en 0,24 s; la primera versión tardaba 5 s.
- Aprobar con dos firmas por HTTP: 0,8 s. El PDF guardado pesa 55 KB.

## Desvíos del plan

- La firma iba a medir 5 × 1,7 cm en la línea: el supuesto de que cabía resultó falso.
- `AuditPlanDocuments.put` recibe a qué plan pertenece y devuelve clave, *hash* y tamaño: son asunto del adaptador.
- `signatures` es un objeto por firmante, no una lista: no puede traer dos veces la misma.
- Las vistas suman `canManage` (plan), `signers` (formato) y `planApproved` (normas), para que la web no deduzca reglas.
- El encabezado de la app baja de línea en el celular: la página del Jefe era más ancha que la pantalla y descuadraba el diálogo.

## Fuentes

[docxtemplater, Raw XML](https://docxtemplater.com/docs/tag-types/);
[`setPointerCapture`](https://developer.mozilla.org/en-US/docs/Web/API/Element/setPointerCapture) y
[`touch-action`](https://developer.mozilla.org/en-US/docs/Web/CSS/Reference/Properties/touch-action) en MDN;
[zlib de Node 24](https://nodejs.org/docs/latest-v24.x/api/zlib.html);
`docs/diseno/008-S0-02-plantilla-docx-pdf.md`; PR-EM-01, actividad donde se aprueba y se concerta el plan.

## Queda abierto

- La app prueba quién aprobó, no quién trazó cada firma.
- Un PDF subido no pasa por antivirus: revisarlo al planear el despliegue.
- Limpieza de PDF huérfanos (con firmas y sin fila que los nombre): con el despliegue, en la limpieza semanal de todo el almacenamiento (`000-D0-6-seguridad-base.md`).
- El paso pausado y las firmas pendientes en Inicio: F1-09.

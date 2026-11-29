# 000 · D0-5 · Infraestructura cloud del beta

**Fase:** 0 · **Fecha de cierre:** 2026-11-26 · **Tipo:** decisión de arquitectura
**Módulos y rutas:** todavía no hay código. Rige `infra/`, el despliegue de `apps/api`, `apps/web` y
`services/extractor`, y los trabajos programados de depuración.

## Qué entrega
Dónde corre cada pieza del beta y cómo se paga cuando crezca. Criterio principal: **la capa
gratuita permanente**, porque el beta (1 auditor, máximo 2 personas con las pruebas) no tiene
financiación. Después: integración con el stack ya decidido. La facilidad de uso de la consola se
descartó como criterio. Las cuentas de GCP y AWS ya son antiguas: las ofertas para cuentas nuevas o
de 12 meses no cuentan.

## Decisiones

| Decisión | Motivo | Quién |
|---|---|---|
| **API: un solo contenedor de Fastify en Google Cloud Run**, región `us-east4` | Capa gratuita permanente (2 M de solicitudes, 180.000 vCPU-s y 360.000 GiB-s al mes en facturación por solicitud). Corre el mismo Dockerfile de desarrollo, admite *streaming* (SSE) y solicitudes de hasta 60 min, y atiende varias solicitudes por instancia: la espera al modelo se cobra una vez por instancia, no por solicitud | Usuario, a propuesta de Claude |
| **Extractor (Python) como Cloud Run Job** que se lanza al encolar, vacía la cola y termina | La cola en Postgres sigue siendo el contrato. Un proceso que consulta la cola sin parar mantendría Neon encendido (0,25 CU × 730 h ≈ 182 CU-h, más que las 100 gratuitas) | Claude, aceptado |
| **PDF con Gotenberg** como servicio de Cloud Run | Imagen oficial con LibreOffice que escala a cero. Resuelve la elección pendiente "Gotenberg o `libreoffice-convert`"; S0-02 confirma la calidad de la conversión | Claude, aceptado |
| **Front (SPA): Cloudflare** (Workers con archivos estáticos o Pages), plan gratuito | Tráfico estático gratuito e ilimitado, con uso comercial permitido. El plan gratuito nunca factura: si algo excede un límite, falla | Usuario, a propuesta de Claude |
| **Base de datos: Neon** (Postgres *serverless*), `us-east-1`, plan Free | 1 GB por proyecto y 100 CU-h al mes, escala a cero tras 5 min, y trae pgvector, RLS y roles propios (rol de aplicación sin `BYPASSRLS`). Sus ramas sirven para entornos de prueba. Mismo corredor físico que `us-east4` (1–2 ms) | Usuario, a propuesta de Claude |
| **Neon Free no cobra nunca:** al agotar el cómputo se suspende hasta el mes siguiente y al llegar a 1 GB fallan las escrituras (las lecturas siguen). Se pasa a **Launch** apenas haya ingresos | Launch cobra desde el primer uso, sin mínimo: USD 0,106 por CU-h y 0,35 por GB-mes guardado (se paga por lo almacenado, se escriba o no). Alerta al 80 % del almacenamiento | Usuario |
| **Evidencias en Cloudflare R2, solo si hace falta guardarlas** | 10 GB gratis, sin costo de salida, compatible con S3 (el mismo adaptador sirve para MinIO en local). Puede que el producto no necesite conservar las evidencias | Usuario |
| **Historial de cambios por fila** (`RecordChange`: quién creó o actualizó qué fila de qué tabla y cuándo): lo reciente en Postgres y lo viejo **archivado en BigQuery** | Es la tabla que más crecerá. BigQuery regala 10 GiB de almacenamiento y 1 TiB de consultas al mes, está en la misma cuenta de GCP y sirve para consultar por tabla, usuario y fechas. Tabla particionada por mes y carga por lotes (no *streaming*, que se cobra) | Usuario (BigQuery frente a NoSQL), a propuesta de Claude |
| **Claves de idempotencia** (`IdempotencyKey`): se borran a diario lo que tenga más de 24 h, sin archivar | Es basura operativa. Se guarda el hash de la respuesta, no la respuesta completa | Usuario |
| **Trabajos de depuración: Cloud Scheduler → Cloud Run Job**, nunca `pg_cron` | `pg_cron` solo corre con el cómputo de Neon encendido: con escala a cero, las tareas se saltan sin aviso. El Job archiva por lotes con identificador (reintentar no duplica), verifica el conteo y solo entonces borra | Claude, aceptado |
| **Sin tiempo real en el MVP.** El copiloto responde por SSE durante la respuesta, y el estado de la extracción se consulta con TanStack Query (`refetchInterval`) solo mientras haya evidencias pendientes | Un canal abierto todo el día cuesta con estos servicios: Cloud Run cobra mientras la solicitud está abierta (8 h/día ≈ 630.000 vCPU-s/mes, 3,5 veces la capa gratuita) y `LISTEN/NOTIFY` mantiene Neon encendido | Usuario, a propuesta de Claude |
| **Tiempo real futuro** (portal del auditado, varios auditores, alertas): detrás de un puerto, con un servicio que sostenga las conexiones (Cloudflare Durable Objects con WebSockets que hibernan, o Ably/Pusher). La API publica y el navegador se suscribe allí | Cloud Run y Neon no quedan despiertos esperando. El nombre del puerto se agrega al glosario con la feature | Claude, aceptado |
| **Residencia de datos:** Estados Unidos | Ninguna opción gratuita está en Colombia. EE. UU. figura en la lista de países con nivel adecuado de la SIC (Circular Externa 005 de 2017), así que la transferencia es legal. Debe constar en el acuerdo con la entidad (A0-01). El diseño por puertos acota una mudanza | Usuario |
| **Presupuesto en GCP:** alerta de presupuesto y `max-instances` bajo desde el primer despliegue | Las cuentas tienen facturación activa: Cloud Run cobra lo que exceda la capa gratuita y no tiene tope propio | Claude, aceptado |

## Alternativas descartadas
- **Una Lambda (o Cloud Function) por endpoint:** dividir no ahorra (se cobran los mismos segundos) y suma arranques en frío, grupos de conexiones y despliegues; además contradice el monolito modular. Si algún día se va a AWS, sería **una sola Lambda** con toda la API (`@fastify/aws-lambda`) y *Function URL*, no API Gateway, cuya capa gratuita dura 12 meses.
- **Lambda frente a Cloud Run:** las dos son gratis en el beta; Lambda cobra cada espera al modelo por separado (una solicitud por instancia).
- **Cloud SQL y RDS:** sin capa gratuita permanente (≈ USD 10–15/mes la instancia más pequeña).
- **Supabase:** 500 MB y pausa del proyecto tras una semana con poca actividad; su autenticación y su almacenamiento se cruzan con puertos propios.
- **Aiven:** 1 GB sin escala a cero; quedó como alternativa si un proceso necesita la base siempre encendida.
- **Vercel Hobby:** solo uso personal no comercial. **Netlify:** tope de créditos que pausa el sitio. **Firebase Hosting:** ≈ 360 MB de transferencia al día. **CloudFront + S3:** generoso, pero más piezas que configurar sin ventaja frente a Cloudflare.
- **Cloudflare Workers para la API:** ≈ 10 ms de CPU por solicitud en el plan gratuito, sin Python ni LibreOffice.
- **Render, Railway, Fly.io:** sin capa gratuita útil (se duermen o no existe).
- **Oracle Cloud (región Bogotá):** la única región en Colombia, pero su capa gratuita se recortó en 2026, fija la región principal, suele no tener capacidad y obliga a administrar servidores.
- **NoSQL (Firestore, MongoDB Atlas, DynamoDB) para el archivo de cambios:** capas más pequeñas (salvo DynamoDB, que sumaría AWS) y peores para consultas por rango y agregaciones.
- **Repartir los datos en varios proyectos de Neon** para sumar GB gratis: rompe la base única con RLS.

## Mediciones
Estimaciones de capacidad del beta (no medidas, calculadas con las cuotas):

- **Almacenamiento de Neon:** ≈ 25–30 MB por auditoría con unas 200 evidencias (texto, *embeddings* e historial de conversación) → 30 a 40 auditorías en 1 GB. Se alarga con `halfvec` y podando los *checkpoints* de LangGraph.
- **Cómputo de Neon:** ≈ 400 h encendida al mes con 0,25 CU; una jornada laboral usa ≈ 200 h aunque trabajen varios a la vez.
- **Cloud Run:** un auditor intenso usa ≈ 20–30 h de las ≈ 50 h gratuitas; cada hora extra cuesta menos de USD 0,10.
- **Historial de cambios por fila:** 1–3 KB por fila; un auditor genera ≈ 10–60 MB/mes.
- **Capacidad total estimada del beta:** 5 a 10 auditores activos; el límite es el almacenamiento.

## Desvíos del plan
— ninguno. La infraestructura figuraba como decisión abierta del plan general (sección 6).

## Fuentes
- Neon: <https://neon.com/faqs/free-plan-limits-and-quotas>, <https://neon.com/pricing>, <https://neon.com/docs/extensions/pg_cron>
- Cloud Run: <https://cloud.google.com/run/pricing>
- BigQuery: <https://cloud.google.com/bigquery/pricing>
- Cloudflare: <https://developers.cloudflare.com/workers/platform/pricing/>, <https://developers.cloudflare.com/r2/pricing>, <https://developers.cloudflare.com/r2/buckets/bucket-locks/>
- AWS Lambda y API Gateway: <https://aws.amazon.com/lambda/pricing/>, <https://aws.amazon.com/api-gateway/pricing/>
- Vercel: <https://vercel.com/docs/platform/fair-use-policy>
- SIC, Circular Externa 005 de 2017 (países con nivel adecuado de protección).
- `documentos/decisiones_mvp_copiloto_auditor.md`, sección 6.

## Queda abierto
- **Proveedor de identidad administrado** (Keycloak en Cloud Run encaja mal: JVM, arranque lento, base propia). Candidatos: Google Identity Platform, Zitadel Cloud, Auth0. Antes de entregar la Fase 1.
- **Cómo se llena `RecordChange`** (*triggers* en Postgres o desde los repositorios) y su plazo en caliente: en la feature que lo cree.
- **Archivo de la bitácora (`ActivityLog`):** se queda en Postgres; si crece, sigue la misma ruta hacia BigQuery cuidando que el archivo no se pueda modificar.
- **Dominio propio y mapeo a Cloud Run**, despliegue con GitHub Actions e infraestructura como código en `infra/`: en la feature de despliegue.
- **Verificar las cifras** de las capas gratuitas en las páginas oficiales antes del primer despliegue; cambian con frecuencia.

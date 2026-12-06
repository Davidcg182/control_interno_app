# @app/storage

Almacenamiento de objetos detrás de un puerto técnico, sin datos de negocio. Garage en local y en
pruebas, Cloudflare R2 en el beta; los dos hablan la API de S3. El porqué:
`docs/diseno/010-F0-08-plantillas-versionadas.md`.

## Qué publica

| Entrada | Qué es |
|---|---|
| `@app/storage/object-storage` | Puerto `ObjectStorage`: `put(key, bytes)`, `get(key)` (`null` si no existe) y `exists(key)` |
| `@app/storage/s3` | `createS3ObjectStorage({ endpoint, region, bucket, accessKeyId, secretAccessKey, timeoutMs, forcePathStyle })` con `@aws-sdk/client-s3` |
| `@app/storage/testing` | `testObjectStorage()`: el Garage de la corrida de integración |

Solo lo importa el `infrastructure/` de un módulo (`platform` lo adapta a `FormDesignStore`) y la raíz
de composición, que lo construye.

## Reglas del adaptador

- **Escribir una sola vez.** `put` sobre una clave existente con los mismos bytes no hace nada (un
  reintento); con otros bytes lanza y no toca el objeto. Garage **ignora** `If-None-Match: *` y
  sobrescribiría (medido con v2.6.0), así que `put` consulta antes con `HeadObject`. En R2 el
  `If-None-Match: *` además cierra la carrera entre dos escritores: el segundo recibe 412 y falla.
- **Timeout en cada llamada** (`abortSignal: AbortSignal.timeout(timeoutMs)`): si el servidor no
  responde, la llamada lanza y quien la usa falla cerrado.
- Las claves las arma el módulo dueño, con la entidad como prefijo
  (`entities/<entityId>/form-templates/<versionId>.docx`). El almacenamiento no tiene RLS: la segunda
  barrera es que solo la fila (bajo RLS) conoce la clave.

## Configuración

Variables `OBJECT_STORAGE_*` de `.env.example`. Local: `pnpm dev:up` levanta Garage
(`infra/garage/dev/garage.toml`, sin secretos) en `127.0.0.1:3900`, región `garage`, con el bucket y la
clave de `.env` creados al arrancar (`--single-node --default-bucket`). R2: endpoint
`https://<ACCOUNT_ID>.r2.cloudflarestorage.com`, región `auto`, bucket privado y una clave con permiso
solo sobre él.

## Pruebas

`*.int.test.ts` corren en el proyecto `integration` de Vitest: `test/global-setup.ts` levanta **un**
Garage por corrida con la misma imagen y configuración de Compose y entrega la conexión con
`inject('objectStorage')`. El *timeout* se prueba contra un servidor TCP que acepta y nunca responde.

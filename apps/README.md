# Apps

Adaptadores conductores: `api` (Fastify, F0-05; guía en `api/README.md`) y `web` (React + Vite, F0-06; guía en `web/README.md`). La API importa `application` y `contracts` de los módulos, y solo `api/src/composition-root.ts` importa `infrastructure`; la web importa solo `contracts`. Ver `modules/README.md`.

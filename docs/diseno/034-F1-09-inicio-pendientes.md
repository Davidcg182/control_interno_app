# 034 · F1-09 · Inicio con pendientes y avances

**Fase:** 1 · **Fecha de cierre:** 2027-01-01 · **Tipo:** feature
**Módulos y rutas:** `modules/audits` (`domain/plan-attention.ts`, `application/get-audit-overview.ts`, `infrastructure/audit-overview-rows.ts`,
`audit-views.ts`), `apps/api` (`GET /api/audit-overview`), `apps/web` (`routes/_authenticated/home.tsx`, `home-tasks.tsx`, `home-progress.tsx`,
`home-list.tsx`, `use-home-summary.ts`, `lib/home-summary.ts`, lista de `/audits`)

## Qué entrega

Al entrar, cada persona ve qué le toca hacer, con enlace a donde se resuelve, y cómo va lo que puede ver. Depende de sus capacidades,
no del nombre de su rol. Verificado por HTTP y en el navegador con Jefe, auditor, auxiliar y operador, y comparando los conteos con las
filas de Postgres leídas con el rol de aplicación.

## Decisiones

| Decisión | Motivo | Quién |
|---|---|---|
| El Jefe ve los planes sin aprobar de toda la entidad, en «Lideras tú» y «A cargo de otro auditor» | Puede terminarlos todos, pero no todos le tocan primero | Usuario |
| El operador ve las solicitudes de normas por responder | No recibe otro aviso | Usuario |
| Una solicitud respondida se muestra 15 días | Registrar quién la leyó pedía una tabla | Usuario |
| Aviso desde 5 días antes de la fecha de inicio del plan, si sigue sin aprobar | — | Usuario |
| Sin «rechazadas»; «Completadas» solo si hay; los recordatorios siguen en la campana | Nadie rechaza una auditoría, y repetir avisos confunde | Usuario |
| Un endpoint nuevo solo para auditorías; la web une equipo, formatos y solicitudes | Ningún módulo lee a otro, y el fallo de uno no tumba la pantalla | Claude |
| Lo pendiente se calcula en el dominio y no se guarda | No hay dos verdades: sale de las mismas funciones que usa la pantalla del plan | Claude |
| La respuesta nunca lleva el contenido del plan | Inicio solo necesita conteos y la fecha de inicio | Claude |
| Cinco consultas por conjunto en una transacción | Una por auditoría crecería con la lista | Claude |
| Hasta 200 auditorías, y lo dice si hay más | Un conteo recortado en silencio sería falso | Claude |
| Entre las vencidas va primero la más reciente | Una abandonada hace meses no debe tapar la de ayer | Claude |
| «Estás al día» espera también a que termine una relectura, y no sale si algo falló | Lo guardado en caché puede ser de antes del último cambio | Claude |
| Una invitación que el actor no puede gestionar no es un pendiente suyo | No tendría cómo resolverla; se ve en «Invitaciones sin aceptar» | Claude |

## Alternativas descartadas

- **Un endpoint que reúna todo el Inicio:** ahorra solicitudes, pero mezcla tres módulos y une sus fallos.
- **Gráficos:** son pocos conteos; basta con texto.

## Mediciones

Del 01/01/2027, con los datos de desarrollo y todo en local, ocho lecturas seguidas pasando por Vite:

| Quién | Auditorías | Respuesta | Tiempo |
|---|---|---|---|
| Jefe | 155 | 43 KB | 54 a 113 ms |
| Auditor | 117 | 33 KB | 56 a 114 ms |
| Auxiliar | 47 | 13 KB | 53 a 174 ms |

Leer los planes sin aprobar con su contenido resulta aceptable. Casi todos los de desarrollo están vacíos: con 200 planes largos no se midió.

## Desvíos del plan

- `viewsOf` pasó a `audit-views.ts`, para compartirla sin un ciclo entre archivos.
- Las auditorías de «Cómo va» se listan por paso, con el mismo tope de 5: el auxiliar y el acompañante necesitan verlas, no solo contarlas.
- Si algo falla y no hay pendientes, dice «No hay pendientes en lo que se pudo cargar».
- `pnpm e2e` corre con un solo proceso. En paralelo hacía unas 350 solicitudes en 43 s y la API admite 300 por minuto desde una dirección: una prueba
  al azar recibía 429. Subir el límite se descartó, porque es una defensa. La suite pasa de unos 45 s a 1,3 min.

## Fuentes

[PostgreSQL, `DISTINCT ON`](https://www.postgresql.org/docs/current/sql-select.html);
[TanStack Query, consultas desactivadas](https://tanstack.com/query/latest/docs/framework/react/guides/disabling-queries) y
[en paralelo](https://tanstack.com/query/latest/docs/framework/react/guides/parallel-queries).

## Queda abierto

- Cada paso de las Fases 2 a 5 suma sus pendientes; `plan-attention.ts` cubre solo el plan. Hasta la Fase 2 el auxiliar no tiene ninguno.
- El operador no recibe correo de una solicitud nueva.
- El límite de 300 solicitudes por minuto es por dirección, e Inicio del Jefe hace seis al cargar: revisarlo al desplegar si toda una oficina sale por la misma.
- Una auditoría sin fecha de inicio escrita en el plan no avisa.

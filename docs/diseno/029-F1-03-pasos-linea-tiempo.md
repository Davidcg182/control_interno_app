# 029 · F1-03 · Pasos y línea de tiempo

**Fase:** 1 · **Fecha de cierre:** 2026-12-30 · **Tipo:** feature
**Módulos y rutas:** `modules/audits` (`domain/audit-steps.ts`, `AuditRepository.updateProgress`), `apps/web`
(`components/audit-timeline.tsx`, `components/ui/tooltip.tsx`), `packages/database` (migración `audit-completed-steps`)

## Qué entrega

Quien abre una auditoría ve sus seis pasos, en cuál va y cuáles siguen bloqueados. Queda además la regla que completa y reabre
un paso, que usará la aprobación del plan (F1-08). Verificado por HTTP real con Jefe, líder y auxiliar (y 404 entre entidades), en
la base con el rol de aplicación y por extremo a extremo, incluido el toque en un celular simulado.

## Decisiones

| Decisión | Motivo | Quién |
|---|---|---|
| Cambiar un plan aprobado crea una copia editable; la versión aprobada queda anulada, visible y de solo lectura | Lo firmado no se altera | Usuario |
| Al hacerlo, los pasos posteriores se pausan con su contenido y los aprobados se aprueban otra vez | Se construyeron sobre el plan anterior | Usuario |
| Se muestran los seis pasos, desactivados y con el aviso «Disponible próximamente» | Las pantallas llegan por fases | Usuario |
| El avance es un número por auditoría (`completed_steps`, 0 a 6) | Los pasos son secuenciales: saber cuántos van dice cuáles | Claude |
| Quién y cuándo aprobó no se guarda aquí | Va en la aprobación y la bitácora (F1-08) | Claude |
| La secuencia aplica también al Jefe | Participar en cualquier paso no es saltarse el orden | Claude |
| El servidor envía el estado de cada paso ya calculado (`steps`) | La web no repite la regla | Claude |
| El paso 4 se llama «Evaluación del auditor» | Prevalece el documento de decisiones sobre la imagen del flujo | Claude |
| Los pasos son botones con `aria-disabled`, no `disabled` | Un botón deshabilitado no recibe foco ni eventos, y el aviso no saldría | Claude |
| Al recibir el foco, el aviso se abre en el siguiente cuadro de pantalla | Radix lo cierra con cualquier desplazamiento, y llegar con `Tab` a un paso fuera de la vista desplaza la página | Claude |

## Alternativas descartadas

- **Una fila por paso:** permite estados imposibles (el 3 completado sin el 2) y no guarda nada que hoy se use.
- **Solo mostrar los pasos, sin la regla:** dejaría sin entregar el desbloqueo que pide el ítem.
- **`Popover` en vez de `Tooltip`:** no abre con el mouse encima ni con el foco. Era el plan B si el toque no funcionaba.

## Mediciones

- Sin `select … for update`, dos personas que completan el mismo paso a la vez reciben ambas "completado"; con él, una recibe
  `step_already_completed`.
- Migración en la base local: las 79 auditorías existentes quedaron en 0.

## Desvíos del plan

- `lockAudit` devuelve la fila bloqueada en vez de un booleano: evita una segunda lectura del avance.
- `apps/web/src/test/setup.ts` también cambió: jsdom no trae `ResizeObserver`, que Radix usa para la flecha del aviso.

## Fuentes

`documentos/decisiones_mvp_copiloto_auditor.md`, sección 0; [Radix, Tooltip](https://www.radix-ui.com/primitives/docs/components/tooltip)
y código instalado de `@radix-ui/react-tooltip` 1.4.1 (ignora el toque y cierra al hacer clic salvo que el evento se cancele);
[WCAG 1.4.13](https://www.w3.org/WAI/WCAG22/Understanding/content-on-hover-or-focus.html);
[PostgreSQL, ALTER TABLE](https://www.postgresql.org/docs/current/sql-altertable.html);
[Drizzle, restricciones](https://orm.drizzle.team/docs/indexes-constraints).

## Queda abierto

- La aprobación y el avance deben guardarse en la misma transacción; puede requerir ampliar `updateProgress`: F1-08.
- Refrescar el detalle en la web después de aprobar (hoy se conserva 5 minutos en caché): F1-08.
- Quién puede crear la versión nueva de un plan aprobado y si indica el motivo: F1-06.
- Paso actual en la lista de auditorías y en Inicio: F1-09.
- Un paso pausado se ve «Bloqueado», igual que uno sin empezar; distinguirlos cuando tenga contenido: Fases 2 a 5.
- El aviso de un paso bloqueado deberá decir que falta completar el anterior cuando exista su pantalla: Fases 2 a 5.

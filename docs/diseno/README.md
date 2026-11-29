# Registro de diseño

Un archivo por feature o prueba de concepto terminada: `<NNN>-<id>-<slug>.md`, con el mismo nombre
que su carpeta en `tmp/mvp/fase-N/`. Esa carpeta (plan, journal y conclusión) no se versiona; este
registro sí. Una decisión de arquitectura tomada fuera de una feature (ítem `D<N>-X` del índice de
la fase) también tiene registro: usa `000` como `<NNN>`, porque no tiene carpeta en `tmp/` ni consume
la numeración correlativa.

**Cuándo:** al terminar la feature, **antes del commit**, y en el mismo commit que el código. Si la
revisión de la PR cambia una decisión, el registro se actualiza en su lugar (mismo archivo).

**Qué es:** el porqué del diseño, destilado. No copia el plan ni narra la ejecución: quien lea el
código dentro de un año tiene que entender por qué es así y qué se descartó.

## Formato

```markdown
# <NNN> · <id> · <título>

**Fase:** <N> · **Fecha de cierre:** AAAA-MM-DD · **Tipo:** feature | prueba de concepto | decisión de arquitectura
**Módulos y rutas:** rutas reales del código que entrega

## Qué entrega

2-4 líneas: la capacidad, para quién, y el criterio de aceptación que se verificó.

## Decisiones

Una por fila: decisión → motivo → quién la tomó. Incluye las respuestas a las dudas del plan.

## Alternativas descartadas

Opción → por qué no.

## Mediciones

Números que respaldan decisiones (tiempos, calidad de extracción, precisión de recuperación), con
cómo se midieron. `— ninguna` si no hubo.

## Desvíos del plan

Lo que cambió durante la ejecución y por qué. `— ninguno` si no hubo.

## Fuentes

Documentación, skills, normas o procedimientos consultados, con la sección o URL.

## Queda abierto

Lo que se vio y no entró, con a qué fase o ítem se trasladó.
```

Para una prueba de concepto, "Qué entrega" es la pregunta y la decisión tomada, y "Mediciones" es
lo central. El registro es **solo documentación**: el código del spike no se versiona y queda en
`tmp/` junto a su `conclusion.md`; aquí se cita su ruta como referencia local.

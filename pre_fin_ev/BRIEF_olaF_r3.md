# Brief de evaluación previa al cierre — Ola F (Drive como único almacén de archivos) — tercera ronda

Eres un evaluador independiente. Revisa de forma rigurosa y detallada la implementación de la **Ola F** (secciones **F1, F2, F3 y F4**) del plan de implementación del diagnóstico. Las Olas A–E ya se evaluaron en otra ronda y quedan fuera del alcance: no las puntúes, aunque debes señalar cualquier regresión que la Ola F haya causado sobre ellas.

## Dónde está el código a evaluar
- **Evalúa el árbol de la rama `fix/olaF-pre-fin` (commit `7985793`)**, ya extraído y con dependencias instaladas en el worktree
  `/home/w421/.t3/worktrees/calaire-app/fix-olaF-pre-fin`. Lee el código y ejecuta las comprobaciones **ahí**.
- Esta es la **tercera ronda** de evaluación. La primera se hizo sobre `0bd3a12` (rama `diag/F4-pendientes-archivos`) y la segunda sobre `838b6a2`; desde entonces la rama `fix/olaF-pre-fin` aplicó ajustes sobre ese commit (`git log --oneline 0bd3a12..7985793`). Evalúa el **estado actual** del árbol: las secciones F1–F4 se puntúan como quedan hoy, incluyendo lo que los ajustes hayan corregido, dejado a medias o estropeado.
- F1–F3 están integradas en `main` (merge `34af03f`); F4 y los ajustes aún **no** están integrados en `main`. Que sigan sin integrar es un hecho a tener en cuenta, no un defecto de código.
- El checkout principal `/home/w421/w421/calaire-app` (rama `main`) solo se usa para dejar tu archivo de evaluación.

## Material de partida
- Diagnóstico: `DIAGNOSTICO.md` (apartado 4.6).
- Plan: `_workspace/plans/plan_implementacion_diagnostico.md`, sección 7 (Ola F: F1, F2, F3).
- Reportes de avance de los implementadores (afirmaciones a comprobar, no evidencia; contrasta cada una con el código):
  - `_workspace/progreso/F1.md`, `F2.md`, `F3.md` (en el worktree).
  - `_workspace/progreso/F4.md` (en el worktree; pendientes de la Ola F y correcciones de la revisión de seguridad; define los pasos F4.0–F4.7 y F4.S1–S4).
  - `_workspace/progreso/F5.md` (en el worktree; reporte de los ajustes posteriores a la primera evaluación: qué se corrigió, decisiones, pasos de despliegue y lo que queda sin verificar).
  - `_workspace/progreso/REVISION-F-gemini.md` (en el worktree; revisión de seguridad previa con hallazgos #1–#17; comprueba si quedan cerrados de verdad).
- Historial: `git log` en el worktree (commits `feat(archivos)`, `feat(sgc)`, `feat(fichas)`, `feat(pt)`, `feat(casos)`, `feat(certificados)`, `feat(migraciones)`, los 9 de F4 y los de los ajustes `0bd3a12..7985793`).
- Regla del producto: **ningún archivo nuevo se guarda en Convex Storage; todo va a Google Drive**, el participante nunca accede a Drive directamente y lo heredado en `_storage` debe seguir siendo legible hasta migrarlo.

## Qué hacer
1. Para cada sección (F1 servicio común de archivos; F2 SGC; F3 PT, certificados, fichas/ARL, casos y migración de `_storage`; F4 pendientes y seguridad) comprueba paso a paso contra el código real (`src/`, `convex/`, `tests/`, `scripts/`) si lo pedido está hecho, hecho a medias o sin hacer.
2. Valora corrección (errores, casos límite, condiciones de carrera, regresiones), seguridad (autorización por entidad, secreto servidor a servidor, SSRF, exposición de ids/URLs de Drive, cabeceras de descarga, límites de tamaño y tipo), cumplimiento del plan y del diagnóstico, robustez de subida/descarga (trozos, reanudación, `Range`, limpieza de huérfanos), migración de lo heredado, calidad y mantenibilidad, cobertura de pruebas, accesibilidad de los componentes de subida y fidelidad de los reportes de avance.
3. Puedes ejecutar comprobaciones de solo lectura en el worktree: `pnpm test`, `pnpm lint`, `npx tsc --noEmit`, `pnpm sgc:validate-documents`, `git log/show/diff`, búsquedas.

## Restricciones estrictas
- **No modifiques nada** en ningún checkout salvo crear tu único archivo de evaluación. No hagas commits, no cambies de rama, no edites código ni documentos.
- No ejecutes `pnpm build`, `pnpm dev`, `npx convex dev/deploy/run`, migraciones, scripts de importación/subida ni nada que escriba en Convex, Drive o servicios externos. No ejecutes pruebas e2e de Playwright. No llames a la API de Drive.
- Hay otros evaluadores trabajando a la vez en los mismos directorios: no leas ni te bases en los demás archivos de `pre_fin_ev/`, ni los de esta ronda ni los de las anteriores (tu evaluación debe ser independiente). Si lanzas `pnpm test`, hazlo una sola vez o por archivos concretos.
- No lances subagentes.

## Entregable
Un único archivo Markdown en español en `/home/w421/w421/calaire-app/pre_fin_ev/`, con el nombre exacto que se te indique. Debe empezar con este bloque (notas de 1 a 10, se admite un decimal; la nota global es la media aritmética de las cuatro):

```
# Evaluación pre-cierre — Ola F — tercera ronda — <nombre del evaluador>

| Sección | Nota (1-10) |
|---------|-------------|
| F1 | x |
| F2 | x |
| F3 | x |
| F4 | x |
| **Global (media)** | x.xx |
```

Después, por cada sección: resumen de lo comprobado, puntos fuertes, y una lista de **hallazgos** ordenados por gravedad (bloqueante / importante / menor), cada uno con archivo y línea (`ruta:línea`), qué falla o falta, cómo reproducirlo o verificarlo, y la corrección concreta que subiría la nota. Añade una tabla con el estado de los hallazgos #1–#17 de `REVISION-F-gemini.md` (cerrado / parcial / abierto, con la evidencia). Termina con una sección «Qué haría falta para un 9 o más» con la lista priorizada de cambios. Sé exigente y concreto: una nota por debajo de 9 debe ir justificada con hallazgos verificables, y no señales como defecto algo que no hayas comprobado en el código.

Tu mensaje final debe ser solo la tabla de notas y la ruta del archivo.

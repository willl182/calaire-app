# Brief de evaluación previa al cierre — Ronda 1 (Olas A–E)

Eres un evaluador independiente. Revisa de forma rigurosa y detallada la implementación de las **Olas A, B, C, D y E** del plan de implementación del diagnóstico en este repositorio (`/home/w421/w421/calaire-app`, rama `main`). La Ola F queda fuera del alcance (no la puntúes), aunque puedes señalar regresiones que haya causado sobre A–E.

## Material de partida
- Diagnóstico: `DIAGNOSTICO.md`
- Plan: `_workspace/plans/plan_implementacion_diagnostico.md` (secciones 2–6 definen las olas A–E y sus pasos A1–A4, B1–B2, C1–C2, D1, E1–E2, con criterios de aceptación)
- Reportes de avance de los implementadores: `_workspace/progreso/` (`A1.md` … `E2.md`, `POST-E.md`, `00-base.md`). Son afirmaciones a comprobar, no evidencia: contrasta cada una con el código.
- Historial: `git log` (los commits llevan el identificador del paso, p. ej. `E2.5`, `C1.7`, `D1.3`; los merges `diag/...` marcan cada ola).

## Qué hacer
1. Lee el plan y, para cada ola, comprueba paso a paso contra el código real (`src/`, `convex/`, `tests/`, `scripts/`, `docs/`) si lo pedido está hecho, hecho a medias o sin hacer.
2. Valora corrección (errores, casos límite, regresiones), cumplimiento del plan y del diagnóstico, calidad y mantenibilidad del código, cobertura de pruebas, accesibilidad y coherencia de la interfaz donde aplique, y fidelidad de los reportes de avance.
3. Puedes ejecutar comprobaciones de solo lectura: `pnpm test`, `pnpm lint`, `npx tsc --noEmit`, `pnpm sgc:validate-documents`, `git log/show/diff`, búsquedas. 

## Restricciones estrictas
- **No modifiques nada del repositorio** salvo crear tu único archivo de evaluación. No hagas commits, no cambies de rama, no edites código ni documentos.
- No ejecutes `pnpm build`, `pnpm dev`, `npx convex dev/deploy`, migraciones, scripts de importación/subida ni nada que escriba en Convex, Drive o servicios externos. No ejecutes pruebas e2e de Playwright.
- Hay otros evaluadores trabajando a la vez en el mismo directorio: no leas ni te bases en los demás archivos de `pre_fin_ev/` (tu evaluación debe ser independiente).
- No lances subagentes.

## Entregable
Un único archivo Markdown en español en `pre_fin_ev/`, con el nombre exacto que se te indique. Debe empezar con este bloque (notas de 1 a 10, se admite un decimal; la nota global es la media aritmética de las cinco):

```
# Evaluación pre-cierre — Ronda 1 — <nombre del evaluador>

| Ola | Nota (1-10) |
|-----|-------------|
| A | x |
| B | x |
| C | x |
| D | x |
| E | x |
| **Global (media)** | x.xx |
```

Después, por cada ola: resumen de lo comprobado, puntos fuertes, y una lista de **hallazgos** ordenados por gravedad (bloqueante / importante / menor), cada uno con archivo y línea (`ruta:línea`), qué falla o falta, cómo reproducirlo o verificarlo, y la corrección concreta que subiría la nota. Termina con una sección «Qué haría falta para un 9 o más» con la lista priorizada de cambios. Sé exigente y concreto: una nota por debajo de 9 debe ir justificada con hallazgos verificables, y no señales como defecto algo que no hayas comprobado en el código.

Tu mensaje final debe ser solo la tabla de notas y la ruta del archivo.

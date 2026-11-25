# Brief común — correcciones pre-cierre ronda 1 (Olas A–E)

Repositorio: calaire-app (Next 16 + Convex). Rama de integración: `fix/pre-fin-ronda1`
(worktree `/home/w421/.t3/worktrees/calaire-app/fix-pre-fin-ronda1`).
Plan de referencia: `_workspace/plans/plan_implementacion_diagnostico.md`; decisiones del usuario 1–19 en
`_workspace/plans/propuesta_orden_documentos.md` (sección «Decisiones del usuario»).

Cinco evaluadores revisaron las Olas A–E (media 7,60). Sus informes, con archivo y línea, están en (solo lectura,
fuera del repo): `/home/w421/w421/calaire-app/pre_fin_ev/ronda1_{claude-fable-5.2,claude-opus-5.5,gemini-4-neon,gpt-6.2-astra,gpt-6.2-sol}.md`.
Objetivo: ≥ 9 en una segunda ronda con los mismos evaluadores. Cada corrección debe ser real, con prueba y documentada.
Los hallazgos son afirmaciones: verifícalos en el código antes de corregir; si alguno es falso o ya resuelto, no lo
toques y anótalo con la evidencia.

## Decisiones ya tomadas por el usuario
1. Cupos sin reclamar en el cierre: mismo criterio de la decisión 19 que el avance; solo cuentan los cupos reclamados.
   Aplica en `f05Ok`, `f05aOk` (`convex/sgc/shared.ts`), EVID-COM y motivos de F-PSEA-03.
2. Paso previo «Invitaciones a participantes» se renombra «Cupos registrados» (y su motivo). No se registra el envío real.
3. Capturas C2.6 a 390/1440 px: solo si se puede levantar la app y hay estado de sesión Playwright guardado que funcione
   sin intervención humana; si no, pendiente explícito. En todo caso corregir por código los desbordes señalados.

## Restricciones (obligatorias)
- No tocar la Ola F en curso: evitar cambios en `convex/sgc/drive.ts` y `convex/archivos/` salvo imprescindible
  (otro worktree `diag/F4-pendientes-archivos` corrige `marcarDriveRecursoUsado`; no hagas ese arreglo).
- Ningún archivo nuevo a Convex Storage: no añadir `storage.store` ni `generateUploadUrl`.
- No ejecutar `npx convex deploy`, migraciones, scripts de importación/subida ni nada que escriba en Convex prod o Drive.
- No push, no PR, no merge a `main`. No modificar `pre_fin_ev/` ni el checkout principal `/home/w421/w421/calaire-app`.
- Usa `git stash` nunca; si necesitas apartar trabajo, commit temporal.
- No lances subagentes.
- Commits en español con el estilo del repo (`fix(sgc): …`, `feat(…)`, `docs(progreso): …`), terminando con
  `Co-Authored-By: <tu modelo> <noreply@…>`. Uno o varios commits por lote, cada uno con sus pruebas y en verde.
- Textos visibles en español con tildes; solo identificadores, claves y nombres de carpeta de Drive sin tilde.

## Validación (al terminar el lote, y debe quedar en verde)
`pnpm test`, `pnpm lint`, `npx tsc --noEmit`, `pnpm sgc:validate-documents`. (Si no hay `node_modules`, `pnpm install --frozen-lockfile --prefer-offline`.)
Pruebas: vitest (`src/**/*.test.ts(x)`, `convex/**/*.test.ts`); convex-test con `// @vitest-environment edge-runtime`;
componentes/hooks con `// @vitest-environment happy-dom` + `@testing-library/react` (ya instalados).

## Reporte
Escribe `_workspace/progreso/PRE-FIN-R1-L<n>.md` (n = tu lote) con el formato de la sección 0.1 del plan: por cada
corrección, qué hallazgo de qué evaluador, archivos, commit, pruebas añadidas; al final, lista de pendientes o
descartados con su evidencia. Commitéalo con `docs(progreso): …`.
Mensaje final: resumen, cifras de las validaciones (archivos/pruebas), pendientes y hash del último commit.

## Ya hecho (Lote 1, commits 6d91894..26a4bd3 en `fix/pre-fin-ronda1`)
- `convex/_lib/archivoRef.ts` (+ `src/lib/archivo-ref.ts`): `tieneArchivoRef`, `tieneArchivoCampo`, `informePublicadoDisponible`;
  usados en EVID-ENVIO, F-PSEA-19 y F-PSEA-21.
- `unstable_rethrow` en todos los catch de `sgc/_acciones`, `resultados` y `mi-dashboard`; guarda estática
  `src/app/acciones-redirect.test.ts` (nuevas acciones deben cumplirla).
- `Toast` se reinicia por mensaje (`src/components/ui/Toast.test.tsx`).
- `convex/sgc/cierre.ts`: `evaluarTransicionesDocumentales` (paraDocumentacionPendiente / paraAprobar / paraCerrar,
  aprobación EVID-CIERRE) y `assertTransicionDocumental`, usados por `convex/sgc/panel.ts`, `convex/rondas/mutations.ts`
  (updateRondaEstado, transitionRondaEstado), `convex/agent/mutations.ts` y `convex/agent/sgcMutations.ts`, y por la
  aprobación de EVID-CIERRE en `convex/sgc/expediente.ts`. Pruebas en `convex/sgc-cierre.test.ts` (con un sembrado
  `sembrarRondaLista` de ronda con checklist completo, reutilizable).

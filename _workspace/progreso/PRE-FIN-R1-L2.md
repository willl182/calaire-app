# Lote 2 — Cierre y avance con una sola regla (Olas B y C)

Rama `fix/pre-fin-ronda1`. Los apartados 2.1–2.9 se validaron el 25 de noviembre de 2026 a las 13:32 (Bogotá) con `pnpm test` (41 archivos, 234 pruebas), `pnpm lint`, `npx tsc --noEmit` y `pnpm sgc:validate-documents` (F-PSEA-19, F-PSEA-20 y F-PSEA-21 válidos).

## L2.1 Una sola regla documental — hecho

- Hallazgos de Claude Opus 5.5 B-1/C-1, Gemini 4 Neon B-2, GPT-6.2 Sol B-3 y Claude Fable 5.2 B-10.
- Cambios. `convex/_lib/sgc/expediente.ts` aplica los criterios de Drive a los documentos manuales. Un recurso retirado, sin enlace editable, reemplazado sin enlace o motivo, o marcado «no aplica» sin justificación queda pendiente. Los registros con evaluación nativa se resuelven con sus propios datos. EVID-CIERRE se evalúa al final, una vez conocidos los bloqueantes del expediente y del checklist operativo.
- `convex/sgc/cierre.ts` consume esta evaluación en las transiciones del panel, las mutaciones de ronda y las del agente. `collectDriveCierreCalidad` y `evaluateDriveCierreCalidad` conservan el diagnóstico de Drive y delegan los documentos con evaluación nativa al avance. `convex/sgc/panel.ts` y `src/server/sgc/panel.ts` conservan el checklist de cadenas para sus consumidores.
- Pruebas. `src/server/sgc/expediente.test.ts` cubre siete variantes manuales. `src/server/sgc/cierre.test.ts` cubre nativos pendientes en Drive y la ausencia de recurso. `convex/sgc-cierre.test.ts` conserva la matriz de cinco entradas con aprobación ausente, retirada y vigente.
- Commit `4bcc2e4`. Validación completa en verde.

## L2.2 Cupos reclamados — hecho

- Hallazgos de Claude Fable 5.2 B-2/B-7, Gemini 4 Neon B-2/B-3 y GPT-6.2 Sol B-3.
- Cambios. `convex/sgc/shared.ts` exige al menos un cupo reclamado o la justificación F-PSEA-05. F-PSEA-05A cuenta solo fichas enviadas de cupos reclamados y conserva la opción de justificación. `convex/_lib/sgc/expediente.ts` evalúa EVID-COM sobre los ingresos registrados de cupos reclamados. F-PSEA-03 muestra ese mismo denominador mediante el motivo de `convex/sgc/autollenado.ts`.
- Pruebas. `convex/sgc-autollenado.test.ts` comprueba el motivo 1/2 y que una ficha enviada de un cupo sin reclamar no cubre la de un cupo reclamado. `convex/sgc-cierre.test.ts` cierra con un cupo sin reclamar.
- Commit `4bcc2e4`. Validación completa en verde.

## L2.3 Revisión de F-PSEA-05 — hecho

- Hallazgos de Claude Fable 5.2 B-4, Gemini 4 Neon B-3, GPT-6.2 Astra B-3 y GPT-6.2 Sol B-2.
- Cambios. `convex/sgc/expediente.ts` usa el estado automático de `convex/sgc/autollenado.ts` al aceptar «Marcar revisado». El avance exige los datos vigentes y la marca. El motivo identifica los datos faltantes si se retiran y `AccionPrincipal.tsx` usa el subestado para habilitar la acción. Una marca previa se puede quitar aunque falten datos.
- Pruebas. `convex/sgc-expediente.test.ts` verifica el rechazo inicial, la revisión con datos y el retorno a pendiente al quitar la fecha de inicio, incluido el bloqueante de cierre.
- Commit `4bcc2e4`. Validación completa en verde.

## L2.4 Bloqueantes con destino accionable — hecho

- Hallazgos de Claude Fable 5.2 C-3/C-8, Claude Opus 5.5 C-9, GPT-6.2 Astra C-2, GPT-6.2 Sol C-4 y Gemini 4 Neon C-8.
- Cambios. `convex/sgc/shared.ts` y `convex/sgc/cierre.ts` entregan clave, código, motivo, responsable y destino. El checklist conserva su detalle cuando el documento asociado está completo. El avance y la transición cuentan una sola entrada por código cuando ambos tienen un pendiente para el mismo documento. `sgc/page.tsx` elimina la regex, muestra el responsable y el destino provisto por el backend. F-PSEA-06 abre el plan, F-PSEA-05A abre participantes, los hitos abren `/sgc#hitos` y F-PSEA-13 abre su nueva página con el formulario existente y retorno tras guardar o finalizar. La barra explica el bloqueo de una transición cuando esa transición está disponible.
- Pruebas. `convex/sgc-cierre.test.ts` verifica los cuatro destinos y la deduplicación. `AccionPrincipal.test.tsx` comprueba que se puede cambiar el texto del motivo sin alterar la habilitación de «Aprobar cierre».
- Commit `4bcc2e4`. Validación completa en verde.

## L2.5 Acciones guiadas de Drive — hecho

- Hallazgos de Claude Fable 5.2 C-6/C-11/C-14, Claude Opus 5.5 C-10/C-11, Gemini 4 Neon C-3, GPT-6.2 Astra C-1 y GPT-6.2 Sol C-1/C-3.
- Cambios. `AccionPrincipal.tsx`, `ExpedienteGuiado.tsx`, `sgc/page.tsx` y `src/server/sgc/drive-google.ts` usan el mismo resolvedor de plantillas que la automatización. Los documentos automáticos completos dejan de pedir enlaces. «Crear en Drive» explica su alcance de ronda y «Registrar enlace» se ofrece si la plantilla no se puede resolver. «Marcar diligenciado» invoca la acción existente. La elegibilidad de publicación y la etiqueta usan los predicados del portal. Un definitivo enlazado se muestra como interno y se ofrece la carga de un archivo.
- Pruebas. `AccionPrincipal.test.tsx` cubre plantillas, documentos automáticos completos, diligenciamiento, definitivos enlazados con los dos valores de visibilidad y la aprobación estructurada.
- Commit `4bcc2e4`. Validación completa en verde.

## L2.6 Cupos registrados y motivos automáticos — hecho

- Hallazgos de Claude Fable 5.2 B-3/B-6, Claude Opus 5.5 B-4, Gemini 4 Neon B-3, GPT-6.2 Astra B-4 y GPT-6.2 Sol B-4/B-6.
- Cambios. `convex/_lib/sgc/expediente.ts` y `convex/sgc/expediente.ts` conservan la clave `invitaciones` y muestran «Cupos registrados» con el total de cupos. `convex/sgc/autollenado.ts` propaga `{cumplido, motivo}`, incluido el caso de fichas enviadas sin equipos. La consulta del expediente incorpora el siguiente paso y la página consume ambos en la misma respuesta.
- Pruebas. `convex/sgc-autollenado.test.ts` retira el último equipo y verifica el motivo de F-PSEA-04. `convex/sgc-expediente.test.ts` y `src/server/sgc/expediente.test.ts` cubren el nombre y el cómputo del paso.
- Commit `4bcc2e4`. Validación completa en verde.

## L2.7 Exportación CSV — hecho

- Hallazgos de Claude Fable 5.2 B-5/B-8/B-9, Claude Opus 5.5 B-3/B-5/B-7 y Gemini 4 Neon B-4.
- Cambios. `src/server/sgc/exports-autollenado.ts` antepone un apóstrofo a celdas que empiezan con `=`, `+`, `-`, `@`, tabulador o retorno de carro, antes de escapar comillas y separadores. Los encabezados visibles llevan tildes y las consultas reutilizan `authedQuery`.
- Pruebas. `src/server/sgc/exports-autollenado.test.ts` verifica los seis prefijos, comillas, separadores y BOM. `convex/sgc-autollenado.test.ts` verifica el rechazo de consultas de exportación sin rol SGC.
- Commit `4bcc2e4`. Validación completa en verde.

## L2.8 Recorrido hasta el cierre — hecho

- Cobertura de la discrepancia señalada por Claude Opus 5.5 B-1/C-1, Gemini 4 Neon B-2 y GPT-6.2 Sol B-3, y de la causa común con Claude Fable 5.2 B-2.
- `convex/sgc-cierre.test.ts` usa mutaciones reales para el alta, la inicialización documental, el hito, ambos registros con sus copias de control, las evidencias, la justificación, los documentos manuales, las aprobaciones y las transiciones. Siembra en memoria la ficha enviada, el acta firmada, la relación validada y las referencias de archivos. La ronda entra a documentación pendiente, publica el informe, aprueba EVID-CIERRE, llega al 100 % y cierra con un cupo sin reclamar. La prueba comprueba que los recursos nativos y automáticos siguen sin enlace editable y sin estado Drive «diligenciado».
- Decisión de implementación. `publicarResultados` solo acepta documentación pendiente o cerrada. EVID-ENVIO se exige para aprobar y cerrar, una vez que se puede publicar el informe. En ese commit los demás bloqueantes documentales también se exigían al pasar a documentación pendiente. Esa condición se revisó en la ronda 2.
- Commit `4bcc2e4`. Validación completa en verde.

## L2.9 Ajustes menores de las Olas B y C — hecho

- Claude Fable 5.2 C-12/C-15, Claude Opus 5.5 C-8/C-10 y Gemini 4 Neon C-7. `SgcRegistroDiligenciable.tsx` vincula los bloques del plan con sus etiquetas y dice «Finalizar registro» en F-PSEA-11/13. `ExpedienteGuiado.tsx` indica «Sin documentos aplicables» en etapas vacías. `SiguientePasoBar.tsx` aplica el formato de texto visible también al motivo. `DriveDocumentalSgc.tsx` usa el orden del catálogo y elimina «folderId» del aviso.
- Gemini 4 Neon C-2/C-5. `notas.ts` sustituye el identificador de usuario aunque traiga el prefijo completo de WorkOS, con prueba en `notas.test.ts`. `globals.css` permite que las cabeceras SGC se envuelvan. Las dos vistas que usan `.tab-nav` ya tienen desplazamiento horizontal local.
- GPT-6.2 Astra C-4. `fechas.ts` valida también los días y meses en ISO. `fechas.test.ts` cubre febrero bisiesto y común en ambas sintaxis.
- Commit `4bcc2e4`. Validación completa en verde.

## Pendientes y hallazgos ya cubiertos

- **Capturas C2.6.** El worktree solo tiene `.env.example` y carece de `.auth/workos.json`, precondición definida en `playwright.config.ts` para una sesión guardada. Quedó pendiente verificar a 390 y 1440 px las vistas autenticadas y sus contenedores. La doble cabecera de captura PT señalada por Gemini está en los archivos reservados al Lote 3.
- **Consultas y renderizado.** Se eliminó la segunda consulta de avance para «Siguiente paso». El panel aún calcula su cobertura y `inicializarPanelSgc` sigue preparando el panel al renderizar. Cambiar cuándo se preparan esas rondas y compartir las lecturas restantes requiere revisar las otras entradas al panel (Fable B-6/C-13).
- **Explorador y exportación.** La acción guiada aplica la elegibilidad del portal. La ronda 2 corrige la etiqueta de visibilidad en el explorador. Los cambios en la mutación de visibilidad de la serie siguen pendientes de coordinar con la Ola F. La ruta de CSV aún recibe un `id` de ruta que valida Convex y no traduce el error a un 404 (Opus B-8). Se difiere para evitar depender de la forma textual de los errores de validación de Convex.
- **Navegación y pulido.** Quedan los cambios globales de contraste, 44 px y tildes, así como el pulido de F-PSEA-19 y F-PSEA-21. La selección de hito del acta requiere acordar el tratamiento de hitos alternativos e históricos. Escape, clic fuera, foco y etiquetas de rol afectan a la cabecera compartida y quedan para una revisión conjunta de navegación.
- **Ya cubiertos por el Lote 1.** `6d91894` reconoce las referencias Drive del informe, del acta y de las exportaciones de instrumentos. `0cfca0b` cubre `NEXT_REDIRECT` en las acciones. `26a4bd3` exige la aprobación en todas las entradas al cierre, regla conservada aquí.
- **Descartados.** XLSX para F-PSEA-01/02 estaba resuelto por la decisión 20 que acepta CSV. La confirmación de uso de F-PSEA-20 por `marcarDriveRecursoUsado` está asignada al worktree de la Ola F.

## Ronda 2 (revisión Gemini 4 Neon)

Las correcciones y sus pruebas están en el commit `1d661fa`.

1. **F-PSEA-20 y definitivos en archivo.** El avance y el diagnóstico de Drive reconocen `archivoId` y `storageId` como respaldo documental. F-PSEA-20 se completa cuando tiene archivo y el uso está confirmado. La acción principal lleva a cargar el definitivo o a confirmar su uso. En otros manuales, un archivo definitivo permite marcar el diligenciamiento aunque falte el editable. Cambios en `convex/_lib/sgc/expediente.ts`, `src/server/sgc/cierre.ts` y `AccionPrincipal.tsx`. Pruebas en `convex/sgc-cierre.test.ts`, `src/server/sgc/expediente.test.ts`, `src/server/sgc/cierre.test.ts` y `AccionPrincipal.test.tsx`. El recorrido Convex registra el definitivo con `archivoId` y `webUrl: null`, y siembra el estado resultante de la confirmación, asignada a la Ola F.
2. **Tildes en pasos previos y etiquetas.** `calcularPasosPrevios` entrega los textos acentuados desde `convex/_lib/sgc/expediente.ts`. `src/lib/sgc/etiquetas.ts` cubre «réplica» y «réplicas». Las pruebas de `src/server/sgc/expediente.test.ts` verifican los nombres, motivos y claves, y `src/lib/sgc/etiquetas.test.ts` verifica singular y plural.
3. **Cupos reclamados en el resumen.** `calcularChecklistSgc` y el checklist de cierre comparten el criterio de F-PSEA-05 y F-PSEA-05A (decisión 19) en `convex/_lib/sgc/checklist.ts` y `convex/sgc/shared.ts`. La consulta `listRondasSgcResumen` reutiliza el conteo de fichas enviadas de cupos reclamados que ya entrega `collectCoverage`. `convex/sgc-cierre.test.ts` verifica los casos con cupos sin reclamar, una ficha enviada asociada a un cupo sin reclamar y una justificación vigente. `evaluateDriveCierreCalidad` solo alimenta el diagnóstico del explorador (críticos y advertencias). La regla de cierre reside en `evaluarTransicionesDocumentales` en `convex/sgc/cierre.ts`.
4. **Visibilidad en el explorador.** `DriveDocumentalSgc.tsx` usa `esRecursoVisibleParaParticipante` en la lista y en el detalle. Si falta el archivo, el detalle indica cómo compartirlo. El botón distingue la marca guardada de la publicación efectiva y conserva el alcance de serie de la operación. `DriveDocumentalSgc.test.tsx` compara un enlace definitivo con un archivo definitivo usando la misma marca guardada.
5. **Destinos y retiro de revisión.** `convex/sgc/shared.ts` dirige `codigos_definitivos` y `cupos_reclamados` a Participantes. `convex/sgc-cierre.test.ts` verifica ambos enlaces. El retiro de la revisión de F-PSEA-05 ya funcionaba en `4bcc2e4`. La nueva aserción de `convex/sgc-expediente.test.ts` borra la fecha y comprueba que `aprobado: false` limpia la marca persistida.
6. **Decisión del usuario (2026-11-25): por ahora no bloquea.** Al pasar de activa a documentación pendiente solo se exigen participantes esperados y el checklist operativo de F-PSEA-06 finalizado con copia de control, F-PSEA-05, F-PSEA-05A, F-PSEA-07 y F-PSEA-12. `convex/sgc/cierre.ts` devuelve los pendientes documentales como avisos y `sgc/page.tsx` los muestra en la barra mientras la ronda está activa. Para cerrar siguen siendo obligatorios todos los requisitos documentales y la aprobación vigente de EVID-CIERRE. `convex/sgc-cierre.test.ts` prueba las cinco entradas de transición. Con F-PSEA-06 incompleto rechazan el avance. Una vez resuelto el plan, permiten avanzar con F-PSEA-13, EVID-SALIDAS y EVID-ENVIO pendientes, y rechazan el cierre de esa misma ronda.

**Validación.** `pnpm test` pasó con 42 archivos y 269 pruebas contabilizadas por Vitest. Se integraron las pruebas del diagnóstico de Drive al conteo de Vitest para que sus fallos afecten el resultado de la suite. `pnpm lint` y `npx tsc --noEmit` pasaron. `pnpm sgc:validate-documents` validó F-PSEA-19, F-PSEA-20 y F-PSEA-21.

**Pendientes.** La mutación que confirma el uso de F-PSEA-20 con `archivoId` corresponde a la Ola F. Las capturas autenticadas C2.6 a 390 y 1440 px siguen pendientes porque este worktree carece de la sesión de WorkOS guardada.

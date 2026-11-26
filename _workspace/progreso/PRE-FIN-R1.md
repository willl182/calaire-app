# Pre-cierre de ronda 1 · Entrega de las Olas A–E

Rama `fix/pre-fin-ronda1`. Cierre del 25 de noviembre de 2026 (UTC−05:00). La revisión de los cinco evaluadores partió de `4e0bcd7`. Los reportes por lote conservan el detalle de los casos y sus validaciones.

## R1.1 Lote 1 · Correcciones de integridad y avisos — hecho

- **Fecha/hora** — 2026-11-25 (UTC−05:00).
- **Autor** — Claude Opus 5.5.
- **Cambios, commits y pruebas** —

| Evaluador y hallazgo | Corrección y archivos | Commit y prueba |
|---|---|---|
| Claude Fable 5.2 B-1/C-2, Claude Opus 5.5 B-2/C-2, Gemini 4 Neon B-1/C-1, GPT-6.2 Astra B-2 y GPT-6.2 Sol B-5 | EVID-ENVIO, F-PSEA-19 y F-PSEA-21 reconocen `archivoId` y referencias heredadas mediante `convex/_lib/archivoRef.ts` y `src/lib/archivo-ref.ts`. | `6d91894`. `archivoRef.test.ts` y `convex/sgc-expediente.test.ts` con informe publicado que solo tiene `informeArchivoId`. |
| Fable C-1, Sol C-2 | `unstable_rethrow` conserva la redirección de las acciones de casos, evidencias, hitos, participante, registros y expediente, además de Mi tablero y Resultados. | `0cfca0b`. Guarda de `src/app/acciones-redirect.test.ts`. |
| Fable E-1/E-6/E-10 (parcial) | `Toast.tsx` reinicia el tiempo por mensaje y permite pausarlo con puntero o foco. Incorporó `happy-dom` y `@testing-library/react`. | `e8bc90b`. `Toast.test.tsx` cubre mensajes sucesivos y pausa. |
| Astra B-1, Sol B-1 | `convex/sgc/cierre.ts` centraliza el control que usan el panel, `rondas.updateRondaEstado`, `rondas.transitionRondaEstado`, el agente `updateRondaEstado` y `transitionRondaToCerrada`, y la aprobación EVID-CIERRE. | `26a4bd3`. `convex/sgc-cierre.test.ts` prueba las cinco entradas con aprobación ausente, retirada y vigente. |

- **Validación** — Las pruebas anteriores pasan en el corte final.
- **Pendiente** — Revisión de Gemini 4 Neon sobre el Lote 1. El coordinador incorporará su resultado.

## R1.2 Lote 2 · Avance y cierre documental — hecho

- **Fecha/hora** — Primera validación el 2026-11-25 a las 13:32 (UTC−05:00). Segunda revisión integrada en `1d661fa`.
- **Commit** — `4bcc2e4` y `1d661fa` en `fix/pre-fin-ronda1`.
- **Cambios y pruebas** — Detalle de implementación, evidencia y decisiones en [PRE-FIN-R1-L2.md](PRE-FIN-R1-L2.md).

| Evaluador y hallazgo | Corrección y archivos | Pruebas |
|---|---|---|
| Opus B-1/C-1, Gemini B-2, Sol B-3, Fable B-10 | Una evaluación común para avance, aprobación y cierre en `convex/_lib/sgc/expediente.ts`, `convex/sgc/cierre.ts` y `src/server/sgc/cierre.ts`. Los manuales requieren respaldo y justificación cuando corresponde. | `expediente.test.ts`, `cierre.test.ts`, matriz y recorrido completo en `convex/sgc-cierre.test.ts`. |
| Fable B-2/B-7, Gemini B-2/B-3, Sol B-3 | F-PSEA-05/05A, EVID-COM y motivo de F-PSEA-03 usan cupos reclamados en `shared.ts`, `checklist.ts`, `expediente.ts` y `autollenado.ts`. | `sgc-autollenado.test.ts` y `sgc-cierre.test.ts` con cupos sin reclamar y fichas de estos. |
| Fable B-4, Gemini B-3, Astra B-3, Sol B-2 | F-PSEA-05 exige datos vigentes y marca de revisión en la mutación y el avance. `AccionPrincipal.tsx` usa el subestado. La marca se puede retirar aunque falten datos. | `sgc-expediente.test.ts` prueba rechazo, revisión, pérdida de un dato y retiro. |
| Fable C-3/C-8, Opus C-9, Astra C-2, Sol C-4, Gemini C-8 | Destinos tipados y deduplicados en `convex/sgc/shared.ts`, `convex/sgc/cierre.ts` y `sgc/page.tsx`, con página propia para F-PSEA-13. | `sgc-cierre.test.ts` prueba enlaces a F-06, F-05A, F-13, hitos y participantes. `AccionPrincipal.test.tsx` comprueba la aprobación por subestado. |
| Fable C-6/C-11/C-14, Opus C-10/C-11, Gemini C-3, Astra C-1, Sol C-1/C-3 | `AccionPrincipal.tsx`, `ExpedienteGuiado.tsx`, `drive-google.ts` y `DriveDocumentalSgc.tsx` usan plantillas reales, ofrecen registrar enlace o marcar diligenciado y distinguen publicación efectiva. | `AccionPrincipal.test.tsx` y `DriveDocumentalSgc.test.tsx` comparan archivos, enlaces y plantillas. |
| Fable B-3/B-6, Opus B-4, Gemini B-3, Astra B-4, Sol B-4/B-6 | «Cupos registrados» conserva la clave previa y refleja el alta. `convex/sgc/expediente.ts` devuelve avance y siguiente paso juntos. `autollenado.ts` propaga el motivo real de F-PSEA-04. | `sgc-autollenado.test.ts`, `sgc-expediente.test.ts` y `src/server/sgc/expediente.test.ts`. |
| Fable B-5/B-8/B-9, Opus B-3/B-5/B-7, Gemini B-4 | `exports-autollenado.ts` neutraliza expresiones al principio de las celdas, entrega encabezados con tildes y reusa `authedQuery`. | `exports-autollenado.test.ts` valida seis prefijos, BOM y escape. `sgc-autollenado.test.ts` valida permisos. |
| Fable C-12/C-15, Opus C-8/C-10, Gemini C-2/C-5/C-7, Astra C-4 | `SgcRegistroDiligenciable.tsx` asocia etiquetas y usa «Finalizar registro». `ExpedienteGuiado.tsx` aclara etapas vacías, `DriveDocumentalSgc.tsx` se ordena por catálogo, `globals.css` envuelve `.sgc-panel-head`. `notas.ts` resuelve el tokenIdentifier completo y `fechas.ts` rechaza fechas imposibles. | `notas.test.ts`, `fechas.test.ts`, pruebas del expediente y el recorrido de cierre. |
| Revisión Gemini 4 Neon del Lote 2 | `1d661fa` reconoce definitivos Drive y locales, alinea el resumen con cupos reclamados, acentúa pasos previos, afina destinos y mueve los pendientes documentales a avisos para la transición a documentación pendiente. | `sgc-cierre.test.ts`, `sgc-expediente.test.ts`, pruebas de etiquetas, avance, diagnóstico Drive y acciones. |

- **Validación** — Primera revisión con 234 pruebas en 41 archivos. Segunda revisión con 269 en 42 archivos. Lint, tsc y documentos SGC en verde en ambas.
- **Pendientes** — Los pendientes del lote se consolidan al final. El Lote 4 resolvió el contraste, navegación, F-PSEA-19/21 y selección del hito del acta.

## R1.3 Lote 3 · Captura PT — hecho

- **Fecha/hora** — 2026-11-25, 13:32 y 15:32 (UTC−05:00).
- **Commit** — `4e67307` y `d9d53de` en `t3/pt-capture-autosave-validation`, integrados por `6366eb3`.
- **Cambios y pruebas** — Cobertura y decisiones de los dos cortes en [PRE-FIN-R1-L3.md](PRE-FIN-R1-L3.md).

| Evaluador y hallazgo | Corrección y archivos | Pruebas |
|---|---|---|
| Fable A-1/A-2/A-4/D-2, Opus A-4/D-1/D-2/D-4, Gemini A-5/E-2, Astra D-1/D-2, Sol D-1/D-2 | `useFormularioPT.ts` versiona y serializa el guardado por celda, reconcilia importaciones parciales, avisa al salir y bloquea el doble envío. `TablasCapturaPT.tsx` anuncia la espera. | `useFormularioPT.test.tsx` con temporizadores y promesas diferidas, incluye rechazo y reintento de importación, desmontaje y doble clic. |
| Fable A-8/A-9/A-10/E-2/E-3, Opus A-5/A-6/A-8, Gemini A-1/A-2/A-4/D-1/E-1/E-3/E-4, Astra A-1, Sol A-3 | `formulario-pt.ts` valida campo y opcionales en un solo recorrido. `TablasCapturaPT.tsx` prioriza error y guardado, corrige «combinaciones» y usa chips de 44 px. Los selectores de k usan contraste oscuro. `decimal.ts` evita agrupación de miles en advertencias. | `formulario-pt.test.ts`, `useFormularioPT.test.tsx` y `decimal.test.ts`. |
| Fable A-11, Opus A-2/A-7, Astra A-2, Sol A-2 | `codes.ts` y las mutaciones de rondas, agente y PT alinean alta y edición de referencias adicionales. Configuración PT cuenta ambos códigos y muestra ayuda de réplica. | `convex/replicate-codes.test.ts` cubre referencias adicionales y conservación de códigos históricos. |
| Gemini D-2/E-2 | `FormularioReferencia.tsx` y `useFormularioPT.ts` confirman la limpieza, esperan guardados en curso y reanudan ediciones si falla. | `useFormularioPT.test.tsx` cubre cancelación y guardado en vuelo. |
| Fable A-6/D-1/D-5/D-6, Opus A-1, Gemini A-6/D-3 | Módulos puros en `src/lib/rondas`, retiro del barril intermedio `client.ts` y regla de ESLint para imports de valor de servidor en módulos compartidos o cliente. | `server-boundary.test.ts`, pruebas existentes de CSV y verificación de ESLint mediante stdin. |
| Revisión Gemini 4 Neon del Lote 3 | `d9d53de` valida la réplica si cambia solo el perfil, corrige avisos de limpieza y de envío, avisa al salir tras perder la respuesta CSV, extiende la protección de imports, protege de reapertura concurrente y eleva los campos Código/Réplica a 44 px. | Ampliación de `replicate-codes.test.ts`, `server-boundary.test.ts`, `useFormularioPT.test.tsx` y `formulario-pt.test.ts`. Nuevo `configuracion-pt/page.test.tsx`. |

- **Validación** — 245 pruebas en 43 archivos y, tras la segunda revisión, 261 en 44 archivos en su rama. Lint, tsc y documentos SGC en verde en ambos cortes.

## R1.4 Lote 4 · Accesibilidad, pulido y trazabilidad — parcial

- **Fecha/hora** — 2026-11-25 (UTC−05:00).
- **Cambios, commits y pruebas** — [PRE-FIN-R1-L4.md](PRE-FIN-R1-L4.md) registra los hallazgos verificados antes de editar y el estado de cada bloque.

| Evaluador y hallazgo | Corrección y archivos | Commit y prueba |
|---|---|---|
| Fable C-4/C-9/C-10/E-3/E-7/E-10, Opus C-5/C-7/E-1/E-2, Gemini C-4/C-8/E-1/E-3, Astra E-1/E-3, Sol E-2/E-3 | Contraste en `SiguientePasoBar.tsx`, `ExpedienteGuiado.tsx` y formularios, navegación y mapa con 44 px, cierre de menús y foco restaurado. `ActionsMenu` usa la capa superior de popover. `FileInput` tiene nombre accesible de origen. | `d66a680`, `9f99685`. `SidebarNav.test.tsx`, `ActionsMenu.test.tsx`, `FileInput.test.tsx`. |
| Fable B-8/C-7/E-4/E-5/E-9, Opus B-6/C-8/E-3, Gemini C-7/E-2, Sol C-5 | Etiquetas y mensajes de origen en catálogo, `convex/sgc` y `sgc/_acciones`. F-PSEA-19/21 tienen espera, error, éxito y nombres legibles. El acta comparte selector de hito con Convex. | `9f99685`. `hitoActaInicio.test.ts`, guarda de redirecciones inline, pruebas de catálogo y etiquetas, ajuste de `sgc-documentos-ronda.test.ts`. |
| Astra E-2 y Sol E-1/E-4 | El directorio cuenta rondas distintas por vínculo explícito, correo o cuenta. La vista de cupos pendientes muestra laboratorios mixtos en rondas activas. Resultados resuelve el publicador o muestra una etiqueta legible. | `ee8fb8b`. `convex/participantes-global.test.ts`, `ParticipantesPanel.test.tsx`, `textos.test.ts`. |
| Fable C-5, Opus C-4/C-6/E-4/E-7, Gemini C-5/C-6/C-8/E-4, Astra C-3, Sol C-6 | Una cabecera en captura participante, identificación de ronda intacta, sección actual en `ParticipantTopNav.tsx`, metadatos de entrada, cierre de sesión en Inicio según rol, navegación SGC a ancho 7xl, pestañas flexibles, guiones en títulos y limpieza de glifos y tecnicismos. | `d66a680`, `9f99685`. Build y suite en verde. C2.6 permanece pendiente. |
| Fable A-5/A-7/E-8, Opus A-3/C-10/D-6, Gemini A-6/E-4, Astra A-3, Sol A-4 | Codemod retirado, props limpiadas y reportes históricos completados. | `dda825f`, `9f99685`. Búsqueda en JSX y `git diff --check`. [A1](A1.md), [A4](A4.md), [C2](C2.md), [D1](D1.md), [E2](E2.md). |

## R1.5 Remanente tras la revisión del Lote 1 — hecho

- **Fecha/hora** — 2026-11-26 (UTC−05:00).
- **Autor** — Coordinación de Claude Fable 5.2; puntos 1–6 implementados por GPT-6.2 Sol y revisados por el coordinador sobre el diff.
- **Revisión Gemini 4 Neon del Lote 1** — nota 8,0. Los lotes 2 y 3 obtuvieron 9,4 y 9,5 tras dos rondas. El Lote 4 y este remanente no se revisaron por decisión del usuario: primero se terminan los ajustes y después se hace la evaluación.

| Hallazgo | Corrección y archivos | Commit y prueba |
|---|---|---|
| Neon L1: un aviso de éxito con el mismo texto no reaparece tras un segundo guardado | `Toast.tsx` acepta `avisoId` y lo incluye en su `key`. `Alert.tsx`, que solo se renderiza en componentes de servidor, genera un identificador por render. | `f694f3a`. `Toast.test.tsx`, `Alert.test.tsx` (nuevo). |
| Neon L1: `createRonda` (rondas y agente) permitía crear una ronda directamente en documentación pendiente o cerrada y saltar la precondición | `assertEstadoInicialRonda` en `convex/sgc/cierre.ts`, llamado desde `createRondaDefinition` en `convex/rondas/mutations.ts` y `convex/agent/mutations.ts`. | `9fb9dd5`. `convex/sgc-cierre.test.ts` («alta de ronda: no nace en un estado documental»); la semilla de pruebas crea la ronda activa y la coloca en el estado pedido. |
| 1. Guarda de redirecciones con escáner por caracteres (fallaba con `catch (e: unknown)`, comentarios, regex y `/*` sin cierre) | `src/app/acciones-redirect.test.ts` analiza con el AST de TypeScript. Reconoce `redirect`, `permanentRedirect` y `notFound` por su importación de `next/navigation` (alias y espacio de nombres incluidos) y `redirectWith` de SGC, la directiva `'use server'` de módulo y en línea en `.tsx`, y exige `unstable_rethrow(<variable del catch>)` como primera sentencia. Las funciones anidadas se revisan en su propio cuerpo. | `284d769`. 19 pruebas: catch tipado, catch sin variable, relanzamiento tardío o condicional, comentarios, cadenas, plantillas, regex, `/*` sin cierre, acciones en línea y recorrido del repo sin infracciones. |
| 2. «Marcar diligenciado» deshabilitado con solo archivo definitivo | `DriveDocumentalSgc.tsx` acepta el enlace editable o un definitivo reconocido por `definitivoEsArchivoSubido`. | `94014e3`. `DriveDocumentalSgc.test.tsx` con cinco casos (definitivo Drive, heredado, sin nada, solo enlace, ya diligenciado). |
| 3. Cobertura explícita de `paraDocumentacionPendiente` | Prueba parametrizada en `convex/sgc-cierre.test.ts`: parte de una ronda lista con los documentales como avisos y retira un requisito cada vez (participantes esperados, F-PSEA-06 sin finalizar, F-PSEA-06 sin copia de control, F-PSEA-05, F-PSEA-05A, F-PSEA-07, F-PSEA-12). Sin cupos bloquean a la vez participantes esperados y F-PSEA-07, que exige al menos uno. | `bdc8b55`. Siete casos contra `getAvanceExpediente` y `transitionRondaToDocumentacionPendiente`; la ronda sigue activa tras cada rechazo. |
| 4. JSDoc de `evaluateDriveCierreCalidad` desalineado | Comentario de `src/server/sgc/cierre.ts` alineado con la regla vigente: los operativos bloquean el paso, los documentales avisan y el cierre exige todo más EVID-CIERRE. | `3507f86`. Sin cambio de comportamiento. |
| 5. Tono de `importMessage` | `FormularioRonda.tsx` usa `danger` solo cuando `importStatus === 'error'` y `success` en otro caso. | `10d7e4b`. `FormularioRonda.test.tsx` (nuevo) con `error`, `saved` e `idle`. |
| 6. `import 'server-only'` en `src/server/rondas` | Añadido a `calendario`, `casos`, `certificados`, `fichas`, `index`, `metricas`, `participantes`, `pt-captura`, `resultados` y `rondas`. Quedan fuera `types`, los que reexportan código puro de `src/lib/rondas` (`constants`, `estados`, `pt`, `referencia-csv`) y las transformaciones sin E/S (`csv`, `filtros`, `landing`, `mappers`, `pt-scores-csv`). `vitest.config.ts` resuelve `server-only` con un alias al módulo vacío de Next; no se instaló ninguna dependencia. | `c8c66d5`. Suite completa y `pnpm build` en verde. |
| 7. Agente `registrarEvidenciaVersion` solo acepta `storageId` | No se cambia aquí: corresponde a la Ola F (Drive). Consta en «Pendientes». | Sin commit. |

- **Validación** — Punto 8: los cinco comandos de «Validación final» pasan sobre `284d769`.
- **Pendiente** — Evaluación del usuario sobre el Lote 4 y este remanente.

## Validación final

| Comando | Resultado en `fix/pre-fin-ronda1` |
|---|---|
| `pnpm test` | 54 archivos, 360 pruebas aprobadas, 0 fallos (tras `284d769`) |
| `pnpm lint` | 0 errores, 0 avisos de ESLint |
| `npx tsc --noEmit` | Código 0 |
| `pnpm sgc:validate-documents` | 3 documentos válidos, F-PSEA-19, F-PSEA-20 y F-PSEA-21 |
| `pnpm build` | Next.js 16.2.4 con Turbopack, compilación y TypeScript aprobados. Paso de generación estática 27/27 (tras `284d769`). |

## Pendientes, decisiones vigentes y descartes

- **Documentación pendiente, decisión del usuario del 2026-11-25.** «Por ahora no bloquea». La transición desde activa exige participantes esperados y el checklist operativo de F-PSEA-06 finalizado con copia de control, F-PSEA-05, F-PSEA-05A, F-PSEA-07 y F-PSEA-12. Los pendientes documentales se muestran como avisos. Para cerrar siguen siendo obligatorios los requisitos documentales y la aprobación vigente de EVID-CIERRE. Las cinco entradas de transición se prueban en `convex/sgc-cierre.test.ts` (`1d661fa`).
- **Interpretación de `1,234`.** Se mantiene como 1.234. Hace falta decisión del usuario para cambiar el formato o añadir advertencias (Fable A-3). `decimal.test.ts` fija las convenciones actuales.
- **Reserva de la réplica 1.** Se mantiene la política de operaciones. La referencia principal usa 1 y un cupo heredado que ocupaba ese código se reasigna solo en el alta permitida. Las rondas con resultados están protegidas por el plan de migración. [Decisión operativa y evidencia](OPS-convex-prod.md#5-decisión-sobre-replicatecode-la-referencia-siempre-lleva-1).
- **Ola F.** La confirmación de F-PSEA-20 en `marcarDriveRecursoUsado` con `archivoId`, la mutación de visibilidad de la serie y los mensajes pendientes de `convex/sgc/drive.ts` corresponden al frente de Drive. Se mantuvieron los archivos de ese frente. El avance ya reconoce el definitivo con `archivoId` y exige la confirmación.
- **C2.6.** Sigue pendiente la matriz autenticada de 15 pantallas a 390 y 1440 px y la comprobación visual de foco, tamaños, acciones y desborde. El worktree carece de `.auth/workos.json` y `.env.local`. El estado guardado en el checkout principal pertenece a `calaire-app.vercel.app` y `tests/e2e/auth.state.setup.ts` exige sesión local. Playwright ofreció solo el proyecto público `chromium`. [Evidencia y cambios de CSS](C2.md#c26-revisión-pre-cierre-del-desborde-y-capturas--parcial).
- **Consultas SGC y listado.** `inicializarPanelSgc` permanece en el render. Panel y avance todavía comparten parte de las lecturas y `dashboard/data.ts` conserva consultas por ronda. Se difiere el cambio de arquitectura de consultas. La ruta CSV aún delega la validación del ID en Convex y no convierte el error en 404 (Opus B-8). [Lote 2](PRE-FIN-R1-L2.md), [Lote 4](PRE-FIN-R1-L4.md).
- **Captura PT.** Una celda incompleta o inválida conserva el estado de cambio sin guardar y la protección al salir. Cerrar la pestaña puede interrumpir una petición. Quedan las extracciones de JSX común, la reducción de la interfaz del hook, los mapeos tipados, el reparto de `fichas.ts` y la consolidación de adaptadores Convex y SGC. Los helpers `recalculateRow` y `computeStatsWarnings` citados por Gemini no existen. La tabla usa `statsWarnings`. [Lote 3](PRE-FIN-R1-L3.md).
- **Alcance de requisitos descartados.** XLSX para F-PSEA-01/02 quedó resuelto por la decisión 20 que acepta CSV. «Cupos registrados» mide el alta conforme a la decisión del usuario y conserva la clave previa. La etiqueta de coordinador de `Sidebar` corresponde al único rol que monta esa cabecera.
- **Revisión del Lote 1.** Gemini 4 Neon: 8,0. Sus hallazgos quedaron atendidos en R1.5.
- **Agente `registrarEvidenciaVersion`.** Solo acepta `storageId`; su paso a `archivoId` corresponde a la Ola F.

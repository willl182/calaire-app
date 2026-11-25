# Pre-cierre de ronda 1 · Lote 4 · Accesibilidad y pulido

Rama `fix/pre-fin-ronda1`, base `6366eb3`. Validación final en [PRE-FIN-R1.md](PRE-FIN-R1.md#validación-final).

## L4.1 Contraste, mínimos táctiles y menús — hecho

- **Fecha/hora** — 2026-11-25 (UTC−05:00).
- **Hallazgos** — Fable C-4/C-9/C-10/E-3/E-7/E-10, Opus C-5/C-7/E-1/E-2, Gemini C-4/C-8/E-1/E-3, Astra E-1/E-3 y Sol E-2/E-3.
- **Cambios** — `SiguientePasoBar.tsx` y «Más opciones» de `ExpedienteGuiado.tsx` usan `--pt-primary-dark` sobre blanco (5,54:1 frente a 1,73:1 del dorado claro). El conmutador y los demás controles que enfocaban en dorado claro usan `--focus-outline` (6,65:1 sobre blanco). `SidebarNav.tsx`, los filtros de `MapaSgcFrame.tsx` y `ArbolSgc.tsx`, el conmutador y el selector de k aplican mínimos de 44 px. Los menús de navegación mueven el foco al primer control visible, vuelven al disparador con Escape y se cierran al hacer clic fuera. `ActionsMenu.tsx` usa un popover nativo, reposiciona con scroll y resize y abre hacia arriba si hay más espacio. `FileInput.tsx` toma el nombre accesible de su etiqueta visible.
- **Commit** — `d66a680`, `9f99685`.
- **Validación** — `SidebarNav.test.tsx` prueba ambos menús. `ActionsMenu.test.tsx` prueba posición con medidas simuladas, foco inicial y Escape. `FileInput.test.tsx` comprueba el nombre accesible. La auditoría en `src` dio cero textos y outlines con `--pt-primary` y cero combinaciones de fondo `--pt-primary` con texto blanco. Los usos de texto dorado en el pie tienen fondo gris oscuro.

## L4.2 Textos desde el origen, F-PSEA-19 y F-PSEA-21 — hecho

- **Fecha/hora** — 2026-11-25 (UTC−05:00).
- **Hallazgos** — Fable B-8/C-7/E-4/E-5/E-9, Opus B-6/C-8/E-3, Gemini C-7/E-2 y Sol C-5.
- **Cambios** — Mensajes de `sgc/_acciones/`, errores y motivos en `convex/sgc/` y textos del catálogo acentuados. `SiguientePasoBar.tsx`, `ExpedienteGuiado.tsx` y el cierre muestran textos de origen. `HitosRonda.tsx` y el tablero del participante respetan los nombres de hitos escritos por el usuario. `etiquetaVisible` sigue cubriendo registros históricos y etiquetas de carpetas. Se preservaron códigos, claves, nombres de carpetas y referencias `archivoBase`.
- **Cambios en formularios** — F-PSEA-19 añade espera, éxito, error, etiquetas de organizadores, validación con `fechas.ts` y el título «Acta de inicio de ronda». La generación DOCX anuncia el éxito y la subida sigue mostrando su progreso y resultado en `SubidaArchivo`. La página y la mutación priorizan un hito INICIO_RONDA fechado y aplicable, con respaldo para un hito histórico válido asociado al formato. F-PSEA-21 inicializa con espera, éxito y error, y presenta estados y registros en español.
- **Commit** — `9f99685`.
- **Validación** — `hitoActaInicio.test.ts`, `catalog-integrity.test.ts`, `etiquetas.test.ts` y aserción de revisión acentuada de `sgc-documentos-ronda.test.ts`. `acciones-redirect.test.ts` incluye ahora los archivos con acciones inline.

## L4.3 Participantes, navegación de ronda y maquetación — parcial

- **Fecha/hora** — 2026-11-25 (UTC−05:00).
- **Hallazgos** — Fable C-5, Opus C-4/C-6/E-4/E-7, Gemini C-5/C-6/C-8/E-4, Astra C-3/E-2 y Sol C-6/E-1/E-2/E-4.
- **Cambios** — `directorio_definitions.ts` cuenta IDs de ronda únicos y usa el mismo vínculo que `reads.ts` por ID explícito, correo normalizado o cuenta. `participantes.ts` y `DirectorioPanel.tsx` muestran el agregado del backend. El aviso que afecta a varias rondas enlaza a `?filtro=enlace_pendiente`. `ParticipantesPanel.tsx` muestra cada cupo sin reclamar en ronda activa, incluidos laboratorios mixtos. `resultados/page.tsx` y `sgc/textos.ts` muestran un nombre o «una persona sin identificar».
- **Cambios de navegación** — La captura participante de `FormularioRonda.tsx` y `FormularioReferencia.tsx` conserva nombre, código, estado y cuenta sin repetir el logo de `ParticipantTopNav`. `adminTarget` conserva el aviso administrativo y el encabezado externo. `src/app/page.tsx` declara el título de entrada. `inicio/page.tsx` evita el cierre de sesión duplicado en roles con cabecera y relega Shiny. Se sustituyeron los glifos de estado de `FormularioRegistro.tsx` y se eliminó la explicación técnica «404/Convex» del detalle de ronda. `globals.css` envuelve pestañas y permite guiones en títulos. F-PSEA-06/19/21 y las demás subpáginas con ancho de 5xl o 6xl bajo la cabecera pasan a 7xl.
- **Commit** — `d66a680`, `9f99685`, `ee8fb8b`.
- **Validación** — `convex/participantes-global.test.ts` comprueba dos cupos en una ronda más una segunda ronda y los tres vínculos al directorio. `ParticipantesPanel.test.tsx` verifica destino y cupos de un laboratorio mixto. `textos.test.ts` comprueba el nombre con identificador y tokenIdentifier y el reemplazo cuando WorkOS falla.
- **Pendiente** — C2.6 y comprobación visual autenticada de las 15 pantallas, incluido el menú de acciones en tabla corta. En el worktree falta el estado Playwright y la sesión guardada en el checkout principal es de `calaire-app.vercel.app`. El verificador de estado guardado exige un dominio local. Véase [C2.md](C2.md).

## L4.4 Limpieza y trazabilidad — hecho

- **Fecha/hora** — 2026-11-25 (UTC−05:00).
- **Hallazgos** — Fable A-5/A-7/E-8, Opus A-3/C-10/D-6, Gemini A-6/E-4, Astra A-3 y Sol A-4.
- **Cambios** — Se retiró `scripts/codemod-colores-tokens.py` y el espaciado residual de props en el expediente y explorador. En `AccionPrincipal.tsx` el marcado señalado ya se había sustituido en Lote 2. Se reconstruyó A4, se añadió A1.3 y se ampliaron C2.6, D1.3, E2.4 y E2.11 con el corte comprobado.
- **Commit** — `dda825f` y `9f99685`. Los reportes se incorporan con esta entrada.
- **Validación** — `git diff --check` y búsqueda de clases JSX vacías, espacios internos dobles y dobles espacios antes de atributos.

## Hallazgos comprobados en la base

- **Lote 1** — Las referencias de archivo ya funcionan en EVID-ENVIO, F-PSEA-19 y F-PSEA-21 mediante `tieneArchivoCampo` y `informePublicadoDisponible` (`6d91894`, Fable C-2, Opus C-2 y Gemini C-1). `unstable_rethrow` y la guarda ya cubrían la transición (Fable C-1 y Sol C-2, `0cfca0b`). Reinicio y pausa de Toast con su prueba ya estaban presentes (Fable E-1/E-6/E-10, `e8bc90b`).
- **Lote 2** — `AccionPrincipal.tsx` ya usa subestado, plantilla real, diligenciamiento, regla de visibilidad del portal y acciones para automáticos completos. `AccionPrincipal.test.tsx` prueba la selección. Los bloqueantes tienen destinos desde Convex y `CierreDocumentalBar` comprueba si hay transición para mostrar la explicación. Las etapas vacías ofrecen «Sin documentos aplicables». F-PSEA-11 y F-PSEA-13 ofrecen «Finalizar registro» en `SgcRegistroDiligenciable.tsx`. F-PSEA-06 valida fechas reales en ambos formatos en `fechas.ts` y `fechas.test.ts`. `notas.ts` y `notas.test.ts` cubren el tokenIdentifier completo de WorkOS. `DriveDocumentalSgc.tsx` usa el orden del catálogo y aviso sin `folderId`. `.sgc-panel-head` ya envuelve. Los encabezados del CSV y los pasos previos salen acentuados desde `exports-autollenado.ts` y `convex/_lib/sgc/expediente.ts` (`4bcc2e4`, `1d661fa`; Fable C-3/C-6/C-8/C-11/C-12/C-14/C-15, Opus C-1/C-8–C-11, Gemini C-2/C-3/C-5/C-7/C-8, Astra C-1/C-2/C-4 y Sol C-1/C-3/C-4).
- **Lote 3** — `TablasCapturaPT.tsx` ya usa «combinaciones», iconos con texto accesible, chips de 44 × 44 px y «Enviando…». Los formularios ya tenían texto oscuro sobre el fondo activo del selector de k, nombres legibles para códigos y confirmación de limpieza. `configuracion-pt/page.tsx` ya usa 44 px en Código y Réplica. `configuracion-pt/page.test.tsx` y `useFormularioPT.test.tsx` cubren esos cambios (`4e67307`, `d9d53de`; Fable E-2, Opus E-1/E-4, Gemini E-1–E-4 y Sol E-5). La importación de `estado-visible.ts` quedó en el módulo puro vecino y Vitest ya configura el alias (Opus E-6).

## Otros pendientes o descartados

- Fable C-13 conserva dos pendientes del Lote 2. `inicializarPanelSgc` sigue en el render de la página y panel/avance todavía comparten parte de las lecturas. Opus E-5 señala las consultas por ronda en `dashboard/data.ts`. Una query agregada o cambiar el momento de inicialización exige revisar otras entradas y queda fuera del pulido.
- El rol fijo del menú de usuario citado por Gemini C-8 corresponde al único caso que monta `Sidebar`: `dashboard/layout.tsx` comprueba `isAdmin`. Los demás roles reciben `ParticipantTopNav`.
- Los mensajes restantes dentro de `convex/sgc/drive.ts` se conservan en el frente de la Ola F. La etiqueta de publicación del explorador ya usa la regla del portal por el Lote 2. La mutación de visibilidad de la serie y la confirmación de uso de F-PSEA-20 con `archivoId` siguen asignadas a esa ola.

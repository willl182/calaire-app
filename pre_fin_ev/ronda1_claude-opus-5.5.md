# Evaluación pre-cierre — Ronda 1 — Claude Opus 5.5

| Ola | Nota (1-10) |
|-----|-------------|
| A | 8.0 |
| B | 7.0 |
| C | 7.0 |
| D | 8.0 |
| E | 8.0 |
| **Global (media)** | 7.60 |

## Método y comprobaciones globales

- Leí `DIAGNOSTICO.md`, el plan (`_workspace/plans/plan_implementacion_diagnostico.md`) y todos los reportes de `_workspace/progreso/` (00-base, A1–A3, B0–B2, C1–C2, D1, E1–E2, POST-E). Contrasté cada paso con el código de `main` (HEAD 4e0bcd7) y con `git log`/`git cat-file`.
- Comprobaciones de solo lectura en `main`:
  - `pnpm test`: **36 archivos, 189 tests, todos en verde**.
  - `pnpm lint`: sin errores.
  - `npx tsc --noEmit`: sin errores.
  - `pnpm sgc:validate-documents`: «Documentos SGC nuevos validos: F-PSEA-19, F-PSEA-20 y F-PSEA-21».
- Ejecuté con `npx tsx`, desde `/tmp`, algunas funciones puras para confirmar hallazgos (`evaluateDriveCierreCalidad`, `etiquetaVisible` y la tabla del catálogo). No se modificó el repositorio.
- Pongo C2 en la Ola C, como hace el plan (§4), aunque se integró junto con la Ola A.

---

## Ola A — Bases técnicas y riesgos de datos (A1, A2, A3, A4)

### Resumen de lo comprobado

- **A1 (limpieza de `src/server`):**
  - `src/server/convex.ts` existe, con `getConvexToken`, `authedQuery`, `authedMutation`, `withStatus` y `dataOf`.
  - Ya no queda ningún `rondasToken`, `sgcToken` ni `fichasToken`.
  - Se borraron los barriles vacíos (`repositorio`, `operaciones`, `tipos`, `service`) y `types.ts` es la única fuente de tipos.
  - `client.ts` es hoy un barril de 11 líneas, gracias a D1.
- **A2 (captura PT segura):**
  - `DecimalInput` (`type="text"`, `inputMode="decimal"`) y `src/lib/decimal.ts`, con tests de `12,5`, `12.5`, el rechazo de `1.234,5` y el valor vacío.
  - Ya no hay `type="number"` en la captura PT. Las columnas Dato 1–3, Promedio y Desv. Est. pasan a `w-28`.
  - Advertencia de promedio y desviación con tolerancia; no se autocalcula.
  - Errores en línea con `aria-describedby` y `aria-invalid`.
  - Lista «Faltan N celdas» con botones que llevan el foco a cada celda.
  - `aria-label` en cada celda y la carga CSV arriba de la tabla.
- **A3 (catálogo único):** `src/server/sgc/catalog.ts` es un `export *` de `convex/_lib/sgc/catalog.ts`. El test de integridad sustituye al de paridad y las tildes se pusieron solo en `etapa.nombre`. Además, `checklist.ts` quedó unificado del mismo modo.
- **A4 (código de réplica):**
  - `asignarReplicateCodeAlta` se usa en todas las altas (individual, en lote, agent API y referencia).
  - Migración `backfillReplicateCodes` con `dryRun` por defecto, que excluye las rondas con resultados.
  - Validación de la edición manual.
  - 18 tests en `convex/replicate-codes.test.ts`.

### Puntos fuertes

- `parseDecimal` es estricto y está documentado: rechaza los separadores de miles de forma explícita, que era justo el riesgo de datos del diagnóstico.
- La advertencia de estadísticos nunca bloquea ni sobrescribe, como decidió el usuario.
- A4 está bien pensado: la referencia siempre es 1, el alta se rechaza si mover el 1 afectaría envíos finales, y la migración es idempotente, con exclusión explícita.
- A3 es limpio, y el test de integridad cubre orden, dependencias y responsables.

### Hallazgos

**Importante**

1. **A1.1 dejó duplicados en `client.ts`, el caso que el plan pedía eliminar.**
   - `src/server/rondas/referencia-csv.ts:3`, `:5` y `:16` vuelven a definir `CONTAMINANTES`, `isInitialConcentrationLevel` y `getRequiredPTReplicateCount`, copias idénticas de `constants.ts` y `pt.ts:3,14`.
   - Verificación: `grep -rn "function isInitialConcentrationLevel" src` devuelve dos definiciones.
   - Corrección: importarlos de `./constants` y `./pt`. Ambos módulos son puros, así que se pueden cargar en el cliente.
2. **La validación de la edición manual de réplica impide editar otros datos del cupo.**
   - `assertReplicateCodeManual` (`convex/rondas/codes.ts:121`) se ejecuta siempre en `updateParticipanteAdmin` (`convex/rondas/mutations.ts:124`) y en la agent API (`convex/agent/mutations.ts:285`), aunque el código de réplica no haya cambiado.
   - En las rondas que la migración excluyó a propósito (con resultados), un cupo heredado con código 1 o repetido no deja corregir siquiera el correo: la mutation lanza «El código de réplica 1 está reservado…».
   - Pasa lo mismo con una segunda referencia. `asignarReplicateCodeAlta` le da un código ≥ 2 (`codes.ts:86`), pero `motivoReplicateCodeInvalido` exige que toda referencia lleve 1 (`codes.ts:112`), así que esa referencia queda ineditable.
   - Corrección: validar solo si `replicateCode !== participante.replicateCode`, y alinear la regla de las referencias secundarias.
3. **Faltan reportes de avance de la ola.**
   - No existe `_workspace/progreso/A4.md`, ni en el árbol ni en el historial (`git log --all -- _workspace/progreso/A4.md` vacío). El plan §0.1 lo exige.
   - `A1.md` no tiene la entrada A1.3, aunque el commit existe (`f70a33c`).
   - El criterio de cierre de A1 (`client.ts` < 1100 líneas) **no se cumplía al cerrar la Ola A**: según D1.md, `client.ts` tenía 1212 líneas al empezar D1. Solo se resolvió en la Ola D.
4. **El autoguardado puede marcar como guardada una celda con cambios sin guardar** (condición de carrera heredada y conservada en D1).
   - En `useFormularioPT.ts:149`, la respuesta de un guardado anterior pone `'saved'` aunque, mientras estaba en vuelo, el usuario editó la celda (estado `'dirty'`, con un temporizador pendiente).
   - Durante ~1,2 s, `canSubmit` puede ser `true` con un valor que no está guardado, y el envío final puede salir antes del último guardado.
   - Verificación: comparar con `git show 01f46be:…/FormularioRonda.tsx:265`, donde el patrón es el mismo.
   - Corrección: guardar una versión o «generación» por celda y marcar `'saved'` solo si coincide con la última edición.

**Menor**

5. Cada fila de mensajes tiene `role="status"` (`TablasCapturaPT.tsx:205`). Con decenas de filas, se crean decenas de regiones vivas, que los lectores de pantalla anuncian al teclear. Basta con un `id` para `aria-describedby`, sin `role`, o con una sola región viva.
6. Los botones de «Faltan N celdas» miden ~20 px (`TablasCapturaPT.tsx:240`, `px-2 py-0.5 text-xs`), por debajo del mínimo de 44 px que la Ola E dice haber aplicado.
7. Configuración PT sigue con un `type="number"` para la réplica y la explicación solo en `title` (tooltip), que es el patrón que el diagnóstico criticó.
   - Referencia: `dashboard/rondas/[id]/configuracion-pt/page.tsx:120-128`.
   - El texto visible usa el término técnico «participant_id» (`:269`).
8. `parseDecimal` acepta `"12,"` y la notación científica (`1e5`). No es grave, pero conviene decidirlo y probarlo explícitamente en `decimal.test.ts`.

---

## Ola B — Expediente sincronizado y catálogo enriquecido (B1, B2)

### Resumen de lo comprobado

- **B1:**
  - **Catálogo:** `orden`, `ordenLogico`, `responsable` y `obligatoriedad` en todos los documentos. La política se lee siempre del catálogo: `enriquecerRecursoConCatalogo` y `collectDriveCierreCalidad` usan `getSgcRondaDocumento`.
  - **Expediente:**
    - `compararExpedienteConCatalogo` + `actualizarExpediente`, que reutiliza el handler idempotente.
    - `calcularAvanceExpediente`, con nivel, motivo, responsable y destino.
    - `calcularEstadoDriveRonda`.
    - `calcularPasosPrevios` y `calcularSiguientePaso`.
  - **Tests:** convex-test en `convex/sgc-expediente.test.ts` y tests puros en `src/server/sgc/expediente.test.ts`.
- **B2:**
  - `convex/sgc/autollenado.ts`: hitos → F-01/F-02 y fichas → F-04, como CSV.
  - `estadoAutomatico` alimenta el gancho `automaticos` de B1.
  - Tests puros y convex-test.

### Puntos fuertes

- La lógica es pura y probada, separada de los handlers de Convex.
- Las decisiones del usuario quedan trazadas en los tests: `catalog-integrity.test.ts` comprueba orden, dependencias y obligatoriedad.
- La actualización del expediente es idempotente y nunca pisa enlaces ni definitivos.

### Hallazgos

**Bloqueante**

1. **El checklist de cierre (el que bloquea las transiciones) contradice el avance del expediente en los documentos automáticos.**
   - El avance (`convex/_lib/sgc/expediente.ts`) da por completos:
     - F-PSEA-03, cuando hay fichas;
     - F-PSEA-04, automático;
     - F-PSEA-05, con la marca «revisado»;
     - EVID-COM, cuando todos ingresaron;
     - EVID-ENVIO, cuando el informe está publicado.
   - El cierre (`collectDriveCierreCalidad` → `src/server/sgc/cierre.ts:106,112`), en cambio, sigue exigiendo que esos mismos documentos tengan «enlace editable» o estado `diligenciado` puesto a mano. Lo usan `convex/sgc/panel.ts:29,87,111` para las transiciones y `aprobarDocumentoExpediente` para EVID-CIERRE.
   - Verificado ejecutando `evaluateDriveCierreCalidad` con esos cinco documentos en estado `pendiente` y sin enlace. Devuelve 5 bloqueantes:
     - «F-PSEA-03 …: formato critico no diligenciado»;
     - «F-PSEA-04 …: falta enlace editable»;
     - «F-PSEA-05 …: formato critico no diligenciado»;
     - «EVID-COM …: falta enlace editable»;
     - «EVID-ENVIO …: falta enlace editable».
   - Consecuencias:
     - El coordinador ve «Automático / Completo» en el expediente, mientras el cierre sigue bloqueado.
     - EVID-CIERRE no se puede aprobar sin pegar a mano enlaces de Drive a documentos que la app ya genera.
     - Es justo el problema del diagnóstico (2.3 punto 4 y 2.4 punto 12) y contradice B1.4 («separar bloqueantes … con motivo, responsable y destino»).
   - El propio B1.md lo advierte («siguen exigiendo enlace editable por documento, criterio previo»), pero no lo resuelve.
   - Corrección: que `evaluateDriveCierreCalidad` reciba el resultado de `calcularAvanceExpediente` y, para los documentos con `responsable === 'automatico'` o con evaluación nativa, use su estado en lugar de exigir enlace. Hace falta un test convex-test que lleve una ronda de punta a punta hasta EVID-CIERRE aprobado.

**Importante**

2. **Regresión de la Ola F sobre B1: EVID-ENVIO ya no se completa.**
   - En `convex/sgc/expediente.ts:58`, `informePublicado` exige `evaluacion.informeStorageId`.
   - Tras F3, el informe se guarda en `informeArchivoId`; `convex/pt/scores.ts:159,170` y `archivos/index.ts:36` ya aceptan ambos campos.
   - Con un informe subido a Drive, EVID-ENVIO queda pendiente para siempre y la barra «Siguiente paso» se atasca ahí.
   - Corrección: `Boolean(evaluacion.informeStorageId || evaluacion.informeArchivoId)`, con un test.
3. **Inyección de fórmulas en los CSV exportados.**
   - `csvCell` (`src/server/sgc/exports-autollenado.ts:14`) solo escapa `;`, `"` y saltos de línea.
   - F-PSEA-04 vuelca texto que escribe el participante en su ficha (laboratorio, fabricante/modelo, número de serie…). Un valor que empiece por `=`, `+`, `-` o `@` se ejecuta como fórmula al abrir el archivo en Excel.
   - Corrección: anteponer `'` a esos valores y probarlo en `exports-autollenado.test.ts`.
4. **El paso «Invitaciones a participantes» siempre sale cumplido.**
   - `invitacionesEnviadas` cuenta `invitadoAt > 0` (`convex/sgc/expediente.ts:127`), y todo cupo nace con `invitadoAt`.
   - El plan (B1.6) pedía «invitaciones enviadas». Así, el paso se marca hecho en cuanto existe un cupo.
   - Corrección: marcarlo como «cupos registrados», o añadir una marca real de invitación enviada (correo o enlace copiado).

**Menor**

5. B2.1 entrega CSV y no XLSX. Está justificado en el reporte (no hay librería XLSX), pero el plan pedía XLSX o una vista exportable. Además, los encabezados visibles no llevan tildes: «Codigo», «Metodo EPA», «Ultima calibracion», «Numero de serie».
6. Los motivos y nombres de `convex/_lib/sgc/expediente.ts` y del catálogo están sin tildes: «Relacion», «Revision», «automaticamente», «Configuracion PT», «Codigos de participante y de replica».
   - La Ola E lo corrige al mostrarlos con una heurística incompleta (ver E), en lugar de corregirlo en la fuente.
   - Corrección: un campo `etiqueta` en el catálogo y textos con tildes en los motivos; solo los identificadores deben ir sin tildes.
7. `exports-autollenado.ts` usa `fetchQuery` + `getConvexToken` en lugar de `authedQuery`, el helper creado en A1.
8. La ruta `sgc/exportar/[codigo]` pasa el `id` de la URL sin validarlo. Un id inválido acaba en un 500 sin mensaje.

---

## Ola C — Experiencia guiada y navegación (C1, C2)

### Resumen de lo comprobado

- **C1:**
  - `AvisoSincronizacion`, una barra de avance única y `ExpedienteGuiado` (etapas en orden, numeración, Tú/Participante/Automático, «si aplica» aparte con interruptor).
  - `AccionPrincipal`, con una acción por estado y accesos fijos a F-19 y F-21 (`ExpedienteGuiado.tsx:202-203`).
  - `SiguientePasoBar` y `HitosRonda`, con el ancla `#hitos`.
  - F-19: indicador de pasos e «Inicializar» deshabilitado sin INICIO_RONDA, con enlace (`f-psea-19/page.tsx:102-107`).
  - Insignias de conexión y carpeta.
  - `CierreDocumentalBar`: bloqueantes en rojo y críticos en amarillo.
  - F-06 a página completa, con fecha `dd/mm/aaaa` y «Finalizar registro».
  - Nombres de usuario en lugar de ids y notas internas ocultas.
  - Leyenda y glosario.
  - I-PSEA-03 §7A con el mapa de carpetas.
- **C2:**
  - Cabecera única con `UserMenu` y `MobileNav` real (hamburguesa, `aria-expanded`, `aria-controls`).
  - `max-w-7xl` en todas las cabeceras (no queda ningún `max-w-screen-2xl`).
  - `ParticipantTopNav` con «Cerrar sesión» y `aria-current` según la ruta.
  - En `mi-dashboard`, las rondas van antes del desempeño.
  - «Cálculo PT (Shiny)» como enlace secundario.

### Puntos fuertes

- La pantalla del expediente cambia de verdad: siguiente paso → avance → etapas → hitos → explorador → cierre.
- Cada pendiente enlaza a su destino.
- El arreglo de `unstable_rethrow` en F-06 corrige un error real («NEXT_REDIRECT» que se mostraba como error).

### Hallazgos

**Importante**

1. **La pantalla sigue mostrando dos indicadores que se contradicen** (efecto visible del hallazgo B-1).
   - `page.tsx` muestra «X de Y documentos que aplican» (avance B1).
   - Debajo, `CierreDocumentalBar` (`sgc/page.tsx:57-60`) muestra «N bloqueantes» con las cadenas del checklist antiguo («falta enlace editable», sin responsable).
   - Un documento puede salir «Completo · Automático» en la lista y, a la vez, figurar como bloqueante del cierre. Es el mismo problema de «dos filas de indicadores contradictorias» del diagnóstico 2.3(1), que C1.1 debía eliminar.
   - Corrección: alimentar el cierre con `avance.bloqueantes` (que ya trae motivo, responsable y destino) una vez resuelto B-1.
2. **Regresión de F sobre C1.5: el estado y la publicación de F-PSEA-19 no ven el PDF subido a Drive.**
   - `f-psea-19/page.tsx:117` («Subida» frente a «Diligenciada / por subir») y `:134` (`disabled={!acta.pdfStorageId}` en «Publicar PDF firmado») solo miran `pdfStorageId`.
   - El backend ya acepta `pdfArchivoId` (`convex/sgc/actaInicio.ts:225,251`).
   - Con el PDF en Drive, la página dice «por subir» y no deja publicar, mientras el avance B1 lo da por completo.
   - Corrección: `acta.pdfStorageId || acta.pdfArchivoId` en los dos sitios.
3. **Regresión de F sobre F-PSEA-20: no se puede confirmar el uso con un definitivo en Drive.**
   - `convex/sgc/drive.ts:817` exige `'storageId' in recurso.definitivo`. Si el definitivo es `archivoId` (F2), la mutation lanza «Cargue un archivo definitivo…».
   - Corrección: aceptar también `archivoId`.
4. **C2.6 nunca se cerró: no hay verificación a 390 px ni a 1440 px.**
   - `docs/screenshots/diagnostico/despues/` tiene 4 capturas de 960×600. La única de móvil (`c2-dashboard-movil-menu.png`) sale duplicada y en baja resolución, y no hay ninguna de las 15 pantallas del diagnóstico ni a 1440 px.
   - C2.md sigue en «bloqueado», y POST-E no lo retoma.
   - El arreglo del desborde es solo CSS global (`globals.css:858-900`, `div:has(> table){overflow-x:auto}`), sin comprobarlo pantalla por pantalla.
   - Corrección: hacer las capturas de las 15 pantallas a 390 y 1440 px, y corregir las que aún desborden.

**Menor**

5. El botón de hamburguesa (`SidebarNav.tsx:282`, `h-9 w-9`) y el resumen del menú de usuario (`:113`, `h-9`) usan unidades rem. Como a ≤760 px `html{font-size:14px}`, miden **31,5 px** en móvil, justo en la pantalla para la que existen. El menú móvil tampoco se cierra con Escape ni al hacer clic fuera, ni mueve el foco. `UserMenu` (`<details>`) tampoco se cierra al hacer clic fuera.
6. `h1,h2,h3{overflow-wrap:anywhere}` (`globals.css:874`) corta los títulos a mitad de palabra. El diagnóstico criticaba precisamente el título partido.
7. «Siguiente paso» se escribe en dorado `var(--pt-primary)` (#FDB913) sobre blanco (`SiguientePasoBar.tsx:38`), con ~1,7:1 de contraste. El enlace «Más opciones» (`ExpedienteGuiado.tsx:149`) usa el mismo color.
8. El título y el motivo de la barra salen sin tildes: `titulo = siguiente.paso.nombre` (`SiguientePasoBar.tsx:21`) muestra «Configuracion PT (niveles por gas)» y «Codigos de participante y de replica», y el motivo no pasa por `etiquetaVisible` (`:41`).
9. `AccionPrincipal.tsx:65` decide si EVID-CIERRE está bloqueado con `item.motivo.includes('bloqueante')`. Depende del texto; sería mejor un campo booleano.
10. Quedan restos del codemod de E dentro del JSX (props vacías o con doble espacio): `AccionPrincipal.tsx:69,132-134` y `ExpedienteGuiado.tsx:70`.
11. «Crear en Drive» (por documento) ejecuta la automatización de toda la ronda (lo admite C1.3). Solo lo explica un `title`, que no se ve en pantallas táctiles.

---

## Ola D — Refactor por dominio (D1)

### Resumen de lo comprobado

- **`rondas/client.ts`:** pasa a ser un barril de 11 líneas y a reexportar `rondas`, `participantes`, `pt-captura`, `resultados`, `casos`, `certificados`, `calendario`, `metricas` y `mappers`.
- **`sgc/index.ts`:** barril de 17 módulos que siguen `convex/sgc/`.
- **`sgc/actions.ts`:** barril sin directiva, que reexporta `_acciones/*`, cada uno con `'use server'`. Las 36 acciones exportadas llaman a `requireAdmin()` o `requireAuth()`; conté 36 de 36 por archivo.
- **Captura PT:** `formulario-pt.ts` (lógica pura), `useFormularioPT.ts` y `TablasCapturaPT.tsx`.
  - `FormularioRonda.tsx`: 381 líneas.
  - `FormularioReferencia.tsx`: 417 líneas.
- El barril `@/server/rondas` conserva sus exports públicos.
- El arreglo 4e0bcd7 evita cargar el barril de servidor en el cliente.

### Puntos fuertes

- Refactor mecánico, con validación (test, lint, tsc y build) y sin tocar las firmas públicas.
- `comunes.ts` sin `'use server'`, de modo que las utilidades no quedan expuestas como acciones. Es una buena decisión de seguridad.
- La duplicación JSX entre los dos formularios desapareció por completo.

### Hallazgos

**Importante**

1. **La lógica extraída no tiene tests.**
   - `formulario-pt.ts` es puro y crítico (`getCellIssue`, `isCellComplete`, `firstPendingField`, `initCells` con `formatDecimal`, `REQUIRED_FIELDS`), pero no tiene ningún `*.test.ts`. Tampoco hay test del hook: no existe ningún test con extensión `.tsx` en el proyecto.
   - Es justo la zona del riesgo de datos del diagnóstico, y el plan (A2) pedía comprobar el autoguardado.
   - Corrección:
     - `formulario-pt.test.ts`: valores negativos, celdas incompletas, d2 y d3 vacíos, k por defecto y orden de foco.
     - Un test del hook con `@testing-library/react` y temporizadores falsos, que cubra el autoguardado y la carrera descrita en A-4.
2. **La refactorización conservó la carrera del autoguardado** (A-4). Con el hook unificado, el arreglo ya está en un solo sitio, pero no se hizo.

**Menor**

3. Siguen los envoltorios manuales de `safeConvexCallWithStatus`: 13 en `rondas.ts`, `participantes.ts` y `pt-captura.ts`. Se justifican por el mapeo, pero un `withStatus(op, fn, fallback, map?)` los reduciría a una línea, como pedía A1.3.
4. `useFormularioPT` devuelve más de 40 propiedades, y el envío final (`TablasCapturaPT.tsx`, botón «Enviar informe final PT») no tiene estado de carga, así que admite doble clic. Convendría un `pending` en `handleSubmit` y quizá separar el hook de importación CSV.
5. `src/server/rondas/pt-captura.ts` y `pt.ts` conviven con nombres confusos (lo admite D1.1). `_acciones/comunes.ts` no importa `'server-only'`, que serviría de protección.
6. D1.3 delegó en el build y en el navegador la comprobación de las acciones reexportadas desde el barril sin directiva. POST-E y E2.10 confirman después que build y navegador funcionan, pero el reporte D1 no se actualizó.

---

## Ola E — Coherencia, sistema de diseño y pulido (E1, E2)

### Resumen de lo comprobado

- **E1:**
  - `src/lib/rondas/estado-visible.ts` (con test), usado por el panel (`resumirPanel` en `AdminDashboardFrame`), el detalle y `EstadoBadge`.
  - Arreglo de la query `listAllParticipantes` y del upsert del directorio, con `convex/participantes-global.test.ts`.
  - Tarjetas y avisos del inicio SGC como enlaces.
  - Zona de peligro.
  - `ActionsMenu` (Escape, clic fuera, foco al primer elemento).
  - Resultados en español.
- **E2:**
  - `SubmitButton`, `ConfirmDialog`/`useConfirm` (`<dialog>` nativo, foco en «Cancelar»), `Toast`, `FileInput` y `PaginaEstado`.
  - Tokens `-strong`, `-soft` y `-border`. Los valores de contraste de `globals.css` coinciden con la tabla de E2.2 (`--pt-primary-dark #8A6100`, `--focus-outline #7A5600`, `--success #0B7A3E`, `--foreground-muted #525B68`).
  - Lo que verifiqué con grep:

    | Verificación | Resultado |
    |---|---|
    | Colores Tailwind fijos | **0** (eran 791) |
    | `window.confirm` | **0** |
    | `<input type="file">` nativos visibles | **0** (el de `SubidaArchivo` es `sr-only` con etiqueta) |
    | Páginas con `metadata` | **44 de 45** (falta `src/app/page.tsx`) |

### Puntos fuertes

- Es la ola más medible y con mejor trazabilidad: commits E1.1–E2.11, verificación en navegador (E2.10) y un incidente reportado con transparencia.
- `estado-visible.ts` resuelve de raíz la contradicción del panel y el detalle, y E1.2 arregla la causa en la query, no solo la vista.
- El reemplazo de colores por tokens y el contraste AA son sistemáticos.

### Hallazgos

**Importante**

1. **El mínimo táctil de 44 px no se cumple en varios controles que E2.4 y E2.11 dan por resueltos.**
   - Hamburguesa y menú de usuario: 31,5 px en móvil (ver C-5).
   - Botones de «Faltan N celdas»: ~20 px (`TablasCapturaPT.tsx:240`).
   - Interruptor «Aplica / No aplica»: `px-2 py-1 text-xs` sin clase `btn-*` (`ExpedienteGuiado.tsx:72`).
   - Entradas de Configuración PT: `py-1 text-xs`.
   - La regla de `globals.css` solo cubre `.btn-*`, `.input`, `.menu-item`, las pestañas y `summary`.
   - Corrección: aplicar `min-h-[44px] min-w-[44px]` a esos controles y añadir una comprobación (lint o un e2e de tamaños) en lugar de confiar en la lista de clases.
2. **Quedan textos en dorado de bajo contraste y un anillo de foco dorado.**
   - Texto: `SiguientePasoBar.tsx:38` y `ExpedienteGuiado.tsx:149` (`text-[var(--pt-primary)]`, ~1,7:1).
   - Foco: `ExpedienteGuiado.tsx:72` (`focus-visible:outline-[var(--pt-primary)]`, el 1,67:1 que E2.2 decía haber eliminado).
   - Corrección: usar `--pt-primary-dark` y `--focus-outline`.
3. **Las tildes se ponen con una heurística, no en la fuente, y la heurística se deja casos.**
   - `etiquetaVisible` (`src/lib/sgc/etiquetas.ts`) deja sin cambiar «Exportado automaticamente…» y «Evidencia de envio del informe». Verificado ejecutando la función.
   - Además, no se aplica en `SiguientePasoBar` (C-8) ni en los encabezados del CSV (B-5).
   - Corrección: un campo `etiqueta` en el catálogo y motivos con tildes en `convex/_lib/sgc/expediente.ts`, y retirar la heurística.

**Menor**

4. Quedan glifos ✓ ✗ ⚠ como íconos de estado en la captura PT y en el registro. Están en `TablasCapturaPT.tsx:14-15,60,194-208` y `FormularioRegistro.tsx:34,196,703`, y algunos no son `aria-hidden` (✓ en `:194`, «✓ Completo» en `:60`). E2.4 dice «0 emojis»: técnicamente son dingbats, pero contradicen el objetivo de «íconos en lugar de emojis». Hay que usar `Icon`.
5. El panel carga las métricas completas de cada ronda activa por separado: N+1 llamadas a Convex (`dashboard/data.ts:75`). Hoy son pocas rondas; convendría una query agregada.
6. Hay una contradicción menor en los reportes: E1.1 dice que «vitest no resuelve `@/`», pero `vitest.config.ts` define el alias. `estado-visible.ts` podría usar `@/server/...`.
7. `inicio/page.tsx` mantiene su propio botón de cierre de sesión, duplicado con `ParticipantTopNav` (lo anotó C2.4 y no se resolvió).

---

## Fidelidad de los reportes (transversal)

- Los hashes citados en A1, A2, A3, C2, B1, B2, D1 y E1–E2 existen; comprobé 22 con `git cat-file -e`.
- Las cifras verificables coinciden: 0 colores fijos, 0 `window.confirm`, tamaños de barriles y archivos, y la tabla de contraste.
- Inexactitudes y omisiones:
  - No hay reporte A4.
  - Falta la entrada A1.3.
  - C2.6 sigue «bloqueado» y no se retomó.
  - E2.4 y E2.11 afirman que todos los botones miden 44 px y que hay «0 emojis», y no es así.
  - E2.2 da por resuelto el contraste del dorado, pero quedan usos.
  - B1.md reconoce la incoherencia entre cierre y avance como «criterio previo», pero C1.7 no la menciona y presenta el cierre como resuelto.

---

## Qué haría falta para un 9 o más

1. **(B, C) Unificar el cierre con el avance.**
   - `evaluateDriveCierreCalidad` no debe exigir enlace ni `diligenciado` a los documentos automáticos o nativos que el avance ya da por completos.
   - `CierreDocumentalBar` debe mostrar `avance.bloqueantes`, con responsable y destino.
   - Test convex-test de una ronda de punta a punta hasta aprobar EVID-CIERRE y cerrar.
2. **(B, C) Corregir las regresiones de la Ola F en código de A–E**, cada una con su test:
   - `informeArchivoId` en EVID-ENVIO (`convex/sgc/expediente.ts:58`);
   - `pdfArchivoId` en la página F-19 (`f-psea-19/page.tsx:117,134`);
   - `archivoId` al confirmar el uso de F-20 (`convex/sgc/drive.ts:817`).
3. **(A, D) Captura PT:** arreglar la carrera del autoguardado con una versión por celda, añadir el estado de carga al envío final, y escribir `formulario-pt.test.ts` y un test del hook con temporizadores falsos.
4. **(B) Neutralizar la inyección de fórmulas** en `csvCell` y probarlo.
5. **(A) Réplica:** validar el código manual solo cuando cambia, y alinear la regla de las referencias secundarias (`codes.ts:86` frente a `:112`).
6. **(C, E) Accesibilidad móvil:**
   - 44 px reales (en px, no rem) en la hamburguesa, el menú de usuario, el interruptor de aplica, los botones de celdas pendientes y las entradas de Configuración PT;
   - Escape, clic fuera y foco en `MobileNav` y `UserMenu`;
   - eliminar `overflow-wrap:anywhere` en los títulos;
   - sustituir el dorado claro como texto o foco por los tokens oscuros.
7. **(C) Cerrar C2.6:** capturas de las 15 pantallas a 390 y 1440 px en `docs/screenshots/diagnostico/despues/`, y corregir los desbordes que queden.
8. **(B, E) Tildes en la fuente:** campo `etiqueta` en el catálogo, motivos y encabezados CSV con tildes, y retirar la heurística `etiquetaVisible`.
9. **(A) Terminar A1:** quitar los duplicados de `referencia-csv.ts:3,5,16`.
10. **(B) «Invitaciones»:** criterio real o renombrar el paso.
11. **Reportes:** crear `A4.md`, completar A1.3 y actualizar C2.6, E2.4, E2.11 y D1.3 con lo que de verdad quedó.

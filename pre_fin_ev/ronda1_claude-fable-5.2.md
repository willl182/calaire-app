# Evaluación pre-cierre — Ronda 1 — Claude Fable 5.2

| Ola | Nota (1-10) |
|-----|-------------|
| A | 8.3 |
| B | 7.6 |
| C | 7.0 |
| D | 8.0 |
| E | 7.8 |
| **Global (media)** | 7.74 |

## Alcance y método

- Revisado `main` en `4e0bcd7`, contra el plan `_workspace/plans/plan_implementacion_diagnostico.md`, `DIAGNOSTICO.md`, las decisiones del usuario (`_workspace/plans/propuesta_orden_documentos.md`, decisiones 1–20) y los reportes de `_workspace/progreso/`.
- Comprobaciones ejecutadas (solo lectura): `pnpm test` → 36 archivos, 189 pruebas en verde; `pnpm lint` → sin errores; `npx tsc --noEmit` → sin errores; `pnpm sgc:validate-documents` → válido.
- No ejecuté `build`, `dev`, Playwright ni nada contra Convex o Drive. Los hallazgos de interfaz están verificados por lectura de código; donde además los reproduje, lo indico.
- Una reproducción aislada: el patrón `redirect()` dentro de `try/catch` (hallazgo C-1) lo ejecuté en Node con `next/navigation` y termina en `?error=NEXT_REDIRECT`.
- La Ola F no se puntúa. Señalo dos regresiones suyas sobre B y C (B-1 y C-2) porque hoy rompen funciones de esas olas en `main`.
- La Ola C2 (navegación) se lanzó con la Ola A por decisión del usuario, pero la puntúo en la Ola C, donde la define el plan.

---

## Ola A — Bases técnicas y riesgos de datos (8.3)

### Lo comprobado

| Paso | Estado | Evidencia |
|---|---|---|
| A1.1 duplicados de `client.ts` | Hecho | `src/server/rondas/index.ts` reexporta `constants`, `filtros`, `csv`, `pt`, `estados`; no quedan definiciones duplicadas en el cliente Convex |
| A1.2 barriles vacíos y `types`/`tipos` | Hecho | no existen `repositorio/operaciones/tipos/service` en `src/server/rondas` ni `src/server/sgc` |
| A1.3 `src/server/convex.ts` | Hecho | `getConvexToken`, `authedQuery`, `authedMutation`, `withStatus`, `dataOf`; no quedan `rondasToken`/`sgcToken`/`fichasToken` |
| A2.1–A2.6 captura PT | Hecho | `DecimalInput`, `src/lib/decimal.ts` (+ pruebas), advertencia sin autocálculo, mensajes en línea, `aria-label`, CSV arriba; 0 `type="number"` en la captura |
| A3.1–A3.3 catálogo único | Hecho | `src/server/sgc/catalog.ts` es un reexport; `catalog-integrity.test.ts` reemplaza la paridad; tildes solo en `etapa.nombre` |
| A4.1–A4.4 código de réplica | Hecho | `convex/rondas/codes.ts`, migración `backfillReplicateCodes` con `dryRun` por defecto, 17 pruebas en `convex/replicate-codes.test.ts` |

### Puntos fuertes

- **A4 es el mejor paso de las cinco olas.** `planReplicateCodes` es puro e idempotente, y la migración excluye rondas con envíos finales salvo inclusión explícita. El alta de referencia se rechaza si quien tiene el 1 ya envió resultados finales.
- **La normalización decimal está bien acotada.** Un solo separador, rechazo explícito de `1.234,5`, vacío distinto de cero, y pruebas de cada caso pedido en el plan.
- **La advertencia de promedio y desviación respeta la decisión del usuario.** Nunca sobrescribe ni bloquea, y la tolerancia (decisión 18) está en constantes con nombre.
- **A3 dejó una sola fuente del catálogo** y documentó qué campos son identificadores de Drive.

### Hallazgos

**Importante**

- **A-1. Los cambios sin guardar se pierden al salir de la captura PT.**
  - Dónde: `src/app/(protected)/ronda/[codigo]/useFormularioPT.ts:104-111` y `:168-170`.
  - Qué pasa: el autoguardado espera 1200 ms; al desmontar, el efecto cancela los temporizadores sin vaciar la cola, y no hay aviso `beforeunload`.
  - Cómo verificar: escribir una celda completa y navegar a otra página antes de 1,2 s; al volver, el valor no está.
  - Agravante: una celda incompleta nunca se guarda (`:124`, `if (!isCellComplete(data)) return`), así que una fila a medio llenar se pierde al recargar.
  - Corrección: guardar de inmediato las celdas `dirty` al desmontar y en `visibilitychange`, y avisar con `beforeunload` mientras haya celdas `dirty` o `saving`.
- **A-2. Una respuesta de guardado antigua puede marcar como guardada una celda con cambios más nuevos.**
  - Dónde: `useFormularioPT.ts:149` (`setSaveStatus(... 'saved')` sin comprobar que `data` siga siendo el valor actual).
  - Qué pasa: si el usuario edita mientras hay un guardado en curso, la respuesta del primero pone `saved`; durante ese intervalo `allSaved` es verdadero y «Enviar informe final» puede habilitarse con un valor que aún no llegó al servidor.
  - Corrección: llevar un contador de versión por celda y aplicar `saved` solo si la versión coincide.
- **A-3. `1,234` se guarda como 1,234 sin avisar.**
  - Dónde: `src/lib/decimal.ts:7` y `:16-28`.
  - Qué pasa: quien escriba un millar con coma (por ejemplo CO en ppb) guarda un valor mil veces menor. El reporte A2.1 lo dejó como decisión pendiente y no hay registro de que se resolviera.
  - Corrección: advertir (sin bloquear) cuando el valor tiene exactamente tres decimales y difiere en órdenes de magnitud de los demás datos de la fila, o pedir confirmación del usuario y documentarla.
- **A-4. La lógica pura de la captura no tiene pruebas.**
  - Dónde: `src/app/(protected)/ronda/[codigo]/formulario-pt.ts` (`getCellIssue`, `isCellComplete`, `firstPendingField`, `initCells`).
  - Qué pasa: el criterio de cierre de A2 pedía prueba o verificación del autoguardado; solo existe una captura manual (`docs/screenshots/diagnostico/despues/a2-captura-pt-guardado.png`).
  - Corrección: pruebas unitarias de `formulario-pt.ts` y una prueba del hook con temporizadores simulados.

**Menor**

- **A-5. El criterio de cierre de A1 no se cumplió en la Ola A y el reporte lo da por hecho.** `git show 132ff54:src/server/rondas/client.ts | wc -l` da 1212 líneas (el criterio era menos de 1100; `A1.md` dice «~1280» y «hecho»). Lo resolvió D1 después.
- **A-6. Queda un duplicado que A1.1 debía quitar.** `src/server/rondas/referencia-csv.ts:3-18` repite `CONTAMINANTES`, `isInitialConcentrationLevel` y `getRequiredPTReplicateCount`, idénticos a `constants.ts` y `pt.ts:3-16`. Corrección: importarlos.
- **A-7. No existe `_workspace/progreso/A4.md`.** La regla 0.1 del plan lo exige; `git log --all -- _workspace/progreso/A4.md` no devuelve nada.
- **A-8. `aria-invalid` se pone en todos los campos de la fila.** `TablasCapturaPT.tsx:123`, `:137` y siguientes usan el error de la fila, así que un lector de pantalla anuncia como inválidos campos correctos. Corrección: marcar solo el campo que falla (ya existe `firstPendingField`).
- **A-9. Los indicadores de estado son glifos sin texto alternativo.** `TablasCapturaPT.tsx:12-18` (`✓`, `✗`, `•`) y `:208` (`⚠`). Corrección: usar `Icon` con texto `sr-only`.
- **A-10. El valor calculado de la advertencia puede no poder escribirse.** `src/lib/decimal.ts:104` usa `toLocaleString('es-CO')`, que muestra `1.234,5`; el campo rechaza ese formato. Corrección: `useGrouping: false`.
- **A-11. Una segunda referencia queda sin poder editarse.** `asignarReplicateCodeAlta` (`convex/rondas/codes.ts:86`) le da un código ≥ 2, pero `motivoReplicateCodeInvalido` (`:114`) exige 1 para toda referencia. Solo ocurre si se da de alta por `addParticipante` con perfil de referencia (`addReferenceSlot` ya lo impide).

---

## Ola B — Expediente sincronizado y catálogo enriquecido (7.6)

### Lo comprobado

| Paso | Estado | Evidencia |
|---|---|---|
| B1.1 orden, responsable, obligatoriedad | Hecho | `convex/_lib/sgc/catalog.ts`, con pruebas de orden y dependencias |
| B1.2 política leída del catálogo | Hecho | `enriquecerRecursoConCatalogo`, usado en `getDriveTree`, `listDriveRecursos` y `collectDriveCierreCalidad` |
| B1.3 desincronización y actualizar | Hecho | `compararExpedienteConCatalogo`, `actualizarExpediente` reutiliza la reparación idempotente |
| B1.4 avance y checklist | Hecho con inconsistencias | ver B-1, B-2 |
| B1.5 estado real de Drive | Hecho | `calcularEstadoDriveRonda` distingue expediente, carpeta e integración |
| B1.6 siguiente paso | Hecho a medias | el paso «invitaciones» no calcula nada (B-3) |
| B1.7 pruebas | Hecho | 13 puras + 5 con `convex-test` |
| B2.1 F-01/02 desde hitos | Hecho en CSV | decisión 20 lo acepta; no reutiliza el generador ICS |
| B2.2 F-03/05 automático | F-03 hecho; F-05 sin conectar | ver B-4 |
| B2.3 F-04 equipos | Hecho | `construirEquiposExport` |
| B2.4 `estadoAutomatico` | Hecho | alimenta `automaticos` de B1 |

### Puntos fuertes

- **La lógica vive en funciones puras** (`convex/_lib/sgc/expediente.ts`), separadas de las consultas, con pruebas directas. Es la parte mejor diseñada del backend.
- **Leer la política del catálogo resuelve de raíz el problema del diagnóstico**: las rondas existentes toman los cambios sin reinicializar.
- **Las mutaciones nuevas validan rol, escriben auditoría y son idempotentes** (`marcarAplicaDocumento` devuelve `cambiado: false` si no hay cambio).

### Hallazgos

**Importante**

- **B-1. EVID-ENVIO nunca se completa con informes subidos tras la Ola F (regresión de F sobre B1.4).**
  - Dónde: `convex/sgc/expediente.ts:58`.
  - Qué pasa: `informePublicado` exige `evaluacion.informeStorageId`. Desde F3 el informe se guarda en `informeArchivoId` y `informeStorageId` queda en `null` (`convex/pt/scores.ts:159`). El resto del código ya comprueba ambos campos (`scores.ts:170`, `:304`).
  - Efecto: en toda ronda nueva EVID-ENVIO queda «Pendiente» aunque el informe esté publicado, contra la decisión 15, y el avance no llega al 100 %.
  - Cómo verificar: `grep -n informeStorageId convex/sgc/expediente.ts`; la prueba `expediente.test.ts:195` pasa porque inyecta `informePublicado` ya calculado.
  - Corrección: `Boolean(evaluacion.informeStorageId || evaluacion.informeArchivoId)` y una prueba `convex-test` con `informeArchivoId`.
- **B-2. La decisión 19 se aplicó al avance pero no al checklist de cierre ni a EVID-COM.**
  - Dónde: `convex/sgc/shared.ts:428-435` (`f05Ok`, `f05aOk`) y `convex/_lib/sgc/expediente.ts` (caso `EVID-COM`, `todosParticipantes(participantesReclamados)`).
  - Qué pasa: `participantesEsperados` es el total de cupos (`shared.ts:355`). Con un cupo sin reclamar, F-PSEA-03 aparece «Completo» en el expediente, pero el cierre sigue bloqueado por «F-PSEA-05 participantes reclamados o justificados» y «F-PSEA-05A fichas enviadas o justificadas», y EVID-COM queda pendiente.
  - Efecto: la misma pantalla dice a la vez que las fichas están completas y que faltan.
  - Corrección: usar los cupos reclamados como denominador en los tres sitios, o decidir con el usuario que el cierre sí exige justificación y decirlo en el motivo de F-03.
- **B-3. El paso previo «Invitaciones a participantes» siempre está cumplido.**
  - Dónde: `convex/sgc/expediente.ts:127` (`participantes.filter((p) => p.invitadoAt > 0)`).
  - Qué pasa: todo cupo nace con `invitadoAt`, así que el paso se marca hecho al registrar el cupo. `B1.md` lo reconoce, pero el paso se muestra como calculado.
  - Corrección: registrar el envío real (campo `invitacionEnviadaAt` al copiar o enviar el enlace) o renombrar el paso a «Cupos registrados».
- **B-4. El «datos listos» de F-PSEA-05 no se usa en ninguna parte.**
  - Dónde: `convex/sgc/autollenado.ts` (caso `F-PSEA-05`) frente a `convex/sgc/expediente.ts` (`aprobarDocumentoExpedienteConfig`).
  - Qué pasa: el coordinador puede marcar «revisado» una ronda sin contaminantes, sin participantes y sin fecha de inicio. La decisión 5 pedía «automático con datos nativos más revisado».
  - Corrección: rechazar la aprobación de F-05 si `calcularEstadoAutomatico('F-PSEA-05').cumplido` es falso, y mostrar el motivo.
- **B-5. La exportación CSV no neutraliza fórmulas.**
  - Dónde: `src/server/sgc/exports-autollenado.ts:14-17`.
  - Qué pasa: F-PSEA-04 exporta texto escrito por los participantes en sus fichas (laboratorio, fabricante, serie). Una celda que empiece por `=`, `+`, `-` o `@` se ejecuta como fórmula al abrir el archivo en Excel.
  - Corrección: anteponer `'` a esas celdas y cubrirlo con una prueba.

**Menor**

- **B-6. Trabajo repetido en cada carga del expediente.** `getAvanceExpediente` y `getSiguientePaso` ejecutan cada una `collectEstadosNativosExpediente`, que a su vez corre `collectCoverage`, `collectDriveCierreCalidad` y `collectAutomaticos`; estas dos últimas rutas consultan las fichas participante por participante (`shared.ts:260-267` y `autollenado.ts`, `collectFichas`). La página pide además el panel, que repite la cobertura. Corrección: una sola consulta que devuelva avance y siguiente paso.
- **B-7. Motivo engañoso de F-03.** Con el automático de B2 cumplido y cupos sin reclamar, el motivo dice «Fichas de todos los participantes enviadas» (`convex/_lib/sgc/expediente.ts`, caso `F-PSEA-03`).
- **B-8. Textos del backend sin tildes.** Motivos, nombres de pasos y encabezados de CSV («Codigo», «Numero de serie», «Metodo EPA» en `exports-autollenado.ts:26` y `:35`). La interfaz los corrige al mostrar, pero el CSV se entrega así.
- **B-9. Cobertura de B2 escasa en integración.** `convex/sgc-autollenado.test.ts` tiene una sola prueba; `getHitosExport` y `getEquiposExport` no tienen prueba de permisos.
- **B-10. Un obligatorio marcado «no aplica» sale del avance y de los bloqueantes** (`calcularAvanceExpediente`, rama `recurso?.estado === 'no_aplica'`). Es el comportamiento anterior, pero no hay prueba que lo fije ni se exige justificación en esa rama.

---

## Ola C — Experiencia guiada y navegación (7.0)

### Lo comprobado

| Paso | Estado | Evidencia |
|---|---|---|
| C1.1 aviso de desincronización, avance único | Hecho | `AvisoSincronizacion.tsx`, barra única en `sgc/page.tsx` |
| C1.2 vista por etapas | Hecho | `ExpedienteGuiado.tsx` |
| C1.3 acción principal | Hecho con huecos | `AccionPrincipal.tsx`; ver C-6 |
| C1.4 barra «Siguiente paso» | Hecho | `SiguientePasoBar.tsx`, `HitosRonda.tsx`; ver C-1 |
| C1.5 F-PSEA-19 | Hecho, roto tras F | ver C-2 |
| C1.6 insignias Drive | Hecho | `DriveDocumentalSgc.tsx:343-362` |
| C1.7 cierre | Hecho con enlaces erróneos | ver C-3 |
| C1.8 F-PSEA-06 | Hecho | página propia, `fechas.ts` con pruebas |
| C1.9 textos | Hecho | `notas.ts`, `textos.ts`, leyenda y glosario |
| C1.10 I-PSEA-03 | Hecho | sección 7A |
| C2.1–C2.5 navegación | Hecho | `SidebarNav.tsx`, `ParticipantTopNav.tsx` |
| C2.6 capturas 390 y 1440 px | Sin hacer en su mayor parte | 3 capturas, ninguna a 390 ni a 1440 de las 15 pantallas |

### Puntos fuertes

- **La pantalla del expediente cambió de un árbol de carpetas a un recorrido.** Siguiente paso, avance único, etapas numeradas, responsable por documento y «si aplica» aparte: todo lo que pedía el diagnóstico 2.3–2.7 está presente.
- **Buen uso de semántica.** `role="progressbar"` con valores, `role="switch"` con `aria-checked`, `aria-current="step"`, texto `sr-only` para el responsable y botones deshabilitados con `aria-describedby`.
- **Las acciones nuevas del expediente relanzan el redirect** (`_acciones/expediente.ts:24`, `:39`, `:54`).

### Hallazgos

**Bloqueante**

- **C-1. Diecinueve acciones SGC muestran «NEXT_REDIRECT» como error después de guardar bien.**
  - Dónde: `_acciones/hitos.ts:28` y `:53`; `_acciones/expediente.ts:71` (`transicionSgcAction`); `_acciones/registros.ts:75`, `:87`, `:107`, `:119`; `_acciones/evidencias.ts:43`, `:58`, `:76`, `:89`; `_acciones/casos.ts:29`, `:52`, `:71`; `_acciones/participante.ts:29`, `:41`, `:57`, `:79` (rutas bajo `src/app/(protected)/dashboard/rondas/[id]/sgc/`).
  - Qué pasa: el `redirectWith(..., 'success', ...)` está dentro del `try`; `redirect()` lanza, el `catch` lo atrapa y redirige con `error.message`, que es `NEXT_REDIRECT`.
  - Reproducido: en Node, con `next/navigation` 16.2.4, el patrón termina en `/p?error=NEXT_REDIRECT`.
  - Efecto: el dato se guarda, pero el usuario ve un recuadro rojo. Afecta a dos piezas nuevas de C1: crear o cambiar la fecha del hito INICIO_RONDA (`HitosRonda.tsx`, el paso al que lleva la barra «Siguiente paso») y las tres transiciones del cierre documental.
  - Fidelidad del reporte: `C1.md` (C1.8) describe exactamente este defecto y lo corrige solo en F-06; las demás quedaron igual.
  - Corrección: `unstable_rethrow(error)` como primera línea de cada `catch`, o mover el redirect de éxito fuera del `try`. Añadir una prueba que recorra `_acciones/*.ts` y falle si un `catch` no relanza.

**Importante**

- **C-2. La página de F-PSEA-19 no reconoce el PDF firmado subido tras la Ola F (regresión de F sobre C1.5).**
  - Dónde: `sgc/f-psea-19/page.tsx:117` y `:134`.
  - Qué pasa: ambas líneas miran solo `acta.pdfStorageId`. Desde F la subida guarda `pdfArchivoId` (`convex/sgc/actaInicio.ts:225`).
  - Efecto: con el PDF ya cargado, la página dice «Diligenciada / por subir» y el botón «Publicar PDF firmado» queda deshabilitado, aunque el indicador de pasos y el avance sí lo cuentan.
  - Corrección: `acta.pdfStorageId || acta.pdfArchivoId` en los dos sitios.
- **C-3. Varios bloqueantes del cierre enlazan a un destino equivocado o inexistente.**
  - Dónde: `sgc/page.tsx:43-50` (`enlacePendiente` toma el primer código del texto).
  - Casos comprobados contra los textos de `convex/sgc/shared.ts:447-459`:
    - «F-PSEA-03/F-PSEA-06 plan finalizado con snapshot» → lleva a Participantes; debería ir a F-06.
    - «F-PSEA-05A fichas enviadas o justificadas» → `#doc-F-PSEA-05A`, ancla que no existe.
    - «hitos bloqueantes pendientes» → `#expediente`; debería ir a `#hitos`.
  - Corrección: que el backend devuelva cada faltante con `codigo` y `destino`, en lugar de inferirlo por expresión regular.
- **C-4. Texto dorado sin contraste en dos componentes nuevos.**
  - Dónde: `SiguientePasoBar.tsx:38` y `ExpedienteGuiado.tsx:149` usan `text-[var(--pt-primary)]` (`#FDB913`) sobre blanco, cerca de 1,7:1.
  - Qué pasa: el ajuste de contraste de E2.2 cambió `--pt-primary-dark`, pero estos dos usan el token de relleno como color de texto. «Más opciones» es un enlace por documento.
  - Corrección: `text-[var(--pt-primary-dark)]`.
- **C-5. C2.6 quedó sin hacer y el desborde a 390 px no está verificado.**
  - Dónde: `docs/screenshots/diagnostico/despues/` contiene 4 archivos: uno de A2 y tres de C2 a 1067 px, 1200 px y el menú móvil.
  - Qué pasa: el plan pedía capturas a 390 y 1440 px de las 15 pantallas. La corrección del desborde es una regla general (`src/app/globals.css:858-888`, `div:has(> table)`), sin comprobación pantalla por pantalla. `C2.md` lo marca «bloqueado» y nadie lo cerró.
  - Corrección: correr las capturas desde el checkout principal y ajustar las pantallas que sigan desbordando.
- **C-6. Falta el paso «marcar como diligenciado» en la acción principal.**
  - Dónde: `AccionPrincipal.tsx:152-161`.
  - Qué pasa: tras «Crear en Drive», la acción principal es «Diligenciar» (enlace externo) de forma indefinida. Para avanzar a «Cargar definitivo» hay que ir a «Más opciones» y cambiar el estado a mano. El recorrido guiado se corta justo en los documentos de carga manual (F-07, F-16, F-18, F-01, F-02, F-12).
  - Corrección: junto a «Diligenciar», un botón «Marcar diligenciado» que llame a `cambiarEstadoDriveAction`.

**Menor**

- **C-7. La página de F-PSEA-19 quedó fuera del pulido.** Botones nativos sin estado de carga (`page.tsx:102`, `:130`, `:134`), campos de organizador solo con `placeholder` (`:129`), fecha como texto libre (`:125`), acciones sin manejo de error ni aviso de éxito, y título de pestaña «Acta de apertura» frente al encabezado «Acta de inicio».
- **C-8. «Aprobar cierre» se bloquea leyendo el texto del motivo.** `AccionPrincipal.tsx:65` usa `item.motivo.includes('bloqueante')`. Corrección: un campo booleano en el avance.
- **C-9. El menú móvil y el de usuario no se cierran con Escape ni al hacer clic fuera**, y `aria-controls` apunta a un elemento que no existe con el menú cerrado (`SidebarNav.tsx:282-286`).
- **C-10. Áreas táctiles de 36 px en la cabecera.** Botón de menú (`SidebarNav.tsx:282`, `h-9 w-9`), menú de usuario (`:113`), áreas (`:87`) y opciones del menú móvil (`:260`, `py-2`).
- **C-11. «Crear en Drive» se repite en cada documento y actúa sobre toda la ronda**; la explicación está solo en `title` (`AccionPrincipal.tsx:138`), que no se ve en pantallas táctiles.
- **C-12. F-13 y F-11 siguen diciendo «Finalizar … y crear snapshot»** (`SgcRegistroDiligenciable.tsx:135`, `:179`), mientras F-06 ya dice «Finalizar registro».
- **C-13. La página ejecuta una mutación al renderizar** (`sgc/page.tsx:148`, `inicializarPanelSgc`) y luego siete consultas, tres de las cuales recalculan la cobertura (ver B-6).
- **C-14. Sin pruebas de interfaz para el expediente.** Solo `fechas`, `notas` y `mensajes` tienen pruebas; `enlacePendiente` y la selección de acción principal no.
- **C-15. Una etapa sin documentos aplicables muestra «0/0» con la barra al 100 %** (`ExpedienteGuiado.tsx`, `pct = total === 0 ? 100 : …`).

---

## Ola D — Refactor por dominio (8.0)

### Lo comprobado

| Paso | Estado | Evidencia |
|---|---|---|
| D1.1 partir `client.ts` | Hecho | barril de 10 líneas; 8 módulos por dominio y `mappers.ts` |
| D1.2 partir `sgc/index.ts` | Hecho | barril de 17 líneas; 16 módulos que siguen `convex/sgc/` |
| D1.3 dividir `sgc/actions.ts` | Hecho | `_acciones/` con 7 archivos y `comunes.ts` sin `'use server'` |
| D1.4 hook compartido | Hecho | `formulario-pt.ts`, `useFormularioPT.ts`, `TablasCapturaPT.tsx` |

### Puntos fuertes

- **Refactor mecánico y disciplinado.** Un commit por paso, exports públicos conservados, y `tsc`, lint y pruebas en verde.
- **Buena decisión en D1.3**: las utilidades quedaron sin `'use server'` para no exponerlas como acciones.
- **La captura PT pasó de dos archivos de ~1000 líneas a uno de 381 y otro de 417**, con la tabla y el hook compartidos.
- **`service.ts` se borró** (E1.5) tras quedar sin usos, como anotaban A1 y D1.

### Hallazgos

**Importante**

- **D-1. El barril `@/server/rondas` mezcla constantes puras con clientes de servidor, y nada impide importarlo desde el cliente.**
  - Dónde: `src/server/rondas/index.ts:1-9`; el caso que falló está en el historial de `useFormularioPT.ts`.
  - Qué pasó: el hook de D1.4 importaba el valor `CONTAMINANTES` desde el barril en un componente de cliente. Cuando F añadió un módulo `server-only`, toda la aplicación devolvió 500; se corrigió puntualmente en `4e0bcd7`.
  - Qué falta: no hay regla de lint ni `import 'server-only'` en los módulos de cliente Convex, así que el mismo error puede repetirse en cualquier componente `'use client'` (hoy 6 importan tipos del barril).
  - Corrección: regla `no-restricted-imports` que solo permita `import type` de `@/server/*` en archivos de cliente, o mover constantes y tipos a `src/lib/rondas/`.
- **D-2. El código extraído no ganó pruebas.**
  - Dónde: `formulario-pt.ts` y `useFormularioPT.ts` no tienen archivo de prueba.
  - Qué pasa: D1.4 unificó dos implementaciones que divergían en un detalle (lo dice `D1.md`) y la verificación en navegador quedó pendiente en el propio reporte. Es la zona con más riesgo de datos y la que menos red tiene.
  - Corrección: las pruebas de A-4.

**Menor**

- **D-3. Los dos formularios siguen duplicando buena parte del marcado.** `diff FormularioRonda.tsx FormularioReferencia.tsx` da 302 líneas distintas sobre unas 400; cabecera, tarjetas y sección CSV se repiten con variaciones. Corrección: un componente de sección CSV parametrizado.
- **D-4. Dos estilos de llamada a Convex conviven.** `src/server/rondas/*` usa `authedQuery`/`authedMutation`; `src/server/sgc/*` pide el token a mano en cada función (por ejemplo `hitos.ts:21`, `exports-autollenado.ts:41`).
- **D-5. Queda el duplicado de `referencia-csv.ts`** (A-6), dentro de la zona de D1.
- **D-6. `src/lib/rondas/estado-visible.ts:7-8` importa de `src/server` por ruta relativa** para esquivar el alias en las pruebas; es la misma mezcla de capas que D-1.
- **D-7. Quedan archivos grandes fuera del reparto**: `DriveDocumentalSgc.tsx` (504 líneas) y `src/server/rondas/fichas.ts` (506). No estaban en el alcance literal de D1, pero son los siguientes candidatos.

---

## Ola E — Coherencia, sistema de diseño y pulido (7.8)

### Lo comprobado

| Paso | Estado | Evidencia |
|---|---|---|
| E1.1 estado de ronda único | Hecho | `src/lib/rondas/estado-visible.ts` con 6 pruebas |
| E1.2 directorio maestro y correo duplicado | Hecho | corregido en la consulta (`convex/rondas/reads.ts`), con prueba |
| E1.3 avisos y tarjetas como enlaces | Hecho | `SgcResumenView.tsx`, avisos con `href` |
| E1.4 detalle, participantes, resultados | Hecho | zona de peligro, `ActionsMenu`, términos en español |
| E2.1 componentes | Hecho con un defecto | `SubmitButton`, `ConfirmDialog`, `Toast`, `FileInput`; ver E-1 |
| E2.2 contraste AA | Hecho en los tokens pedidos | quedan usos de `--pt-primary` como texto (C-4) |
| E2.3 colores fijos → tokens | Hecho | conteo medido: 0 usos (la meta era la mitad) |
| E2.4 íconos, tildes, metadata, 44 px, páginas de estado | Hecho con restos | ver E-2, E-3, E-4 |

Conteos medidos en `src/`: 0 colores Tailwind fijos, 0 `window.confirm`, 0 `type="file"` nativos fuera de `FileInput` y `SubidaArchivo`, 0 páginas sin `metadata`.

### Puntos fuertes

- **E2.3 superó la meta con holgura** y dejó tokens semánticos (`-strong`, `-soft`, `-border`) coherentes.
- **`ConfirmDialog` está bien hecho.** `<dialog>` nativo, foco inicial en «Cancelar», Escape y clic fuera cancelan, y versión imperativa `useConfirm`.
- **E1.2 corrigió la causa en la consulta**, como pedía el plan, y añadió la prueba.
- **Los reportes de E son los más fieles.** Incluyen la tabla de contraste, el conteo de colores y hasta el incidente de cierre de sesión durante la prueba.
- **E2.11 detectó y corrigió** que `2.75rem` no eran 44 px en móvil.

### Hallazgos

**Importante**

- **E-1. El aviso emergente de éxito solo aparece la primera vez en cada página.**
  - Dónde: `src/components/ui/Toast.tsx:20` (`useState(true)`) y `:30-31` (efecto que depende solo de `param`).
  - Qué pasa: al cerrarse a los 6 s, `visible` queda en falso. La siguiente acción redirige a la misma ruta con otro `?success=`; React conserva la instancia (la clave del segmento no incluye los parámetros de búsqueda) y el aviso no vuelve a mostrarse. Si el segundo mensaje llega antes de 6 s, se oculta con el temporizador del primero.
  - Cómo verificar: en el expediente SGC, marcar un documento «aplica», esperar 7 s y marcar otro; el segundo aviso no aparece. Verificado por lectura, no ejecutado.
  - Efecto: como E2.1 pasó todos los mensajes de éxito a este componente, la mayoría de las acciones repetidas quedan sin confirmación visible.
  - Corrección: `key={message}` en `Alert`, o reiniciar `visible` y el temporizador cuando cambie `message`.
- **E-2. «combinaciónes» sigue en pantalla.**
  - Dónde: `src/app/(protected)/ronda/[codigo]/TablasCapturaPT.tsx:55` (`combinación{… ? 'es' : ''}`).
  - Qué pasa: el diagnóstico 3.5 lo citaba de forma expresa y E2.4 declara las tildes corregidas.
  - Corrección: `{n === 1 ? 'combinación' : 'combinaciones'}`.
- **E-3. Quedan áreas táctiles por debajo de 44 px que el reporte da por cerradas.**
  - Dónde: cabecera del coordinador (C-10, 36 px) y filtros del mapa SGC a 32 px (`dashboard/sgc/mapa/MapaSgcFrame.tsx:81-103`, `ArbolSgc.tsx:84`, `h-8`).
  - Corrección: `min-h-[44px]` en esos controles.

**Menor**

- **E-4. Mensajes de éxito y error sin tilde.** Por ejemplo «Publicacion creada.» (`_acciones/participante.ts:28`), «Revision F-PSEA-13 guardada.» (`_acciones/registros.ts:74`), «Accion no soportada.» (`_acciones/expediente.ts:67`).
- **E-5. `etiquetaVisible` es una corrección al mostrar, no en el origen.** `src/lib/sgc/etiquetas.ts` reescribe por lista de palabras y por terminación; convierte «publica» en «pública» aunque sea verbo, y se aplica también a texto escrito por el usuario (nombres de hitos, `HitosRonda.tsx:71`). El reporte A3 ya proponía un campo `etiqueta` en el catálogo.
- **E-6. El aviso emergente no se puede pausar** (6 s fijos, sin detenerse al pasar el cursor o recibir foco).
- **E-7. `FileInput` depende de que quien lo usa pase un nombre accesible.** La etiqueta visible está en `aria-hidden` (`FileInput.tsx:49`), así que sin `aria-label` el campo queda sin nombre.
- **E-8. `scripts/codemod-colores-tokens.py` sigue en el repositorio**; el reporte E2.3 decía que podía borrarse tras aplicarlo.
- **E-9. La página de F-PSEA-19 no recibió `SubmitButton`** (C-7), pese a los «57 botones» migrados.
- **E-10. Sin pruebas de los componentes nuevos** (`ConfirmDialog`, `Toast`, `FileInput`, `ActionsMenu`); E-1 habría salido con una prueba de re-render.

---

## Fidelidad de los reportes de avance

- **En general son fiables.** Los archivos, conteos y commits que citan existen y coinciden con el código.
- **Desviaciones comprobadas:**
  - `A1.md` da por cerrado A1.1 con `client.ts` en ~1280 líneas frente al criterio de menos de 1100 (A-5).
  - No existe `A4.md` (A-7).
  - `C1.md` describe el defecto de `NEXT_REDIRECT` como corregido, pero quedó en 19 acciones (C-1).
  - `C2.md` deja C2.6 bloqueado y `POST-E.md` no lo retoma (C-5).
  - `E2.md` declara 44 px y tildes cerrados con las excepciones de E-2, E-3 y E-4.
- **Varios reportes repiten «no verificado en navegador»** (D1, parte de C1). `POST-E.md` cubre solo cuatro comprobaciones manuales del expediente.

---

## Qué haría falta para un 9 o más

Por orden de prioridad:

1. **Corregir C-1**: `unstable_rethrow` en los 19 `catch` de `_acciones/` y una prueba que impida la recaída. Es lo que más nota resta en C.
2. **Corregir las dos regresiones de F**: B-1 (`informeArchivoId` en `convex/sgc/expediente.ts:58`) y C-2 (`pdfArchivoId` en `f-psea-19/page.tsx:117` y `:134`), cada una con prueba.
3. **Corregir E-1**: reiniciar el aviso emergente cuando cambia el mensaje.
4. **Unificar la regla de la decisión 19** en avance, checklist de cierre y EVID-COM (B-2), y hacer que los bloqueantes lleguen con su destino (C-3).
5. **Blindar la captura PT**: guardar al salir y aviso `beforeunload` (A-1), versión por celda (A-2), y pruebas de `formulario-pt.ts` y del hook (A-4, D-2).
6. **Poner una barrera entre cliente y servidor** (D-1): regla de lint o mover constantes y tipos a `src/lib`.
7. **Cerrar C2.6**: capturas a 390 y 1440 px de las 15 pantallas y ajustes de lo que desborde (C-5).
8. **Completar el recorrido guiado**: «Marcar diligenciado» en la acción principal (C-6), paso de invitaciones real (B-3) y F-05 condicionado a «datos listos» (B-4).
9. **Accesibilidad y pulido pendientes**: texto dorado (C-4), áreas táctiles de la cabecera y del mapa (C-10, E-3), «combinaciones» (E-2), `aria-invalid` por campo (A-8), página de F-PSEA-19 (C-7), neutralizar fórmulas en CSV (B-5).
10. **Limpieza**: duplicado de `referencia-csv.ts` (A-6), tildes en mensajes y CSV (B-8, E-4), borrar el codemod (E-8), escribir `A4.md` (A-7).

Con los puntos 1 a 5 resueltos, C y E subirían a la franja de 8,5 y B a 8,5–9; con 6 a 8, las cinco olas quedarían en 9 o cerca.

# Evaluación pre-cierre — Ronda 1 — Gemini 4 Neon

| Ola | Nota (1-10) |
|-----|-------------|
| A | 7.8 |
| B | 6.5 |
| C | 6.8 |
| D | 8.3 |
| E | 7.6 |
| **Global (media)** | 7.40 |

**Alcance y verificaciones ejecutadas (solo lectura, `HEAD` en `4e0bcd7`):**
- Plan base: `_workspace/plans/plan_implementacion_diagnostico.md`, contraste con `DIAGNOSTICO.md` y reportes de `_workspace/progreso/`.
- `pnpm test`: 36 archivos de prueba, **189 tests aprobados**, 0 fallos.
- `pnpm lint`: salida 0 (0 errores, 0 advertencias).
- `npx tsc --noEmit`: salida 0.
- `pnpm sgc:validate-documents`: salida 0 (`F-PSEA-19`, `F-PSEA-20`, `F-PSEA-21` válidos).
- La Ola F queda fuera de evaluación; únicamente se registran las regresiones que introdujo sobre entregables de las Olas A–E.

---

## Ola A — Correcciones técnicas de base (A1–A4) · Nota: 7.8

### Resumen de lo revisado
- **A1 (infraestructura Convex y mapeadores):** `src/server/convex.ts`, `src/server/rondas/mappers.ts`, `src/server/rondas/*.ts`, `src/server/sgc/*.ts`, `_workspace/progreso/A1.md`.
- **A2 (captura PT con `DecimalInput`, CSV y validaciones):** `src/lib/decimal.ts`, `src/lib/decimal.test.ts`, `src/components/ui/DecimalInput.tsx`, `src/app/(protected)/ronda/[codigo]/formulario-pt.ts`, `useFormularioPT.ts`, `TablasCapturaPT.tsx`, `FormularioRonda.tsx`, `FormularioReferencia.tsx`.
- **A3 (catálogo SGC único):** `convex/_lib/sgc/catalog.ts`, `src/server/sgc/catalog.ts`, `convex/_lib/sgc/catalog-integrity.test.ts`.
- **A4 (códigos de participante y réplica definitivos):** `convex/rondas/codes.ts`, `convex/rondas/mutations.ts`, `convex/agent/mutations.ts`, `convex/pt/index.ts`, `convex/migrations.ts`, `convex/replicate-codes.test.ts`, `src/app/(protected)/dashboard/rondas/[id]/configuracion-pt/page.tsx`.

### Puntos fuertes
- **A3 impecable:** `src/server/sgc/catalog.ts` quedó reducido a un re-export de 2 líneas de `convex/_lib/sgc/catalog.ts`, eliminando por completo la duplicación y reemplazando el test de paridad por `convex/_lib/sgc/catalog-integrity.test.ts`. Las tildes se agregaron solo en `etapa.nombre` sin alterar `key` ni `carpeta`.
- **A4 sólido:** `convex/rondas/codes.ts` genera códigos determinísticos y ordenados sin sufijos provisionales (`P01`, `P02`, `R01`, etc.); `convex/migrations.ts` (`backfillReplicateCodes`) es idempotente y soporta `dryRun`; `convex/replicate-codes.test.ts` cubre colisiones, réplicas y backfill; la vista de `configuracion-pt/page.tsx:121-130` muestra los códigos asignados.
- **A2 bien encaminado:** `src/lib/decimal.ts` maneja coma/punto, rechaza separadores de miles ambiguos y está bien probado en `decimal.test.ts`; no quedan `<input type="number">` en captura PT; las advertencias estadísticas (`statsWarnings`) no bloquean el envío y la carga CSV subió antes de las tablas en `FormularioReferencia.tsx`.

### Hallazgos

#### Importantes
1. **`isCellComplete` ignora errores en `d2`/`d3` y `TablasCapturaPT` oculta errores de guardado o estado pendiente con un `✓` verde**
   - **Ubicación:** `src/app/(protected)/ronda/[codigo]/formulario-pt.ts:77-94` y `src/app/(protected)/ronda/[codigo]/TablasCapturaPT.tsx:31-37,180-189`.
   - **Qué falla:** `isCellComplete(data)` valida `d1`, `meanValue`, `sdValue`, `ux`, `k` y `uxExp`, pero **no** valida que `d2` ni `d3` (cuando no están vacíos) sean números válidos (`parseDecimal(data.d2) !== null`). Además, en `TablasCapturaPT.tsx:180-189`, la columna `OK` renderiza `✓` verde en cuanto `complete` es `true` **antes** de verificar `issue` o `<StatusIcon status={status} />`. Consecuencias: (a) una fila con `d2 = "abc"` o `d2 = "1.234,5"` muestra `✓` verde y cuenta como completa en `contaminanteComplete` (`TablasCapturaPT.tsx:31-37`) y `completedCells` (`useFormularioPT.ts:88`); (b) tras completar una fila, ediciones posteriores en curso (`saving`), pendientes (`dirty`) o con error de servidor (`saveErrors[key]`) nunca se reflejan en la columna `OK`.
   - **Cómo verificar:** Ingresar valores válidos en `d1`, `Media`, `DE`, `u(x)`, `k`, `U(x)` y escribir `"1.234,5"` en `d2`; `getCellIssue` detecta el problema, pero `isCellComplete` devuelve `true` y la celda muestra `✓`.
   - **Cambio concreto:** Hacer que `isCellComplete(data)` retorne `getCellIssue(data) === null` (o exigir validez de `d2`/`d3` si no están vacíos) y cambiar la prioridad visual en `TablasCapturaPT.tsx:180-189` a: `status === 'error'` → `status === 'saving'` → `issue` → `status === 'dirty'` → `complete ? ✓ : <StatusIcon />`.

2. **`firstPendingField` omite campos con valores negativos (`< 0`) al saltar a la primera celda pendiente**
   - **Ubicación:** `src/app/(protected)/ronda/[codigo]/formulario-pt.ts:62-75`.
   - **Qué falla:** `firstPendingField` solo comprueba `!isValidNumberInput(value)`. Como `isValidNumberInput('-1')` devuelve `true`, si el usuario ingresa un valor negativo en `sdValue`, `ux`, `k` o `uxExp` (rechazados por `getCellIssue`), la función salta esos campos y devuelve `'d1'` por defecto en vez de enfocar el campo con error.
   - **Cómo verificar:** Dejar todos los campos válidos salvo `sdValue = "-0.5"` y llamar `firstPendingField(data)` (o pulsar el botón de celda pendiente en el banner): devuelve `'d1'` en lugar de `'sdValue'`.
   - **Cambio concreto:** Validar las mismas reglas de signo que `getCellIssue` dentro de `firstPendingField` (incluida la validación de `d2`/`d3` no vacíos).

3. **Los 16 módulos de `src/server/sgc/*.ts` no adoptaron `authedQuery`/`authedMutation` de `src/server/convex.ts`**
   - **Ubicación:** `src/server/convex.ts:18-30` vs. `src/server/sgc/acta.ts:2-40`, `drive.ts:2-196`, `maestro.ts:2-271`, `instrumentos.ts:2-98`, `exports-autollenado.ts:1,40-53` y resto de módulos en `src/server/sgc/*.ts`.
   - **Qué falla:** El objetivo de A1.1 era eliminar la repetición de `getConvexToken` + `fetchQuery`/`fetchMutation` en toda la capa `src/server/`. Solo `src/server/rondas/*.ts` usa los helpers; todos los módulos de `src/server/sgc/*.ts` siguen importando `fetchQuery`/`fetchMutation` de `convex/nextjs` y repitiendo `const token = await getConvexToken('operar el SGC')` en decenas de funciones.
   - **Cómo verificar:** Ejecutar `rg "fetchQuery|fetchMutation" src/server/sgc/`.
   - **Cambio concreto:** Migrar los módulos de `src/server/sgc/*.ts` a `authedQuery`/`authedMutation` de `src/server/convex.ts`.

#### Menores
4. **`aria-invalid` se marca en los 8 inputs de la fila ante cualquier error de un solo campo:** `src/app/(protected)/ronda/[codigo]/TablasCapturaPT.tsx:114-175` pasa `aria-invalid={hasError || undefined}` a todos los `DecimalInput` de la fila en vez de calcular validez por campo.
5. **Sin protección contra doble clic en «Enviar informe final PT»:** `src/app/(protected)/ronda/[codigo]/useFormularioPT.ts:294-314` y `TablasCapturaPT.tsx:222` no mantienen un estado `submitting`, por lo que dos clics rápidos disparan `enviarInformeFinalAction` dos veces.
6. **Trazabilidad incompleta en reportes de progreso y detalle menor de ortografía:** No existe `_workspace/progreso/A4.md` (obligatorio según §0.1 del plan); `_workspace/progreso/A1.md` omite el paso `A1.3` (commit `f70a33c`, y `client.ts` quedó en 1212 líneas hasta Ola D frente al criterio `< 1100`); `src/server/convex.ts:13` escribe `sesion` sin tilde.

---

## Ola B — SGC: modelo de datos, reglas y auto-llenado (B1–B2) · Nota: 6.5

### Resumen de lo revisado
- **B1 (catálogo enriquecido, avance, Drive y pasos previos):** `convex/_lib/sgc/catalog.ts`, `convex/_lib/sgc/expediente.ts`, `convex/_lib/sgc/expediente.test.ts`, `convex/sgc/expediente.ts`, `convex/sgc/drive.ts`, `convex/sgc/shared.ts`, `convex/sgc/panel.ts`, `src/server/sgc/cierre.ts`, `src/server/sgc/drive-google.ts`, `convex/sgc-expediente.test.ts`.
- **B2 (auto-llenado `F-PSEA-03`/`04`/`05` y exportaciones CSV `F-PSEA-01`/`02`/`04`):** `convex/sgc/autollenado.ts`, `convex/sgc-autollenado.test.ts`, `src/server/sgc/exports-autollenado.ts`, `src/server/sgc/exports-autollenado.test.ts`.

### Puntos fuertes
- El catálogo en `convex/_lib/sgc/catalog.ts` incorpora limpiamente `orden`, `ordenLogico`, `responsable` (`coordinador` / `participante` / `automatico`) y `obligatoriedad` (`obligatorio` / `si_aplica`).
- `enriquecerRecursoConCatalogo` (`convex/_lib/sgc/expediente.ts:35-55`) garantiza que `critico` y `bloqueaCierre` se lean del catálogo vigente y no de copias viejas en base de datos; `actualizarExpediente` y `compararExpedienteConCatalogo` son idempotentes y están bien cubiertos por `convex/sgc-expediente.test.ts`.
- `calcularEstadoDriveRonda` y `getEstadoDriveRondaSgc` separan correctamente conexión OAuth de Drive frente a carpeta creada de la ronda.
- `calcularPasosPrevios` reutiliza `getNivelesPTDescuadres` para validar configuración PT antes del expediente.
- Los CSV de `F-PSEA-01`, `F-PSEA-02` y `F-PSEA-04` (aprobados como CSV en Decisión 20, `c567b47`) escapan fórmulas/comas y tienen buena cobertura en `exports-autollenado.test.ts`.

### Hallazgos

#### Bloqueantes
1. **Regresión de Ola F: `informePublicado` ignora `informeArchivoId`, rompiendo `EVID-ENVIO`**
   - **Ubicación:** `convex/sgc/expediente.ts:58` (contrastado con `convex/pt/scores.ts:159,170,304`).
   - **Qué falla:** `collectEstadosNativosExpediente` calcula `informePublicado: evaluacion?.estado === 'publicada' && Boolean(evaluacion.informeStorageId)`. Desde la Ola F, los nuevos informes PT se guardan en Drive con `informeArchivoId` y `informeStorageId: null`. En consecuencia, `EVID-ENVIO` jamás pasa a `completo` en `getAvanceExpediente` ni en `getSiguientePaso`.
   - **Cómo verificar:** Publicar un informe PT cuya evaluación tenga `estado: 'publicada'`, `informeStorageId: null`, `informeArchivoId: <id>` y consultar `getAvanceExpediente`: `EVID-ENVIO` permanece en `pendiente`.
   - **Cambio concreto:** Cambiar `convex/sgc/expediente.ts:58` a `Boolean(evaluacion.informeStorageId || evaluacion.informeArchivoId)` y añadir un caso en `convex/sgc-expediente.test.ts`.

2. **Contradicción de fondo entre el motor de avance (`getAvanceExpediente`) y las compuertas reales de cierre (`collectDriveCierreCalidad` y `collectChecklistFaltantes`)**
   - **Ubicación:** `convex/sgc/shared.ts:435-441,474-505`, `convex/sgc/panel.ts:69-70,86-88`, `convex/sgc/expediente.ts:59`, `src/server/sgc/cierre.ts:106-114`.
   - **Qué falla:** Hay dos fuentes de verdad incompatibles para saber si una ronda puede cerrar:
     - En `collectDriveCierreCalidad` (`shared.ts:474-487`), `nativoCompleto` se deriva solo de `recurso.estado === 'diligenciado'` (en lugar de los estados nativos/automáticos reales), y además documentos automáticos sin `formatoRelacionado` en el mapa nativo (`F-PSEA-04`, `EVID-COM`, `EVID-ENVIO`, `EVID-CIERRE`) quedan con `esNativo = false` en `evaluateDriveCierreCalidad` (`cierre.ts:106-114`), bloqueando el cierre con `falta enlace editable` a menos que el coordinador pegue enlaces manuales de Drive.
     - En `collectChecklistFaltantes` (`shared.ts:435-441`), `f05Ok` y `f05aOk` exigen `participantesReclamados >= participantesEsperados` y `fichasEnviadas >= participantesEsperados` (salvo justificación manual). Esto contradice directamente la Decisión 19 («cupos sin reclamar = no participó») que B2.2 sí aplicó en `F-PSEA-03`.
   - **Cómo verificar:** Crear una ronda con 3 cupos esperados, 2 participantes reclamados con fichas completas y documentos automáticos sin `webUrl` en Drive; `getAvanceExpediente` marca `F-PSEA-03` y `F-PSEA-04` completos, pero `transitionRondaToDocumentacionPendiente` y `transitionRondaToCerrada` rechazan la transición.
   - **Cambio concreto:** Unificar la fuente de verdad de cierre sobre `calcularAvanceExpediente` (o pasar los estados nativos/automáticos reales y el `responsable` a `evaluateDriveCierreCalidad`), eximir de `webUrl` a documentos `automatico` ya cumplidos y alinear `f05Ok`/`f05aOk` con Decisión 19 (reclamados > 0 y fichas de todos los reclamados).

#### Importantes
3. **Inconsistencias internas en `evaluarDocumento` y desconexión de `F-PSEA-05` respecto al expediente**
   - **Ubicación:** `convex/_lib/sgc/expediente.ts:266-285` y `convex/sgc/autollenado.ts:206-219,302-308`.
   - **Qué falla:**
     - `EVID-COM` (`expediente.ts:281-285`) exige `nativos.participantesReclamados >= nativos.participantesEsperados`, contradiciendo también la Decisión 19: cualquier cupo sin reclamar deja `EVID-COM` bloqueado para siempre.
     - Cuando `F-PSEA-03` está incompleto (`expediente.ts:266-270`), su `motivo` muestra `nativos.fichasEnviadas / nativos.participantesEsperados` en vez de comparar contra `participantesReclamados`.
     - `collectAutomaticos` (`autollenado.ts:302-308`) descarta la cadena `motivo` y solo devuelve booleanos; por eso, si `F-PSEA-03` se completa con 0 equipos declarados, `F-PSEA-04` (`expediente.ts:272-277`) muestra el mensaje engañoso `'Se genera al completar F-PSEA-03.'`.
     - `F-PSEA-05` se calcula en `calcularEstadoAutomatico` (`autollenado.ts:206-219`) y se expone vía `estadoAutomaticoSgc`, pero no tiene **ningún** consumidor en `convex/sgc/expediente.ts` ni en `src/app/` (código huérfano de facto).
   - **Cómo verificar:** Buscar usos de `getEstadoAutomatico` / `estadoAutomaticoSgc` en `src/app/` (0 resultados) e inspeccionar `evaluarDocumento` en `expediente.ts:266-285`.
   - **Cambio concreto:** Alinear `EVID-COM` y el `motivo` de `F-PSEA-03` con `participantesReclamados`, propagar el `motivo` real de `collectAutomaticos` a `F-PSEA-04` y conectar el estado automático de `F-PSEA-05` al expediente guiado.

#### Menores
4. **Encabezados CSV sin tildes:** `src/server/sgc/exports-autollenado.ts:27,35` emite encabezados como `Codigo`, `Numero de serie`, `Metodo EPA`, `Ultima calibracion` sin tildes pese al criterio de español correcto del plan.

---

## Ola C — Flujo guiado SGC y rediseño de navegación (C1–C2) · Nota: 6.8

### Resumen de lo revisado
- **C1 (expediente guiado SGC):** `src/app/(protected)/dashboard/rondas/[id]/sgc/page.tsx`, `AvisoSincronizacion.tsx`, `SiguientePasoBar.tsx`, `ExpedienteGuiado.tsx`, `AccionPrincipal.tsx`, `HitosRonda.tsx`, `DriveDocumentalSgc.tsx`, `SgcRegistroDiligenciable.tsx`, `notas.ts`, `f-psea-06/page.tsx`, `f-psea-19/page.tsx`, `f-psea-21/page.tsx`, `exportar/[codigo]/route.ts`, `docs/sgc/instructivos/I-PSEA-03.md`.
- **C2 (navegación, cabecera única, dashboard participante, responsive):** `src/components/SidebarNav.tsx`, `src/components/ParticipantTopNav.tsx`, `src/app/(protected)/layout.tsx`, `src/app/(protected)/mi-dashboard/page.tsx`, `src/app/(protected)/inicio/page.tsx`, `src/app/globals.css`, `docs/screenshots/diagnostico/despues/`.

### Puntos fuertes
- El rediseño del expediente guiado en C1 aporta un salto enorme respecto al estado inicial: `SiguientePasoBar`, `AvisoSincronizacion`, agrupación por etapas en `ExpedienteGuiado`, acciones primarias por fila en `AccionPrincipal`, vista dedicada para `F-PSEA-06` con formato `dd/mm/aaaa` y botón `Finalizar registro`, `F-PSEA-19` en pasos con bloqueo hasta `INICIO_RONDA`, exportación directa vía `exportar/[codigo]/route.ts` y documentación §7A en `I-PSEA-03.md`.
- En C2, `SidebarNav.tsx` consolida la navegación administrativa en un único encabezado con `MobileNav` en móvil y `pt_app` relegado a enlace secundario; `ParticipantTopNav.tsx` agrega «Cerrar sesión» y `aria-current="page"` dinámico; `mi-dashboard/page.tsx` prioriza «Mis rondas asignadas» antes del resumen de desempeño.

### Hallazgos

#### Bloqueantes
1. **Regresión de Ola F: `f-psea-19/page.tsx` y `f-psea-21/page.tsx` solo comprueban `*StorageId` e ignoran `*ArchivoId`**
   - **Ubicación:** `src/app/(protected)/dashboard/rondas/[id]/sgc/f-psea-19/page.tsx:117,134` y `src/app/(protected)/dashboard/rondas/[id]/sgc/f-psea-21/page.tsx:52-53` (contrastado con `convex/sgc/actaInicio.ts:225,251` y `convex/sgc/instrumentosRonda.ts:373,376`).
   - **Qué falla:** Al subir el PDF firmado de `F-PSEA-19` con almacenamiento Drive, `actaInicio.ts:225` guarda `pdfStorageId: null` y `pdfArchivoId: <id>`. Sin embargo, `f-psea-19/page.tsx:117,134` evalúa únicamente `acta.pdfStorageId`: la interfaz queda atrapada en «Diligenciada / por subir» y mantiene deshabilitado el botón «Publicar PDF firmado». Exactamente lo mismo ocurre en `f-psea-21/page.tsx:52-53` (`hasPdf` y `hasXlsx` ignoran `relacion.pdfArchivoId` y `relacion.xlsxArchivoId`).
   - **Cómo verificar:** Subir el PDF firmado en F-PSEA-19 (o generar PDF/XLSX en F-PSEA-21) usando almacenamiento Drive y recargar la página.
   - **Cambio concreto:** Sustituir las comprobaciones por `Boolean(acta.pdfStorageId || acta.pdfArchivoId)` en `f-psea-19/page.tsx:117,134` y `Boolean((relacion.pdfStorageId || relacion.pdfArchivoId) && relacion.pdfRevision === relacion.revision)` (y análogo para `xlsx`) en `f-psea-21/page.tsx:52-53`.

#### Importantes
2. **`nombrarUsuarios` sigue exponiendo URLs de WorkOS (`tokenIdentifier`) en el expediente SGC**
   - **Ubicación:** `src/app/(protected)/dashboard/rondas/[id]/sgc/notas.ts:12-18`.
   - **Qué falla:** `DIAGNOSTICO.md` §2.4 (9) documentó textos como `Actualizado por https://api.workos.com/user_management/client_01KP…`. La expresión `ID_WORKOS_RE = /user_[A-Za-z0-9]{10,}/g` solo reemplaza la subcadena `user_...`, dejando intacto el prefijo `https://api.workos.com/user_management/client_...|` cuando `updatedBy` guarda un `tokenIdentifier` completo.
   - **Cómo verificar:** Pasar `'Actualizado por https://api.workos.com/user_management/client_01KABC|user_01KXYZ123456'` a `nombrarUsuarios` en `notas.ts`.
   - **Cambio concreto:** Ampliar la expresión regular para capturar el formato completo `(?:https?:\/\/[^\s|]+\|)?user_[A-Za-z0-9]{10,}` (y añadir prueba unitaria para `notas.ts`).

3. **`AccionPrincipal` muestra «Crear en Drive» / «Registrar enlace» para documentos automáticos ya completos**
   - **Ubicación:** `src/app/(protected)/dashboard/rondas/[id]/sgc/AccionPrincipal.tsx:97-135`.
   - **Qué falla:** La guarda en línea 97 solo corta cuando `item.responsable === 'automatico' && item.estado !== 'completo'`. Cuando `F-PSEA-04`, `EVID-COM` o `EVID-ENVIO` pasan a `completo` sin `recurso.webUrl`, el flujo cae al bloque `!recurso.webUrl` y muestra como acción principal «Crear en Drive» o «Registrar enlace», contradiciendo el principio de C1.3 de no pedir enlaces manuales para documentos automáticos.
   - **Cómo verificar:** Abrir el expediente SGC de una ronda donde `EVID-COM` o `F-PSEA-04` esté `completo` y sin `webUrl`: la fila ofrece botón primario de Drive.
   - **Cambio concreto:** Manejar explícitamente `item.responsable === 'automatico' && item.estado === 'completo'` mostrando el enlace de descarga (`exportar`) si existe exportación automática o el estado `Cumplido` sin CTA de Drive.

4. **Violaciones de contraste WCAG AA (1.71:1) introducidas en componentes de C1**
   - **Ubicación:** `src/app/(protected)/dashboard/rondas/[id]/sgc/SiguientePasoBar.tsx:38` y `ExpedienteGuiado.tsx:86,149`.
   - **Qué falla:** Se usa `text-[var(--pt-primary)]` (`#FDB913`, amarillo institucional) sobre `bg-white` (`#FFFFFF`), lo cual produce un contraste de **1.71:1** (el mínimo AA para texto normal es 4.5:1).
   - **Cómo verificar:** Inspeccionar el título de etapa en `SiguientePasoBar.tsx:38` y el botón «Más opciones» en `ExpedienteGuiado.tsx:149`.
   - **Cambio concreto:** Reemplazar por `text-[var(--brand-accent-text)]` (o `text-warning-strong`) sobre fondo claro.

5. **Desbordamiento horizontal potencial a 390 px y evidencia visual C2.6 incompleta**
   - **Ubicación:** `src/app/globals.css:458` (`.tab-nav`), `src/app/globals.css:805` (`.sgc-panel-head`), `src/app/(protected)/dashboard/rondas/[id]/sgc/f-psea-21/page.tsx:31` (`max-w-6xl`), y `docs/screenshots/diagnostico/despues/`.
   - **Qué falla:** `.tab-nav` usa `display: flex` sin `flex-wrap: wrap` ni `overflow-x: auto` (las pestañas de detalle de ronda desbordan a 390 px), `.sgc-panel-head` tampoco envuelve en móvil y `f-psea-21/page.tsx:31` conserva `max-w-6xl` frente al estándar `max-w-7xl` de C2.2. Además, `docs/screenshots/diagnostico/despues/` contiene únicamente 3 capturas del dashboard, lejos de la verificación de las 17 pantallas en 390 px y 1440 px comprometida en C2.6.
   - **Cómo verificar:** Revisar `globals.css:458,805` y listar `docs/screenshots/diagnostico/despues/`.
   - **Cambio concreto:** Añadir `flex-wrap: wrap` (o `overflow-x: auto`) en `.tab-nav` y `flex-wrap: wrap` en `.sgc-panel-head`, unificar `max-w-7xl` en `f-psea-21/page.tsx` y completar las capturas de verificación en 390 px / 1440 px.

6. **Doble cabecera con dos logos UNAL en las pantallas de captura de participante (`/ronda/[codigo]`)**
   - **Ubicación:** `src/app/(protected)/layout.tsx:20` + `src/app/(protected)/ronda/[codigo]/FormularioRonda.tsx:101-118` y `FormularioReferencia.tsx:125-143`.
   - **Qué falla:** `(protected)/layout.tsx:20` ya renderiza `<ParticipantTopNav>` (con logo UNAL y marca CALAIRE-APP), pero `FormularioRonda` y `FormularioReferencia` renderizan un segundo `<header className="header-bar">` con `<LogoUnal height={64} />` cuando `!adminTarget`, recreando la doble cabecera que C2.1 buscaba eliminar.
   - **Cómo verificar:** Abrir `/ronda/[codigo]` con sesión de participante o laboratorio de referencia.
   - **Cambio concreto:** Eliminar el segundo `<LogoUnal>` / `<header className="header-bar">` de ambos formularios cuando ya están envueltos por `ParticipantTopNav`, conservando únicamente el bloque de título e identificación de la ronda.

#### Menores
7. **Textos sin tildes y términos técnicos residuales en C1:** `SiguientePasoBar.tsx:22-27` no pasa `paso.nombre`, `paso.motivo` ni `documento.motivo` por `etiquetaVisible()` (se muestran `Configuracion PT`, `Codigos de participante y de replica`); `DriveDocumentalSgc.tsx:78-84,318,322` ordena carpetas/documentos alfabéticamente por `codigo` en vez de orden de proceso y línea 379 muestra `'Sin folderId registrado'`; `SgcRegistroDiligenciable.tsx:86-94` no enlaza `<label htmlFor>` con inputs y línea 144 dice `"Finalizar F-PSEA-13 y crear snapshot"`; `f-psea-21/page.tsx:37,40` imprime `"placeholders"` y el enum crudo `relacion.estado`.
8. **Detalles de accesibilidad y consistencia en C2 y barra de cierre:** `SidebarNav.tsx:122` fija el texto `Coordinador · Laboratorio CALAIRE` incluso para `staff`, `UserMenu` (`<details>`) y `MobileNav` no cierran con `Escape` ni clic fuera, y los controles de `SidebarNav.tsx:85,107,273` miden `h-9` (36 px); `src/app/(protected)/inicio/page.tsx:66` mantiene `pt_app ↗` en posición prominente; `CierreDocumentalBar` (`sgc/page.tsx:56-62`) muestra `"No se puede avanzar..."` incluso cuando la ronda está en `borrador` y no hay botón de transición.

---

## Ola D — Descomposición de archivos grandes (D1) · Nota: 8.3

### Resumen de lo revisado
- **D1.1:** `src/server/rondas/client.ts` (1212 → 10 líneas) dividido en 8 módulos de dominio (`rondas.ts`, `participantes.ts`, `equipos.ts`, `envios.ts`, `evaluaciones.ts`, `directorio.ts`, `configuracion.ts`, `referencia.ts`) + `mappers.ts`.
- **D1.2:** `src/server/sgc/index.ts` (1389 → 17 líneas) dividido en 16 módulos de dominio.
- **D1.3:** `src/app/(protected)/dashboard/rondas/[id]/sgc/actions.ts` (817 → 53 líneas) dividido en 7 archivos bajo `_acciones/` (`'use server'`) + `comunes.ts` sin `'use server'`.
- **D1.4:** `FormularioRonda.tsx` (379 líneas) y `FormularioReferencia.tsx` (415 líneas) compartiendo `formulario-pt.ts`, `useFormularioPT.ts` y `TablasCapturaPT.tsx`.

### Puntos fuertes
- Separación por dominio muy limpia y legible en las cuatro grandes áreas del plan, sin alterar firmas públicas de exportación ni romper el grafo de compilación (`tsc`, `lint` y los 189 tests en verde).
- La separación de `_acciones/comunes.ts` sin directiva `'use server'` evita exponer helpers internos como Server Actions.
- El commit `4e0bcd7` corrigió adecuadamente el import cliente del barrel `@/server/rondas` en `useFormularioPT.ts`; verificado que no quedan imports de valor desde cliente hacia `@/server/rondas` ni `@/server/sgc`.

### Hallazgos

#### Importantes
1. **El módulo puro recién extraído `formulario-pt.ts` no cuenta con pruebas unitarias**
   - **Ubicación:** `src/app/(protected)/ronda/[codigo]/formulario-pt.ts` (sin `formulario-pt.test.ts`).
   - **Qué falla:** Al extraer la lógica compartida de validación, cálculo de media/DE/u(x)/U(x), completitud y navegación de celdas pendientes desde ambos formularios, no se añadió cobertura unitaria. Justamente por esa ausencia pasaron desapercibidos los dos errores funcionales detectados en Ola A (`isCellComplete` con `d2`/`d3` inválidos y `firstPendingField` con valores negativos).
   - **Cómo verificar:** Listar `src/app/(protected)/ronda/[codigo]/` (no hay archivos `.test.ts`).
   - **Cambio concreto:** Crear `src/app/(protected)/ronda/[codigo]/formulario-pt.test.ts` cubriendo `getCellIssue`, `isCellComplete`, `firstPendingField`, `recalculateRow` y `computeStatsWarnings` (incluyendo casos borde de negativos, `d2`/`d3` inválidos y `kMode`).

#### Menores
2. **Duplicación residual de ~150 líneas de JSX y deriva funcional entre `FormularioRonda.tsx` y `FormularioReferencia.tsx`**
   - **Ubicación:** `src/app/(protected)/ronda/[codigo]/FormularioRonda.tsx:101-379` vs. `src/app/(protected)/ronda/[codigo]/FormularioReferencia.tsx:125-415`.
   - **Qué falla:** Ambos componentes siguen repitiendo las 4 tarjetas KPI, la barra de progreso, los avisos de estado y los bloques de previsualización/mensajes/advertencias/errores del CSV. Esa duplicación ya generó deriva: en `FormularioReferencia.tsx:314,321` faltan los textos de carga en «Previsualizar»/«Cargar datos», «Limpiar datos» comparte `importStatus === 'saving'` y no pide confirmación (a diferencia de las acciones destructivas equivalentes).
   - **Cambio concreto:** Extraer un subcomponente compartido `ResumenProgresoPT` / `BloqueImportacionCsv` o unificar los bloques comunes.
3. **Barrel redundante y pequeña brecha en re-exports de servidor:** `src/server/rondas/client.ts` (10 líneas) solo es importado por `src/server/rondas/index.ts` y puede eliminarse re-exportando desde `index.ts`; `src/server/sgc/exports-autollenado.ts` no está re-exportado en `src/server/sgc/index.ts`; y los 16 archivos divididos en `src/server/sgc/*.ts` mantuvieron el patrón repetitivo de `fetchQuery`/`fetchMutation` en lugar de aprovechar el refactor para migrar a `authedQuery`/`authedMutation`.

---

## Ola E — Pulido de pantallas, feedback y diseño visual (E1–E2) · Nota: 7.6

### Resumen de lo revisado
- **E1 (consistencia de estados, participantes globales, SGC resumen, detalle de ronda y resultados PT):** `src/lib/rondas/estado-visible.ts`, `convex/rondas/reads.ts`, `convex/participantes-global.test.ts`, `src/app/(protected)/dashboard/page.tsx`, `dashboard/participantes/page.tsx`, `dashboard/sgc/page.tsx`, `dashboard/rondas/[id]/page.tsx`, `dashboard/rondas/[id]/resultados/page.tsx`.
- **E2 (componentes UI, tokens/contraste AA, migración de colores, fuentes, metadatos, idioma y targets móviles):** `src/components/ui/SubmitButton.tsx`, `ConfirmDialog.tsx`, `Toast.tsx`, `FileInput.tsx`, `Alert.tsx`, `PaginaEstado.tsx`, `src/app/globals.css`, `src/app/layout.tsx`, `src/app/denied/page.tsx`, `src/app/not-found.tsx`, `src/app/page.tsx`, barrido de colores fijos Tailwind y `window.confirm` en `src/`.

### Puntos fuertes
- **E1 muy completo:** `getEstadoRondaVisible` y `resumirPanel` unifican estados y contadores entre dashboard, listado y detalle (eliminando el viejo `service.ts`); `listAllParticipantes` en `convex/rondas/reads.ts` corrige la agrupación real por correo cuando no hay fila en directorio y cuenta con pruebas en `convex/participantes-global.test.ts`; las tarjetas y KPIs de `/dashboard/sgc` son enlaces navegables (incluyendo `?version=sin`); el detalle de ronda incorpora zona de peligro y `ActionsMenu`; los resultados PT están en español con columna de participante fija.
- **Migración masiva de tokens lograda:** Los colores fijos de Tailwind en `src/` bajaron de **791 a 0** (verificado mediante búsqueda global); `window.confirm` quedó en **0** ocurrencias; no quedan `<input type="file">` crudos fuera de `FileInput`/`SubidaArchivo`; Geist reemplazó las fuentes Droid Sans rotas; 45 de 46 páginas definen `metadata`; `ConfirmDialog` usa `<dialog>` nativo con foco inicial en «Cancelar», cierre por `Escape` y restauración de foco.

### Hallazgos

#### Importantes
1. **Fallas severas de contraste WCAG AA (1.71:1) aún presentes en controles activos y enlaces**
   - **Ubicación:** `src/app/(protected)/ronda/[codigo]/FormularioRonda.tsx:353,361`, `FormularioReferencia.tsx:275,283`, `src/app/(protected)/dashboard/rondas/[id]/sgc/SiguientePasoBar.tsx:38` y `ExpedienteGuiado.tsx:149`.
   - **Qué falla:** Los botones activos del selector de modo `k` en ambos formularios PT aplican `bg-[var(--pt-primary)] text-white` (`#FFFFFF` sobre `#FDB913` = **1.71:1**), y en el expediente SGC hay texto `text-[var(--pt-primary)]` sobre fondo blanco (**1.71:1**).
   - **Cómo verificar:** Inspeccionar clases en las líneas citadas y contrastar `#FDB913` contra `#FFFFFF`.
   - **Cambio concreto:** Usar `text-[var(--brand-accent-ink)]` (oscuro) sobre `bg-[var(--pt-primary)]` en el selector `k`, y `text-[var(--brand-accent-text)]` en los textos sobre blanco del expediente SGC.

2. **Adopción incompleta de `SubmitButton` y `ConfirmDialog` en formularios y acciones destructivas**
   - **Ubicación:** `src/app/(protected)/dashboard/rondas/[id]/sgc/f-psea-19/page.tsx:94,120,134`, `f-psea-21/page.tsx:37`, `src/app/(protected)/ronda/[codigo]/FormularioReferencia.tsx:321` y `TablasCapturaPT.tsx:222`.
   - **Qué falla:**
     - `f-psea-19/page.tsx` tiene 3 formularios (guardar acta, subir PDF firmado, publicar PDF firmado) con `<button className="btn-primary">` crudos sin `SubmitButton`, y `f-psea-21/page.tsx:37` («Inicializar relación») igual.
     - En `FormularioReferencia.tsx:321`, el botón «Limpiar datos» borra todos los envíos del laboratorio de referencia **sin abrir `ConfirmDialog`**, pese a que `useConfirm()` ya está instanciado en el componente.
     - «Enviar informe final PT» (`TablasCapturaPT.tsx:222`) carece de estado de carga/bloqueo durante el envío.
   - **Cómo verificar:** Pulsar «Limpiar datos» en `FormularioReferencia.tsx` (borra sin confirmar) y revisar los `<form>` en `f-psea-19/page.tsx` y `f-psea-21/page.tsx`.
   - **Cambio concreto:** Reemplazar esos botones por `SubmitButton` con `pendingLabel`, envolver «Limpiar datos» con `await confirm({ tone: 'danger', ... })` y añadir estado `submitting` en `useFormularioPT.ts` para el envío final.

3. **Áreas táctiles por debajo de 44 px en navegación y accesos rápidos**
   - **Ubicación:** `src/components/SidebarNav.tsx:85,107,273` (`h-9` / `h-9 w-9` = 36 px) y `src/app/(protected)/ronda/[codigo]/TablasCapturaPT.tsx:212` (`px-2 py-0.5 text-xs`, ~22 px).
   - **Qué falla:** Pese al ajuste global en `globals.css` (E2.11), estos controles usan alturas explícitas de Tailwind menores a 44 px, incluyendo el botón hamburguesa móvil (`SidebarNav.tsx:273`).
   - **Cómo verificar:** Inspeccionar las clases de altura en las líneas indicadas en viewport de 390 px.
   - **Cambio concreto:** Subir a `min-h-[44px]` (`h-11 w-11` en el botón móvil de `SidebarNav.tsx:273`) y aumentar el padding táctil de los chips de celdas pendientes en `TablasCapturaPT.tsx:212`.

#### Menores
4. **Textos en español, tecnicismos, emojis y metadatos pendientes señalados en `DIAGNOSTICO.md`:**
   - `TablasCapturaPT.tsx:52`: sigue generando **"combinaciónes"** (`combinación{... !== 1 ? 'es' : ''}`), errata citada explícitamente en `DIAGNOSTICO.md` §3.5.
   - `TablasCapturaPT.tsx:208`: conserva el emoji `⚠` (`\u26a0`) en línea en lugar de un icono SVG coherente.
   - `FormularioRonda.tsx:206` y `FormularioReferencia.tsx:235`: exponen nombres técnicos entre backticks (`` `participant_id` o `replicate` ``).
   - `src/app/(protected)/dashboard/rondas/[id]/page.tsx:356`: expone `"404"` y `"Convex"` al usuario final.
   - `src/app/page.tsx` es la única ruta sin `export const metadata`.
   - El script puntual de migración `scripts/codemod-colores-tokens.py` quedó en `scripts/` sin uso recurrente.

---

## Qué haría falta para un 9 o más

Lista priorizada por impacto para llevar las cinco olas por encima de 9.0:

1. **Corregir las regresiones bloqueantes de `*ArchivoId` (sube B y C inmediatamente):**
   - `convex/sgc/expediente.ts:58`: validar `Boolean(evaluacion.informeStorageId || evaluacion.informeArchivoId)` para destrabar `EVID-ENVIO`.
   - `f-psea-19/page.tsx:117,134` y `f-psea-21/page.tsx:52-53`: comprobar `pdfStorageId || pdfArchivoId` y `xlsxStorageId || xlsxArchivoId`.
2. **Unificar las reglas de cierre SGC con el expediente guiado y la Decisión 19 (sube B):**
   - Alinear `collectDriveCierreCalidad`, `evaluateDriveCierreCalidad` y `collectChecklistFaltantes` (`convex/sgc/shared.ts`, `src/server/sgc/cierre.ts`) con `calcularAvanceExpediente`, eximiendo de `webUrl` a los documentos automáticos ya cumplidos y basando `F-PSEA-05`/`F-PSEA-05A`/`EVID-COM` en participantes reclamados.
   - Propagar el `motivo` real de `F-PSEA-04`, corregir el denominador de `F-PSEA-03` y conectar `F-PSEA-05` automático al expediente (o retirarlo si no aplica).
3. **Corregir los bugs de validación/estado en captura PT y añadir pruebas unitarias a `formulario-pt.ts` (sube A y D):**
   - Hacer que `isCellComplete` valide `d2`/`d3` y que `TablasCapturaPT.tsx:180-189` priorice errores/guardado antes del `✓`.
   - Hacer que `firstPendingField` respete restricciones `>= 0` / `> 0`.
   - Añadir `src/app/(protected)/ronda/[codigo]/formulario-pt.test.ts` y consolidar la confirmación de «Limpiar datos» + estado `submitting` en «Enviar informe final PT».
4. **Cerrar los fallos de contraste WCAG AA (1.71:1) y targets `< 44 px` (sube C y E):**
   - Corregir `bg-[var(--pt-primary)] text-white` en `FormularioRonda.tsx` / `FormularioReferencia.tsx` y `text-[var(--pt-primary)]` sobre blanco en `SiguientePasoBar.tsx` / `ExpedienteGuiado.tsx`.
   - Llevar los botones de `SidebarNav.tsx` (en especial el menú móvil) y los chips de `TablasCapturaPT.tsx:212` a `>= 44 px`.
5. **Cerrar las brechas funcionales y de acabado de C1/C2/E2 (sube C y E):**
   - Corregir `nombrarUsuarios` (`sgc/notas.ts`) para limpiar `tokenIdentifier` completos de WorkOS.
   - Evitar el CTA de Drive en `AccionPrincipal.tsx` cuando un documento `automatico` ya está `completo`.
   - Eliminar el doble encabezado/logo en `/ronda/[codigo]`, envolver `.tab-nav` y `.sgc-panel-head` para 390 px, adoptar `SubmitButton` en `f-psea-19`/`f-psea-21` y completar las capturas de verificación en `docs/screenshots/diagnostico/despues/`.
6. **Completar higiene técnica menor (sube A, D y E hacia 9.5):**
   - Migrar `src/server/sgc/*.ts` a `authedQuery`/`authedMutation`, retirar el barrel redundante `src/server/rondas/client.ts`, corregir `"combinaciónes"`, `⚠`, tildes en CSV/`SiguientePasoBar`, `metadata` en `src/app/page.tsx`, eliminar `scripts/codemod-colores-tokens.py` y completar `_workspace/progreso/A4.md`.

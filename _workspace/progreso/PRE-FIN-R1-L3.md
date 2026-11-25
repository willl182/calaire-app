# Pre-cierre de ronda 1 · Lote 3 · Captura PT

Base `ce82d41`. Rama `t3/pt-capture-autosave-validation` en `/home/w421/.t3/worktrees/calaire-app/t3-6b63756f`.

## L3.1 Autoguardado y envío final — hecho

- **Fecha/hora** — 2026-11-25, 13:32 (UTC−05:00).
- **Hallazgos** — Fable A-1, A-2, A-4 y D-2. Opus A-4, D-1, D-2 y D-4. Gemini A-5 y E-2. Astra D-1 y D-2. Sol D-1 y D-2.
- **Cambios** — `useFormularioPT.ts` incrementa una versión por celda y serializa las escrituras de cada clave. Una respuesta anterior a la última edición se descarta, incluso si comunica un error. Las celdas aptas para guardarse se despachan al desmontar o al ocultar la página y se habilita `beforeunload` mientras hay cambios sin confirmar. El CSV espera las escrituras en curso de sus claves y solo cancela sus temporizadores. Reconcilia el prefijo confirmado por el servidor y reprograma las ediciones vigentes de las claves afectadas. Si se pierde la respuesta del CSV, esas claves requieren confirmar un nuevo guardado antes del envío. El envío comprueba las celdas en el mismo evento, usa un bloqueo síncrono frente al doble clic y muestra «Enviando…» en `TablasCapturaPT.tsx`.
- **Commit** — `4e67307`.
- **Validación** — `useFormularioPT.test.tsx` usa `renderHook` y temporizadores falsos en happy-dom. Cubre respuestas antiguas de éxito y error, importación parcial y rechazada, solapamiento en la misma celda, desmontaje, visibilidad, `beforeunload`, doble clic y espera de la respuesta final.
- **Pendiente** — Una celda incompleta o inválida sigue siendo un cambio sin guardar porque la acción de servidor exige los campos obligatorios. El aviso de salida cubre ese caso. Cerrar la pestaña puede interrumpir una petición en curso.

## L3.2 Validación, foco y accesibilidad — hecho

- **Fecha/hora** — 2026-11-25, 13:32 (UTC−05:00).
- **Hallazgos** — Fable A-8, A-9, A-10 y E-2/E-3. Opus A-5, A-6 y A-8. Gemini A-1, A-2, A-4, D-1 y E-1/E-3/E-4. Astra A-1. Sol A-3.
- **Cambios** — `formulario-pt.ts` devuelve campo, mensaje y condición de faltante. Completitud, foco y errores por campo consumen ese resultado. Dato 2 y Dato 3 son opcionales y se validan si se diligencian. La tabla prioriza error de guardado, guardando, error de validación, pendiente y guardado, en ese orden. Incluye íconos con texto accesible, una región viva, chips de al menos 44 × 44 px y el plural «combinaciones». Ambos formularios usan `--foreground` sobre `--pt-primary` para el modo de k activo y nombran los códigos PT en lenguaje de usuario. `decimal.ts` muestra los estadísticos sin agrupación de miles.
- **Commit** — `4e67307`.
- **Validación** — Ocho casos en `formulario-pt.test.ts` cubren valores negativos válidos e inválidos, campos opcionales, vacíos y orden de foco. `useFormularioPT.test.tsx` comprueba el k grupal, el foco, `aria-invalid` y la región viva. `decimal.test.ts` comprueba el formato sin agrupación e incluye el comportamiento vigente de `12,`; la notación científica ya tenía cobertura.
- **Decisión pendiente** — Fable A-3. `1,234` sigue interpretándose como 1.234. Cualquier advertencia o cambio en esa interpretación requiere decisión del usuario.

## L3.3 Edición y conteo de códigos — hecho

- **Fecha/hora** — 2026-11-25, 13:32 (UTC−05:00).
- **Hallazgos** — Fable A-11. Opus A-2 y A-7. Astra A-2. Sol A-2.
- **Cambios** — `convex/rondas/mutations.ts`, `convex/agent/mutations.ts` y `convex/pt/index.ts` validan el código manual cuando cambia. `convex/rondas/codes.ts` aplica el criterio de alta a la edición: si una referencia ya ocupa el 1, las demás pueden usar códigos únicos desde 2. El alta reconoce esa referencia aunque algún cupo heredado también tenga 1. El indicador de Configuración PT requiere el par de códigos. El campo de réplica usa teclado numérico y ayuda visible vinculada, y la acción evita que el texto no numérico se convierta en una réplica vacía.
- **Commit** — `4e67307`.
- **Validación** — Tres casos nuevos en `convex/replicate-codes.test.ts`, 21 en total. Comprueban las tres rutas de edición con el 1 heredado, el alta y la edición de la referencia adicional y el alta en presencia de un 1 duplicado. Se conserva la prueba del bloqueo ante un 1 duplicado con envíos finales.
- **Fuera de alcance** — Sol A-1. La política operativa de reservar el 1 y reasignarlo al dar de alta la referencia cuando corresponde consta en [OPS-convex-prod.md](OPS-convex-prod.md#5-decisión-sobre-replicatecode-la-referencia-siempre-lleva-1). Se mantiene el plan de migración.

## L3.4 Confirmación de limpieza — hecho

- **Fecha/hora** — 2026-11-25, 13:32 (UTC−05:00).
- **Hallazgos** — Gemini D-2 y E-2.
- **Cambios** — `FormularioReferencia.tsx` llama a la limpieza confirmada con `useConfirm`. Tras confirmar, se esperan los guardados en vuelo antes de borrar. Si falla el borrado, se reprograman las ediciones pendientes. «Limpiando…», «Leyendo…» y «Cargando…» reflejan la operación en curso.
- **Commit** — `4e67307`.
- **Validación** — `useFormularioPT.test.tsx` verifica la cancelación del diálogo y que la limpieza confirmada espere un guardado activo antes de restablecer las celdas.

## L3.5 Frontera cliente/servidor y utilidades CSV — hecho

- **Fecha/hora** — 2026-11-25, 13:32 (UTC−05:00).
- **Hallazgos** — Fable A-6, D-1, D-5 y D-6. Opus A-1. Gemini A-6 y D-3.
- **Cambios** — `src/lib/rondas/` aloja la implementación pura de `referencia-csv.ts`, que importa `CONTAMINANTES` de `./constants` y `getRequiredPTReplicateCount` de `./pt`, cuya implementación usa `isInitialConcentrationLevel`. `estado-visible.ts` toma `derivarEstadoOperativo` de su módulo puro vecino. Las rutas anteriores de servidor reexportan los módulos puros y `src/server/rondas/index.ts` absorbe los exports de su barril intermedio. `eslint.config.mjs` bloquea imports de valor de `src/server` por alias y ruta relativa en módulos con `'use client'`, incluidos imports dinámicos literales. Se corrigió «sesión» en `src/server/convex.ts`.
- **Commit** — `4e67307`.
- **Validación** — `server-boundary.test.ts` comprueba dos imports estáticos de valor rechazados, dos imports de tipos permitidos y un import dinámico relativo rechazado. Una ejecución de `pnpm exec eslint --stdin --stdin-filename src/app/fixture.ts` con dos imports de valor (alias y relativo) y uno de tipo terminó con código 1 y exactamente dos errores de `calaire/no-server-values-in-client`. Las pruebas existentes de CSV, estado operativo y PT pasan con los cambios de rutas.

## Validación del lote

| Comando | Resultado |
|---|---|
| `pnpm install --frozen-lockfile --prefer-offline` | Dependencias instaladas con el lockfile existente |
| `pnpm test` | 43 archivos y 245 pruebas aprobadas |
| `pnpm lint` | 0 errores, 0 avisos de ESLint |
| `npx tsc --noEmit` | Aprobado |
| `pnpm sgc:validate-documents` | F-PSEA-19, F-PSEA-20 y F-PSEA-21 válidos |

## Pendientes o descartados

- **Trazabilidad histórica A1/A4** (Fable A-5/A-7, Opus A-3, Gemini A-6, Astra A-3, Sol A-4). `git show ad670af:src/server/rondas/client.ts | wc -l` devuelve 1212 en el corte anterior a D1. En `ce82d41` el barril ya tenía 10 líneas y este lote lo retira. `A1.md` sigue sin una entrada A1.3 y `git log --all -- _workspace/progreso/A4.md` no muestra historial. Los commits de introducción `dfa6a43`, de política `69f4ce1` y de validación manual `c65d294` sirven para reconstruir el reporte original si se requiere.
- **Refactor adicional** (Fable D-3/D-4/D-7, Opus D-3/D-4/D-5, Gemini D-2/D-3, Astra D-3, Sol A-4). Los formularios conservan variantes de marcado del encabezado, avance y CSV. Se corrigió la deriva de los estados de carga y la limpieza. Compartir el resto del marcado, reducir la interfaz del hook y tipar o consolidar los adaptadores de Convex implican revisar más consumidores. La división de `fichas.ts` y el cambio de nombres de los módulos PT quedan pendientes por el mismo motivo.
- **SGC** (Fable D-4/D-7, Opus D-5/D-6, Gemini A-3/D-3, Astra A-3). Los módulos y reportes de refactor de SGC quedan en su frente asignado. No se editaron sus archivos.
- **Nombres de helpers citados por Gemini D-1**. La búsqueda de `recalculateRow` y `computeStatsWarnings` no devuelve definiciones en `src`. El cálculo que usa la tabla es `statsWarnings` de `decimal.ts`, cubierto por sus pruebas.
- **Verificación visual autenticada**. La cobertura de la tabla, el foco y el diálogo se ejecutó en happy-dom. La matriz de capturas C2.6 corresponde a la Ola C.

## Ronda 2 (revisión Gemini 4 Neon)

- **Fecha/hora** — 2026-11-25, 15:32 (UTC−05:00).
- **Commit de implementación y pruebas** — `d9d53de` en `t3/pt-capture-autosave-validation`.
- **Verificación previa** — Las pruebas recuperadas reprodujeron nueve fallos sobre `9da1dba`. Los casos de cobertura del hallazgo 6 ya pasaban con la implementación existente.

| Hallazgo | Corrección y archivos | Prueba |
|---|---|---|
| 1. Réplica sin validar al cambiar solo el perfil | `convex/rondas/mutations.ts` y `convex/agent/mutations.ts` llaman a `assertReplicateCodeManual` al cambiar el perfil o la réplica. | `convex/replicate-codes.test.ts` comprueba en ambas entradas que una referencia con 1 no pasa a participante y que un participante con 2 solo puede pasar a referencia si ya hay una principal. |
| 2. Éxito de limpieza en rojo | `FormularioReferencia.tsx` reserva el tono de error para `importStatus === 'error'`. | `useFormularioPT.test.tsx` verifica los tonos del aviso de limpieza exitosa y del mensaje de error. |
| 3. Salida sin aviso tras perder la respuesta del CSV | `useFormularioPT.ts` consulta las claves sin confirmar al decidir si cancela `beforeunload`. | `useFormularioPT.test.tsx` comprueba que el evento se cancela tras el rechazo de transporte y vuelve a pasar después de reimportar con éxito. |
| 4. Mensaje del formulario duplicado | `FormularioRonda.tsx` y `FormularioReferencia.tsx` anuncian el mensaje visible con `role="alert"`. `TablasCapturaPT.tsx` usa su región de estado para el progreso y el CSV. Las alertas ya presentes correspondían a la ronda en borrador. | `useFormularioPT.test.tsx` provoca un error de envío en ambos formularios y exige una sola aparición en la alerta visible. |
| 5. Imports de servidor en módulos compartidos | `eslint.config.mjs` aplica `calaire/no-server-values-in-client` en todo `src/lib/**`, incluidos módulos sin directiva de cliente. | `src/lib/rondas/server-boundary.test.ts` comprueba el rechazo de imports de valor, reexports relativos e imports dinámicos, y la aceptación de imports y reexports de tipos. |
| 6. Cobertura de captura y administración | Se agregaron casos en `useFormularioPT.test.tsx` y `formulario-pt.test.ts`. | Cubren la segunda edición pendiente al desmontar durante un guardado, la prioridad de «Guardando…» y «Error de guardado» sobre el visto bueno, el foco en `#pt-global-k` en ambos formularios, las tres acciones de `adminTarget` y los valores iniciales de `initCells` e `initStatus`. |
| 7. Reapertura concurrente y altura de los campos | `useFormularioPT.ts` bloquea confirmaciones y peticiones duplicadas, captura el fallo de transporte y permite reintentar. Ambos formularios deshabilitan el botón con «Reabriendo…». `configuracion-pt/page.tsx` aplica `min-h-[44px]` a Código y Réplica. | `useFormularioPT.test.tsx` comprueba el bloqueo durante la confirmación y la petición, el error y el reintento. `configuracion-pt/page.test.tsx` verifica la clase en ambos campos y la compilación de Tailwind confirmó `min-height: 44px`. |

| Validación final | Resultado |
|---|---|
| `pnpm test` | 44 archivos y 261 pruebas aprobadas, 16 más que en la ronda anterior |
| `pnpm lint` | 0 errores y 0 avisos de ESLint |
| `npx tsc --noEmit` | Aprobado |
| `pnpm sgc:validate-documents` | F-PSEA-19, F-PSEA-20 y F-PSEA-21 válidos |

- **Decisiones de alcance** — `convex/pt/index.ts` declara únicamente los dos códigos y el identificador en `updateParticipantePT`, por lo que el cambio de perfil corresponde a las otras dos mutaciones. La extensión de ESLint cubre el hallazgo 5 por sí sola.
- **Pendientes** — Los siete hallazgos de esta ronda quedaron atendidos. La verificación autenticada de tamaños en navegador y los pendientes de la primera ronda siguen abiertos.

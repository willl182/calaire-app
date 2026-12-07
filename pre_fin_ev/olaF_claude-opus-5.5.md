# Evaluación pre-cierre — Ola F — Claude Opus 5.5

| Sección | Nota (1-10) |
|---------|-------------|
| F1 | 8.0 |
| F2 | 8.0 |
| F3 | 7.5 |
| F4 | 8.5 |
| **Global (media)** | 8.00 |

Árbol evaluado: worktree `/home/w421/.t3/worktrees/calaire-app/diag-F4-pendientes-archivos`, rama `diag/F4-pendientes-archivos`, commit `0bd3a12` (los 9 commits de F4 sobre `4e0bcd7` siguen sin integrarse en `main`). Fecha: 2026-11-26.

## Comprobaciones ejecutadas (solo lectura)

| Comprobación | Resultado |
|---|---|
| `pnpm test` (una sola vez) | ✅ 49 archivos, 256 pruebas, 0 fallos (6,9 s) |
| `npx tsc --noEmit` | ✅ sin errores |
| `pnpm lint` | ✅ sin errores |
| `pnpm sgc:validate-documents` | ✅ «F-PSEA-19, F-PSEA-20 y F-PSEA-21» válidos |
| `grep storage.store / generateUploadUrl` en `convex/`, `src/`, `scripts/` (sin tests) | ✅ ningún uso de producción. Solo aparecen en fixtures de pruebas |
| Rutas de subida en la UI (`type="file"`) | ✅ Solo `SubidaArchivo` y `FileInput`. `FileInput` queda para el CSV de puntajes PT y las importaciones de la captura PT, que no guardan archivos |

No ejecuté build, dev, Convex, migraciones, e2e ni llamadas a Drive. Tampoco probé nada en un navegador.

---

## F1 — Servicio común de archivos

### Resumen de lo comprobado
- `src/server/files.ts` expone `iniciarSubida`/`iniciarSubidaSegura`, `subirTrozo`, `confirmarSubida`, `urlDescarga`, `retirar`, `abrirDescarga`/`servirAcceso`, `subirArchivoServidor`, `infoArchivoSubido` y `copiarHeredadosADrive`. Encaja con DIAG 4.6 punto 1 y con el plan §7.1.
- La sesión resumable se crea en el servidor (`google-drive.ts:320-343`). El navegador solo habla con `/api/archivos/subidas/[uploadId]` (PUT de ≤ 4 MiB, `X-Inicio-Trozo` obligatoria, cuerpo acotado en `files-http.ts:53-79`) y con `/api/archivos/[id]` (proxy en streaming que reenvía `Range`).
- Esquema: tabla `archivos` común con hermanos `...ArchivoId` junto a cada `...StorageId`. Se aparta de DIAG 4.6 punto 3, que proponía un objeto embebido, pero la desviación es razonable y mejor para los permisos. Todos los cambios son aditivos o relajan restricciones.
- Permisos: `puedeVerArchivo` (`convex/archivos/index.ts:80-91`) cubre gestor, participante propio, público de ronda, resolvers por entidad (`sgcDriveRecursos`, `ptEvaluaciones`, `sgcActasInicio`) y el rol `consulta` en documentos públicos.
- Desde F4, todas las funciones de `convex/archivos/index.ts` exigen `ARCHIVOS_SERVER_SECRET`, comparado en tiempo constante (`servidor.ts:18-33`) y sumado a la identidad WorkOS. Además, cada binario queda ligado a su registro con `appProperties.calaireArchivoId`, que se comprueba al descargar (`files.ts:168-176, 383-392`).

### Puntos fuertes
- La defensa en profundidad es correcta. Aunque se filtrara el secreto, un `driveFileId` arbitrario no se sirve porque no lleva el `appProperties` correcto.
- Las cabeceras de descarga están bien: `nosniff`, `private, no-store`, `Content-Disposition` RFC 5987 sin CRLF, solo PDF/imágenes en línea y con `CSP: default-src 'none'; sandbox`.
- La validación SSRF (`esUrlSesionDrive`) se aplica en tres puntos: al guardar, al recibir la URL de Drive y antes de cada `fetch`.
- `SubidaArchivo` es accesible: `<progress>` con nombre, `role="status"` + `aria-live`, `role="alert"`, botones de 44 px, foco al cancelar y nombre accesible que empieza por el texto visible.

### Hallazgos
**Importante**
1. **Los archivos `activo` que nunca se vinculan se quedan huérfanos para siempre** (`convex/archivos/limpieza.ts:23-26`). El cron solo mira `estado: 'pendiente'`. Un archivo subido con `CampoArchivo`/`SubidaArchivo` cuyo formulario no llega a enviarse (pestaña cerrada, error de la action, cambio de archivo) queda `activo` con `entidadId: null` en Drive y en Convex, sin que nadie lo retire.
   - Verificación: en el código, el cron no tiene ninguna rama para `activo && !entidadId`. Tampoco existe ningún índice por `entidadId` nulo.
   - Corrección: añadir al cron una segunda pasada (`activo`, `entidadId == null`, `confirmadoAt` > 24 h) que marque `retirado` y mande el binario a la papelera desde Next o desde una action `'use node'` con `driveNode`. Esto requiere un índice `by_estado_and_confirmadoAt`.
2. **Las cachés de carpetas no se invalidan nunca** (`src/server/files.ts:179, 200-221`). Si alguien borra o mueve a la papelera una carpeta en Drive, la instancia sigue usando el id cacheado y todas las subidas a esa ruta fallan con 502 («No fue posible preparar la subida») hasta reiniciar. Gemini ya lo señaló en #12 y sigue sin resolverse.
   - Corrección: si `createGoogleDriveResumableSession` responde 404 por el padre, borrar las claves de la ruta en `carpetasCache` y reintentar una vez.

**Menor**
3. `convex/archivos/index.ts:85-86`: un archivo `visibilidad: 'publica'` sin `rondaId` es visible para cualquier usuario autenticado. Hoy ningún flujo crea `publica` (verificado con grep), pero la regla es demasiado laxa. Conviene limitarla a gestores o exigir `rondaId`.
4. `convex/archivos/index.ts:306-315`: `marcarCopiadoADrive` no valida el formato de `driveFileId`, a diferencia de `confirmarArchivo` (línea 209).
5. `src/server/files.ts:147-161`: el permiso se cachea 30 s por instancia. Si un dominio despublica algo (acta, recurso o evaluación), el participante conserva la descarga hasta 30 s en las demás instancias. Está documentado y es aceptable, pero no hay forma de invalidarlo entre instancias.
6. `src/server/files.ts:420`: la CSP `sandbox` se aplica también a PDF en línea, y Chromium puede no mostrar el visor. Hoy ninguna pantalla usa `?ver=1` (grep sin resultados en `src/app`), así que no tiene impacto. O se quita la opción o se verifica en el navegador.
7. `src/lib/subir-archivo.ts:69-71`: los reintentos ante 5xx no tienen espera ni backoff. Tres reintentos inmediatos contra un 502 de Drive (cuota 429 traducida a 502) no sirven de mucho.

---

## F2 — SGC

### Resumen de lo comprobado
- `F20Control`, `ActaArchivos`, `InstrumentosEditor` y `FormularioRegistro` usan `<SubidaArchivo>`, con acciones `iniciarSubidaF19/F20/F21/ArlAction` que deciden carpeta, entidad y visibilidad en el servidor. `DriveDocumentalSgc` (definitivo) y `/dashboard/sgc/documentos/[id]` (versión oficial) usan `CampoArchivo` desde F4.
- Mutaciones Convex: `exigirArchivoNuevo` rechaza `storageId` en evidencias, versión oficial, F-PSEA-19, F-PSEA-21, informe PT y casos. `upsertDriveRecurso` y la ARL solo conservan el `storageId` que ya existía (`convex/sgc/drive.ts:534-537`, `convex/fichas/index.ts:399-405`). `vincularArchivo` impide reutilizar un archivo de otro usuario o pasarlo a otro registro.
- Las lecturas usan `urlDeRef`: `/api/archivos/<id>` para Drive y URL firmada para lo heredado, que sigue siendo legible.

### Puntos fuertes
- El resolver `sgcDriveRecursos` reutiliza `esRecursoVisibleParaParticipante` y comprueba `definitivo.archivoId === archivo._id`. La UI y la descarga aplican la misma regla.
- `marcarDriveRecursoUsado` se corrigió en F4 para aceptar `archivoId`. Era un bug real de F2.
- Las exportaciones F-PSEA-21 leen las fotos de Drive con el permiso del usuario (`leerContenidoDeUrl`).

### Hallazgos
**Importante**
1. **Una versión oficial o un definitivo cuyo registro falla dejan el archivo huérfano** (`src/app/(protected)/dashboard/sgc/documentos/actions.ts:109-131`, `src/app/(protected)/dashboard/rondas/[id]/sgc/_acciones/drive.ts:130-160`, `src/app/(protected)/dashboard/rondas/[id]/resultados/actions.ts:34-45`). Solo `uploadCaseDocumentAction` retira el archivo si falla el registro (`casos/actions.ts:68-71`). En las otras tres, un error de dominio (versión duplicada, estado inválido, tipo no admitido) redirige con `?error=` y el archivo queda `activo` y sin vincular. Combinado con F1 #1, ese huérfano es permanente.
   - Reproducir: registrar una versión oficial con un número de versión que ya existe. Convex lanza el error, se redirige con `?error=` y la fila `archivos` queda `activo, entidadId: null`.
   - Corrección: aplicar en las tres el mismo `try { … } catch { await retirar(id).catch(log) }` que en casos.
2. **`upsertDriveRecurso` no contrasta los metadatos del definitivo en Drive** (`convex/sgc/drive.ts:534-587`). `fileName`, `contentType` y `size` del definitivo `{ archivoId }` se guardan tal como llegan. #16 se cerró en cinco dominios, pero no en este. Hoy el único llamador (Next) los toma de `infoArchivoSubido`, así que el riesgo es bajo, pero la mutación es pública para administradores.
   - Corrección: `await exigirMetadatos(ctx, { archivoId }, { contentType, size })` y guardar `fileName` desde el registro.

**Menor**
3. `documentoSgcAnexos` y `registrosSgc` tienen esquema y migración, pero no hay flujo de subida en la app. Está documentado en F2.md. Conviene dejarlo explícito en el cierre de la Ola.
4. `DriveDocumentalSgc.tsx:120-130`: un definitivo heredado (`storageId`) muestra «Archivo cargado», pero no ofrece botón de descarga. Solo hay botón para `archivoId`. Pasa a tenerlo tras la fase 1 de la migración.
5. `scripts/upload-sgc-document-versions.mjs:26,34`: el mapa de tipos incluye `.doc` (`application/msword`, fuera de `TIPOS_ARCHIVO_ADMITIDOS`) y `.xls` (admitido globalmente, pero fuera de `TIPOS_DOCUMENTO_SGC`).
   - Con un `.doc`, `crearArchivoPendiente` falla y `runConvex` aborta todo el script (`process.exit`).
   - Con un `.xls`, el binario se sube a Drive y después `registrarVersionOficial` lo rechaza, así que queda huérfano.
   - Hoy los 57 archivos de `docs/01_bloque_general` son `.md`, así que el fallo es latente. Corrección: filtrar con `TIPOS_DOCUMENTO_SGC` antes de subir.

---

## F3 — PT, certificados, fichas/ARL, casos y migración de `_storage`

### Resumen de lo comprobado
- **Informe PT:** se sube por trozos (`iniciarSubidaInformePtAction`, `admin()` primero) y `registrarInformeGeneral` usa `exigirMetadatos`. El resolver `ptEvaluaciones` lo hace visible al publicar.
- **Casos:** se valida antes de subir (`casoParaSubida`), la carpeta usa `caso.codigo`, `addDocumentVersion` exige que el archivo sea del participante del caso y el archivo se retira si el registro falla.
- **Certificados:** se generan en una action `'use node'` (`certificate_generation.ts`), se crea el registro `pendiente` antes de subir y el binario se sube con `appProperties`. Sin Drive configurado, el certificado queda `fallido` con un mensaje claro, nunca en `_storage`. El lote se escalona (`scores.ts:189`).
- **ARL:** el PDF debe ser propio, PDF y de ≤ 10 MB, y no puede pertenecer a otra ficha.
- **Migración, fase 1** (`convex/archivos/migracion.ts`): 12 tablas más `sgcDriveRecursos`, en seco por defecto, por lotes con cursor, idempotente y con `sinBinario` fiable también en seco.
- **Migración, fase 2:** `copiarHeredadosADrive` con cursor y punto de entrada `POST /api/admin/archivos/migrar-heredados` (rol `admin`, JSON obligatorio contra CSRF, en seco por defecto).

### Puntos fuertes
- La migración es reversible: conserva `storageId` y la visibilidad se deriva del dominio (participante para ARL, certificados y casos).
- Las pruebas de migración (`archivos-pt.test.ts`) cubren el modo en seco, la paginación, la idempotencia, el binario borrado y el permiso de admin.

### Hallazgos
**Importante**
1. **La migración no se ha ejecutado y no hay plan de borrado de `_storage`.** DIAG 4.6 punto 6 pide «copiar a Drive… y eliminarlos de `_storage`», y el plan §7.3 pide la «migración de `_storage` existente». El código está listo, pero no se ejecutó en ningún entorno, ni siquiera en dev, y el borrado de los binarios no está implementado (F3.md lo deja como «decisión aparte»).
   - Mientras tanto, todo lo heredado sigue sirviéndose con URL firmada de Convex (`urlDeRef`), sin pasar por el permiso común ni por el proxy. Es legible, como exige la regla, pero el control de acceso no es uniforme.
   - Corrección: ejecutar la fase 1 en seco en dev y adjuntar el `plan`/`sinBinario`. Definir y codificar la fase 3, `storage.delete` tras verificar un hash, idealmente fuera del detector de `sin-convex-storage.test.ts`, que hoy solo prohíbe `store`/`generateUploadUrl`.
2. **Reemplazar una ARL o un certificado deja el archivo anterior `activo` y vinculado para siempre** (`convex/fichas/index.ts:446-451`, `convex/pt/certificates.ts:74-84`). `replaceAcompanantes` borra las filas y las vuelve a insertar sin retirar los `archivos` que ya no se referencian, y `retirarArchivoVinculado` (`convex/archivos/vinculo.ts:98`) no se usa en ningún sitio (grep). Para la ARL el archivo sigue siendo descargable por el participante y el equipo, y el binario se acumula en Drive.
   - Corrección: en `validarArchivosArl`, calcular los `seguridadSocialArlArchivoId` que desaparecen y retirarlos con `retirarArchivoVinculado`. Hacer lo mismo en invalidaciones o reemplazos de F-PSEA-19/21 y del definitivo, y mandar a la papelera desde Next.
3. **La fase 2 carga cada archivo entero en memoria y puede duplicar binarios** (`src/server/files.ts:551-559`). Lee hasta 100 MiB por archivo con `arrayBuffer()` y hasta 50 archivos por petición en una función de 300 s.
   - Si `marcarCopiadoADrive` falla o la función agota el tiempo después de `subirBytesADrive`, el binario queda en Drive sin registro, y la siguiente pasada lo vuelve a copiar.
   - Corrección: limitar el lote por bytes (p. ej. ≤ 200 MB por petición). Si falla el registro, mandar a la papelera el `fileId` recién subido, como hace `subirEvidenciaAgente`.

**Menor**
4. `convex/fichas/index.ts:432-436`: `seguridadSocialArlFileName/ContentType/Size` se guardan tal como los envía el cliente. Solo se valida el registro `archivos`. Deberían copiarse desde él.
5. `convex/pt/certificates.ts:79`: si el `archivo` pendiente ya no está `pendiente` (por ejemplo, porque el cron lo marcó `fallido`), `markResultDrive` devuelve `null` en silencio y el certificado queda en `generando`. Debería pasarlo a `fallido`.
6. `convex/archivos/migracion.ts:116`: un heredado sin `contentType` queda como `application/octet-stream`, un tipo que `crearArchivoPendiente` no admitiría. Eso no rompe la fase 2, porque usa `marcarCopiadoADrive`, pero conviene aplicar `inferirMimeType` sobre el nombre.
7. `ptInformes` no se migra, porque no hay código que la use. Es correcto, pero falta registrarlo en el inventario de las 13 tablas del diagnóstico.

---

## F4 — Pendientes y seguridad

### Resumen de lo comprobado
Contrasté F4.0–F4.7 y F4.S1–S4 con el código:
- **F4.0:** cerrado. No queda ningún `generateUploadUrl` ni `storage.store` (guardia en `src/server/sin-convex-storage.test.ts`). `exigirArchivoNuevo` está en todos los dominios. Los certificados fallan sin Drive. El script de documentos SGC sube a Drive.
- **F4.1:** token de Drive en `globalThis` con renovación única, permiso cacheado, streaming, `Server-Timing` y `<a>` en lugar de `<Link>` para descargas.
- **F4.S1–S4:** ver la tabla de abajo.
- **F4.2:** `CampoArchivo`, cuatro pantallas migradas y `bodySizeLimit: '4mb'` (`next.config.ts:8`).
- **F4.3:** descarga por la API de agentes (`agent-router/archivos.ts:78-86`).
- **F4.5:** cron horario.
- **F4.7:** test de frontera cliente/servidor (`src/frontera-cliente-servidor.test.ts`), con los tres módulos puros movidos a `src/lib/rondas/` y reexportados.

### Puntos fuertes
- La elección del secreto compartido frente a `internal*` con deploy key está bien argumentada: conserva la identidad y limita el alcance a estas funciones.
- La API de agentes en Drive incluye limpieza del pendiente y del binario si el registro falla, y las mutaciones de agente también exigen el secreto.
- La cobertura nueva es sustancial: `archivos-seguridad.test.ts` (participante sin secreto, secreto truncado, SSRF con seis URLs, #4/#5/#7/#16/#17), `agent-archivos.test.ts`, `casos/actions.test.ts`, `files.test.ts` y `files-http.test.ts`.

### Hallazgos
**Importante**
1. **`CampoArchivo` descarta el id antes de saber si la action tuvo éxito** (`src/components/ui/CampoArchivo.tsx:49-51`). En el `submit` limpia `subido.current` y el `archivo`. Si la server action falla (redirect con `?error=` o excepción), el usuario ve «X se subió correctamente», porque el estado de `SubidaArchivo` sigue en `listo`. Al reenviar, recibe «Suba el archivo antes de continuar.» y tiene que subirlo otra vez, mientras el primero queda huérfano (F1 #1, F2 #1).
   - Corrección: limpiar el id solo tras éxito. Se puede usar `useActionState` o un `key` que el servidor cambie al registrar. Si el componente se desmonta sin enviar, descartar el archivo con `descartarArchivoSubidoAction`. Hacer lo mismo cuando se elige un segundo archivo en el mismo campo.
2. **Falta verificar en el navegador las cuatro pantallas de F4.2 y la captura PT de F4.7**, como admite el propio F4.md. En particular, el bloqueo de un envío sin archivo depende de que el listener nativo con `preventDefault` impida la acción de React 19, y eso no está cubierto por ninguna prueba ejecutable. `CampoArchivo.test.tsx` solo comprueba el marcado con `renderToStaticMarkup`.
   - Corrección: una prueba con `@testing-library/react` + jsdom (o happy-dom) del envío sin archivo y del foco, más una prueba manual documentada.

**Menor**
3. Hay un cambio incompatible en la API de agentes sin periodo de transición: `POST rondas/:id/sgc/evidencias/version` ahora devuelve 400 (`agent-router/index.ts:103-105`). Está documentado en `AGENT_API.md` y en los pasos de producción, pero conviene avisar a los integradores antes del despliegue.
4. Las evidencias de agentes y el CSV de puntajes siguen limitados a 4 MB (`agent-router/archivos.ts:20`, `next.config.ts:8`). Está documentado, y es aceptable por ahora.
5. Fidelidad del reporte F4.md:
   - El resumen dice «256 en 51 archivos», pero `vitest` informa 49 archivos (256 pruebas).
   - El resumen cita «F4.4 y F4.6» como si fueran secciones, cuando están dentro de S3.
   - F4.5 afirma que «no queda binario que retirar» y omite que los `activo` sin vincular sí dejan binario (hallazgo F1 #1).
   - Todo lo demás que contrasté coincide con el código.
6. `src/app/api/admin/archivos/migrar-heredados/route.ts:130` exige `role === 'admin'` en Next, mientras que Convex acepta también `admin_sgc` y `coordinador_proceso` (`ADMIN_ROLES`). Es más estricto, así que no es una brecha, pero la inconsistencia puede confundir al operador.

---

## Estado de los hallazgos de `REVISION-F-gemini.md`

| # | Hallazgo | Estado | Evidencia |
|---|---|---|---|
| 1 | IDOR/XSS con `crearArchivoPendiente` + `confirmarArchivo` | **Cerrado** | `exigirServidor` en las 9 funciones (`convex/archivos/index.ts:114,164,176,197,207,226,254,281,309`). Lista blanca de tipos y tamaño (`:117-120`). Formato de `driveFileId` (`:209`). Vínculo por `appProperties` al descargar (`files.ts:383-392`). CSP sandbox y solo PDF/imágenes en línea (`files.ts:413-420`) |
| 2 | SSRF con `registrarSesionSubida` | **Cerrado** | `esUrlSesionDrive` al guardar (`index.ts:167`), al recibir (`google-drive.ts:341`) y antes del `fetch` (`google-drive.ts:360`). Test con 6 URLs en `archivos-seguridad.test.ts` |
| 3 | Fuga de `driveSesionUrl`/`driveFileId`/`storageUrl` | **Cerrado** | `sesionSubida`/`accesoArchivo` exigen el secreto. `sesionSubida` ya no devuelve la URL cuando `completo` (`index.ts:182`) |
| 4 | Participante retira archivos vinculados | **Cerrado** | `index.ts:232-238`: no gestor → solo propio y sin `entidadId`. `soloSinVincular` para el descarte desde la UI |
| 5 | Definitivo SGC retirado sigue descargable | **Cerrado** | `index.ts:34-39` usa `esRecursoVisibleParaParticipante` y compara `definitivo.archivoId`. Queda la caché de 30 s (F1 #5) |
| 6 | Vías activas a Convex Storage | **Cerrado** | Sin `generateUploadUrl`/`storage.store` (grep y guardia). `certificate_generation.ts:36` falla sin Drive. API de agentes con subida a Drive. `exigirArchivoNuevo` en dominios |
| 7 | Rol `consulta` y `.md`/`.txt` | **Cerrado** | `documentoSgcPublicoParaConsulta` (`index.ts:66-77`). `TIPOS_DOCUMENTO_SGC` + `inferirMimeType` en `iniciarSubidaVersionOficialAction` (`documentos/actions.ts:138-147`) |
| 8 | Caso subido antes de validar | **Cerrado** | `casoParaSubida` antes de `iniciarSubidaSegura` (`casos/actions.ts:30-57`). Carpeta con `caso.codigo`. `retirar` si falla (`:68-71`) |
| 9 | Bucle con 308 sin avance / 0 bytes | **Cerrado** | `files.ts:316-319`, `maximoVueltas` (`:474`), `subirBytesADrive:524`, cliente con `maxPeticiones` (`subir-archivo.ts:37-41`), «Archivo vacío» (`files.ts:549`) |
| 10 | Último trozo no idempotente / sesión caducada | **Cerrado** | `sesionSubida` → `completo` (`index.ts:182`), `files.ts:287-290`. 404/410 → 410 y retiro (`files.ts:305-309`). El cliente no reintenta un 410 (`subir-archivo.ts:64-68`). Los 5xx se reintentan sin backoff (F1 #7) |
| 11 | `X-Inicio-Trozo` ausente / cuerpo sin límite | **Cerrado** | `subidas/[uploadId]/route.ts:28-31`, `leerCuerpoAcotado` (`files-http.ts:53-79`) |
| 12 | Carrera de carpetas / `driveNode` | **Parcial** | Búsqueda previa, coalescencia en vuelo, «la más antigua» por `createdTime`, `!busqueda.ok` → error, unidad compartida y saneamiento (`driveNode.ts:68-97`), lote escalonado (`scores.ts:189`). Sigue sin invalidarse `carpetasCache` si la carpeta desaparece (F1 #2), y el listado de Drive no garantiza ver al instante una carpeta recién creada, así que el riesgo de duplicados es residual |
| 13 | `sinBinario` en seco / fase 2 atascada | **Cerrado** | `migracion.ts:155,174` comprueba el binario antes del `dryRun`. Paginación con cursor (`index.ts:278-302`, `files.ts:537-566`). Quedan la memoria y los duplicados (F3 #3) |
| 14 | Server actions limitadas a 1 MB | **Cerrado** (con resto documentado) | `CampoArchivo` en definitivo, versión oficial, informe PT y casos. `bodySizeLimit: '4mb'`. El CSV de puntajes sigue por server action (≤ 4 MB) |
| 15 | `authkitProxy` redirige `/api/archivos/*` | **Cerrado** | `src/proxy.ts:96`. Los handlers responden 401 JSON (`files.ts:97-102`). No se verificó en vivo |
| 16 | Metadatos inconsistentes al vincular | **Parcial** | `exigirMetadatos` en casos, informe PT, evidencias, versión oficial y `registrarDocumentoSgcVersion`. ARL: PDF ≤ 10 MB. Falta en `upsertDriveRecurso` (F2 #2), y los metadatos de la ARL siguen saliendo del cliente (F3 #4) |
| 17 | Accesibilidad y estado de `SubidaArchivo` | **Cerrado** (UI) / **Parcial** (huérfanos) | Foco al cancelar (`SubidaArchivo.tsx:78-82`). Selector limpio al rechazar por tamaño (`:45-49`). Nombre accesible con el texto visible (`:85`). Descarte si falla `onSubido` (`:65-69`). En `CampoArchivo` persiste el problema de huérfanos y de id perdido (F4 #1) |

---

## Regresiones sobre las Olas A–E
- No encontré regresiones funcionales: la suite completa, tsc y lint pasan.
- F4.7 corrige una violación latente de la frontera cliente/servidor en la captura PT (`useFormularioPT.ts`, `EstadoBadge`), con reexportaciones que conservan los exports públicos de `@/server/rondas`.
- El único cambio que rompe compatibilidad hacia fuera es el de la API de agentes (F4 #3). Es intencionado y está documentado.

---

## Qué haría falta para un 9 o más (por prioridad)
1. **Limpieza real de huérfanos:**
   - una pasada del cron para `activo` sin `entidadId` > 24 h, con papelera en Drive;
   - `retirar` en el `catch` de `registrarVersionOficialAction`, `subirDriveDefinitivoAction` y `uploadPtReportAction`;
   - retirar los `archivos` que se dejan de referenciar al reemplazar la ARL, el definitivo, F-PSEA-19/21 y los certificados, usando `retirarArchivoVinculado`, que hoy es código muerto.

   Hallazgos: F1 #1, F2 #1, F3 #2.
2. **`CampoArchivo`:** conservar el id hasta confirmar el éxito y descartar el archivo al reemplazarlo o al desmontar el componente sin enviar. Añadir una prueba con DOM del bloqueo del envío y del foco (F4 #1-#2).
3. **Ejecutar la fase 1 de la migración en seco en dev** y adjuntar `plan`/`sinBinario`. Limitar la fase 2 por bytes y mandar a la papelera si falla `marcarCopiadoADrive`. Definir la fase 3 (borrado verificado de `_storage`) (F3 #1, #3).
4. **`exigirMetadatos` en `upsertDriveRecurso`**, y copiar desde el registro `archivos` los metadatos de la ARL (F2 #2, F3 #4).
5. **Invalidar `carpetasCache`** cuando Drive responde 404 por el padre. Añadir backoff a los reintentos 5xx del cliente (F1 #2, #7).
6. **Probar en el navegador** las cuatro pantallas de F4.2, ARL, F-PSEA-19/20/21, casos de más de 4,5 MB y la API de agentes con una API key de dev. Corregir las imprecisiones de F4.md (F4 #2, #5).
7. **Pequeños ajustes:** `publica` sin ronda solo para gestores, formato de `driveFileId` en `marcarCopiadoADrive`, filtrar tipos en `upload-sgc-document-versions.mjs`, que `markResultDrive` marque `fallido` en lugar de devolver `null`, y quitar o verificar `?ver=1` con la CSP `sandbox` en Chrome (F1 #3, #4, #6; F2 #5; F3 #5).

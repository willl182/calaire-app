# Evaluación pre-cierre — Ola F — Gemini 4 Neon

| Sección | Nota (1-10) |
|---------|-------------|
| F1 | 8.5 |
| F2 | 8.0 |
| F3 | 6.5 |
| F4 | 8.7 |
| **Global (media)** | 7.93 |

---

## Alcance y comprobaciones ejecutadas

- **Árbol evaluado**: rama `diag/F4-pendientes-archivos`, commit `0bd3a12` en `/home/w421/.t3/worktrees/calaire-app/diag-F4-pendientes-archivos` (9 commits de F4 sobre `4e0bcd7`, aún sin integrar en `main`; esto se consigna como contexto, no como defecto).
- **Comprobaciones de solo lectura ejecutadas en el worktree**:
  - `pnpm test`: **pasa** — 49 archivos de prueba, 256 tests en verde (4.54 s).
  - `pnpm lint`: **pasa** — 0 errores y 0 advertencias.
  - `pnpm exec tsc --noEmit`: **pasa** — 0 errores de tipos.
  - `pnpm sgc:validate-documents`: **pasa** — `Documentos SGC nuevos validos: F-PSEA-19, F-PSEA-20 y F-PSEA-21.`
- **Regla del producto verificada**: ningún flujo activo de la aplicación guarda archivos nuevos en Convex Storage (`src/server/sin-convex-storage.test.ts` verifica la ausencia de `storage.store(` y `storage.generateUploadUrl(` en `convex/**`), todo binario nuevo se escribe en Google Drive, el participante accede exclusivamente mediante el servidor de la app y los registros heredados de `_storage` siguen siendo legibles en los flujos migrados —con la excepción bloqueante de descarga de documentos de casos PT por el participante señalada en F3—.

---

## F1 — Servicio común de archivos

### Resumen de lo comprobado
Se revisaron `convex/schema.ts` (tabla `archivos` e índices), `convex/archivos/index.ts`, `convex/archivos/vinculo.ts`, `convex/archivos/limpieza.ts`, `convex/crons.ts`, `src/lib/archivos.ts`, `src/lib/subir-archivo.ts`, `src/server/files.ts`, `src/server/files-http.ts`, `src/server/google-drive.ts`, `src/server/archivos-rutas.ts`, `src/app/api/archivos/[id]/route.ts`, `src/app/api/archivos/[id]/trozo/route.ts`, `src/components/ui/SubidaArchivo.tsx`, `src/components/ui/CampoArchivo.tsx`, `src/proxy.ts` y sus pruebas (`src/server/files.test.ts`, `src/server/files-download.test.ts`, `src/server/google-drive.test.ts`, `src/lib/subir-archivo.test.ts`, `src/components/ui/SubidaArchivo.test.tsx`, `src/server/frontera-archivos.test.ts`, `src/server/sin-convex-storage.test.ts`).

### Puntos fuertes
- Modelo de datos en Convex limpio (`archivos` con `estado`, `visibilidad`, `entidadTipo`/`entidadId`, `driveFileId`, `driveFolderId`, `driveSesionUrl`, `storageId` heredado e índices por entidad, estado y `driveFileId`).
- Arquitectura sólida de subida resumable en trozos de 4 MiB desde el navegador contra `/api/archivos/[id]/trozo` sin exponer credenciales ni URLs de Google Drive al cliente, con streaming real de descarga (`GET /api/archivos/[id]`) y soporte de `Range` / `206 Partial Content`.
- Endurecimiento de F4 bien diseñado: secreto compartido `ARCHIVOS_SERVER_SECRET` comparado en tiempo constante (SHA-256 + XOR), validación estricta de `sessionUrl` contra SSRF, `leerCuerpoAcotado` para limitar memoria sin depender de `Content-Length`, coalescencia en vuelo para creación de carpetas (`carpetasEnCurso`) y `Server-Timing` + caché acotada de permisos/vínculos.
- Prueba de arquitectura AST (`src/server/frontera-archivos.test.ts`) que impide importar secretos o clientes internos de Drive desde componentes cliente.
- Accesibilidad de `SubidaArchivo` bien resuelta (`aria-live`, `role="progressbar"`, gestión de foco al cancelar con `requestAnimationFrame`, cumplimiento WCAG 2.5.3 en la etiqueta accesible).

### Hallazgos

#### Importante
1. **Caché de verificación de vínculo en `verificarVinculo` indexada solo por `driveFileId` y no por el par `(archivoId, driveFileId)`** — `src/server/files.ts:168-176`
   - **Qué falla**: `vinculos` es un `Set<string>` que guarda únicamente `driveFileId` (`if (vinculos.has(driveFileId)) return true; ... vinculos.add(driveFileId)`). Una vez descargado legítimamente el archivo `idA` ligado a `driveFileId`, cualquier descarga posterior en la misma instancia para un registro `idB` distinto que apunte al mismo `driveFileId` pasa `verificarVinculo(idB, driveFileId)` sin comprobar que `appProperties.calaireArchivoId === idB`. Aunque `ARCHIVOS_SERVER_SECRET` ya evita la falsificación directa desde el cliente, esta caché reduce la defensa en profundidad frente a desajustes internos o registros duplicados.
   - **Cómo verificarlo**: Inspeccionar `src/server/files.ts:168-176`; en una prueba unitaria, llamar a `abrirDescarga('idA')` (con `driveFileId: 'drv-1'` y `appProperties: { calaireArchivoId: 'idA' }`) y luego a `abrirDescarga('idB')` con el mismo `driveFileId: 'drv-1'`: la segunda llamada devolverá `200` sin consultar Drive en vez de `403`.
   - **Corrección concreta**: Cambiar `vinculos` a `Map<string, string>` (`driveFileId -> calaireArchivoId`) o almacenar la clave compuesta `` `${id}:${driveFileId}` `` en el `Set`, y añadir un caso de prueba en `src/server/files-download.test.ts`.

#### Menor
2. **Desincronización visual en `CampoArchivo` tras `submit` y archivo huérfano si el usuario cambia el archivo antes de enviar** — `src/components/ui/CampoArchivo.tsx:49-51,73-77`
   - **Qué falla**: (a) En el listener `submit`, `CampoArchivo` limpia `subido.current = null` y `setArchivo(null)` en un microtask, pero `SubidaArchivo` conserva su estado interno `{ tipo: 'listo', nombre }` («… se subió correctamente.»). Si el formulario falla sin recargar la página o se reintenta el envío, la interfaz sigue mostrando que el archivo está subido mientras bloquea el envío con «Suba el archivo antes de continuar.». (b) Si el usuario sube un archivo A y antes de pulsar enviar elige un archivo B, `onSubido` reemplaza el id en estado sin retirar A, dejando A en `estado: 'activo'` sin `entidadId` (huérfano que el cron de F4.5 no limpia).
   - **Cómo verificarlo**: Revisar `src/components/ui/CampoArchivo.tsx:49-52` y `73-78`; comprobar que `SubidaArchivo` no recibe una prop `resetKey`/callback de reinicio y que `CampoArchivo` no llama a `descartarArchivoSubidoAction` al sustituir `subido.current`.
   - **Corrección concreta**: Pasar un contador `resetKey` (o `key`) a `SubidaArchivo` cuando `CampoArchivo` limpie tras envío exitoso, y si `subido.current` ya tiene un id previo cuando llega un nuevo `onSubido` distinto, invocar `descartarArchivoSubidoAction(anterior)` en segundo plano.

3. **Ventana de hasta 30 s en caché de permisos de descarga entre instancias o al despublicar desde Convex** — `src/server/files.ts:147-161`
   - **Qué falla**: `accesoConCache` almacena el acceso de Drive durante 30 s en memoria del proceso y solo `retirar()` limpia la entrada local (`olvidarPermisos`). Si un gestor despublica un recurso SGC, retira una publicación o revoca acceso en Convex (o desde otra instancia serverless), el participante puede seguir descargando el archivo hasta 30 s con el mismo token. El autor lo documenta honestamente como riesgo asumido en `F4.md`, pero merece seguimiento.
   - **Cómo verificarlo**: Revisar `src/server/files.ts:123-161`; buscar llamadas a `olvidarPermisos` (solo existe en `retirar()`).
   - **Corrección concreta**: Reducir el TTL o restringir la caché únicamente a peticiones de rangos subsiguientes (`Range` presente), o invalidar también en las acciones de despublicación en Next.

4. **Cabecera `Content-Security-Policy: default-src 'none'; sandbox` en `?ver=1` sin validación real en navegador** — `src/server/files.ts:413-420`
   - **Qué falla**: Cuando se solicita `?ver=1` sobre un PDF o imagen (`TIPOS_EN_LINEA`), se envía `Content-Security-Policy: default-src 'none'; sandbox`. Aunque es seguro, en Chrome/Chromium el visor nativo de PDF suele bloquearse bajo `CSP: sandbox` (el propio `F4.md` advierte que falta probarlo en navegador real). Actualmente ningún enlace de la app agrega `?ver=1`, por lo que no rompe pantallas existentes, pero la funcionalidad queda incierta.
   - **Cómo verificarlo**: Revisar `src/server/files.ts:413-420` y comprobar con una apertura real de `/api/archivos/<id>?ver=1` en Chrome/Firefox/Safari para PDF e imágenes.
   - **Corrección concreta**: Probar en navegadores reales; si Chrome bloquea el visor PDF con `sandbox`, restringir `enLinea` únicamente a imágenes o aplicar `sandbox` solo cuando no sea `application/pdf` (manteniendo `X-Content-Type-Options: nosniff` y `Content-Type` validado).

5. **Función exportada sin uso en `convex/archivos/vinculo.ts`** — `convex/archivos/vinculo.ts:98-104`
   - **Qué falla**: `retirarArchivoVinculado` está exportada y documentada, pero no tiene ningún llamador en todo el repositorio (código muerto).
   - **Cómo verificarlo**: Buscar `retirarArchivoVinculado` en `convex/` y `src/`: solo aparece en su definición en `convex/archivos/vinculo.ts:98`.
   - **Corrección concreta**: Usarla al eliminar entidades con archivos vinculados (p. ej. al borrar un instrumento en F-PSEA-21) o eliminarla si no se va a usar.

---

## F2 — SGC en Google Drive

### Resumen de lo comprobado
Se revisaron `convex/sgc/documentos.ts`, `convex/sgc/evidencias.ts`, `convex/sgc/drive.ts`, `convex/sgc/actaInicio.ts`, `convex/sgc/instrumentosRonda.ts`, `convex/sgc/maestro.ts`, `convex/sgc/index.ts`, `src/server/sgc/{documentos,evidencias,drive,actaInicio,instrumentosRonda,maestro}.ts`, las acciones en `src/app/(protected)/dashboard/sgc/documentos/actions.ts`, `src/app/(protected)/dashboard/rondas/[id]/sgc/_acciones/{drive,evidencias}.ts`, `src/app/(protected)/dashboard/rondas/[id]/sgc/f-psea-19/actions.ts`, `src/app/(protected)/dashboard/rondas/[id]/sgc/f-psea-21/actions.ts`, las rutas de descarga de documentos/evidencias/maestro, y `scripts/upload-sgc-document-versions.mjs`.

### Puntos fuertes
- Migración íntegra de los flujos SGC (documentos oficiales, evidencias, recursos Drive definitivos, F-PSEA-19, F-PSEA-20, F-PSEA-21 fotos y exportaciones PDF/XLSX, y maestro de laboratorio) a referencias `archivoId` sobre Drive, preservando la compatibilidad de lectura de los registros heredados de `_storage`.
- Regla de visibilidad de recursos Drive unificada en `esRecursoVisibleParaParticipante` (`convex/sgc/drive.ts`) y reutilizada por `convex/archivos/index.ts` para evitar desalineaciones entre el listado del participante y el control de acceso en descarga.
- F-PSEA-21 y F-PSEA-19 siguen generando sus exportaciones sin pasar por `_storage` y `pnpm sgc:validate-documents` pasa sin incidencias.
- Rol `consulta` y formatos `.md`/`.txt` habilitados correctamente para documentos SGC (`TIPOS_DOCUMENTO_SGC`, `documentoSgcPublicoParaConsulta`).

### Hallazgos

#### Importante
1. **`registrarFotoInstrumentoRondaConfig` no valida `stored.contentType` contra `args.contentType` (hallazgo #16 incompleto)** — `convex/sgc/instrumentosRonda.ts:204-209`
   - **Qué falla**: Valida `args.contentType` contra `['image/jpeg', 'image/png']` y verifica `stored.size !== args.size`, pero **no comprueba** `stored.contentType !== args.contentType` (sí lo hace en `registrarExportacionesInstrumentosConfig` en líneas 356 y 362). Un `archivoId` activo que en realidad sea PDF o CSV (subido por otro flujo) podría registrarse como foto declarando `contentType: 'image/jpeg'`.
   - **Cómo verificarlo**: Leer `convex/sgc/instrumentosRonda.ts:206-209` y compararlo con `convex/sgc/instrumentosRonda.ts:353-364` o con `exigirMetadatos` en `convex/archivos/vinculo.ts`.
   - **Corrección concreta**: Verificar `if (stored.contentType !== args.contentType)` (o usar `exigirMetadatos(ctx, args.archivoId, { mimeType: args.contentType, tamano: args.size })`) y cubrirlo con prueba unitaria.

2. **`upsertDriveRecursoConfig` no valida los metadatos del archivo definitivo vinculado** — `convex/sgc/drive.ts:538-589`
   - **Qué falla**: Cuando `args.definitivo` trae `{ archivoId, fileName, contentType, size }`, la mutación llama a `vincularArchivo` (línea 587), pero no contrasta `fileName`, `contentType` ni `size` contra el registro `archivos` ni verifica límites de tamaño/tipo en Convex. Un llamador directo podría guardar metadatos incoherentes en `sgcDriveRecursos.definitivo` respecto al archivo real de Drive.
   - **Cómo verificarlo**: Inspeccionar `convex/sgc/drive.ts:585-589` y comprobar que no existe llamada a `exigirMetadatos` ni comprobación de `archivo.mimeType`/`archivo.tamano`.
   - **Corrección concreta**: Usar `exigirMetadatos` (o leer `archivos` y tomar/validar `nombre`, `mimeType`, `tamano`) dentro de `vincularDefinitivo` antes de parchear el recurso.

3. **Acciones SGC de registro tras subida no retiran el archivo huérfano si falla la mutación en Convex, y `subirEvidenciaAction` captura `NEXT_REDIRECT` dentro de `try`** — `src/app/(protected)/dashboard/rondas/[id]/sgc/_acciones/drive.ts:137-165`, `src/app/(protected)/dashboard/sgc/documentos/actions.ts:109-132`, `src/app/(protected)/dashboard/rondas/[id]/sgc/_acciones/evidencias.ts:22-38`, `src/app/(protected)/dashboard/rondas/[id]/sgc/f-psea-21/actions.ts:144-157`
   - **Qué falla**:
     - En `subirDriveDefinitivoAction` (`drive.ts:137-165`), `registrarVersionOficialAction` (`documentos/actions.ts:109-132`) y `subirEvidenciaAction` (`evidencias.ts:25-38`), el archivo ya está `activo` en Drive y Convex; si la mutación de dominio falla (validación, permisos, revisión desactualizada), no se llama a `retirar(archivoId, { soloSinVincular: true })` en el `catch`, dejando archivos huérfanos permanentes (el cron de F4.5 solo limpia `pendiente`, no `activo` sin vincular). Lo mismo ocurre en `generarExportacionesInstrumentosAction` (`f-psea-21/actions.ts:144-157`) si falla el segundo binario o `registrarExportacionesInstrumentos`.
     - Además, en `subirEvidenciaAction` (`evidencias.ts:35-38`), `redirectWith(rondaId, 'success', ...)` se invoca dentro del bloque `try` sin `unstable_rethrow(error)` en el `catch` (a diferencia de `drive.ts:163`). Como Next.js implementa `redirect()` lanzando una excepción `NEXT_REDIRECT`, el `catch` intercepta la redirección de éxito y vuelve a redirigir con un estado `error`.
   - **Cómo verificarlo**: Leer `evidencias.ts:22-38` (comprobar ausencia de `unstable_rethrow` o `redirectWith` fuera del `try`) y comparar el `catch` de `drive.ts:162-165` y `documentos/actions.ts:129-132` con el patrón de `uploadCaseDocumentAction` (`casos/actions.ts:68-71`).
   - **Corrección concreta**: Mover `redirectWith(..., 'success', ...)` fuera del `try` (o añadir `unstable_rethrow(error)`) en `evidencias.ts`, y en el `catch` de error real de todas las acciones SGC retirar los `archivoId` recién subidos con `retirar(id, { soloSinVincular: true })`.

4. **`eliminarInstrumentoRondaConfig` deja las fotos del instrumento activas en Convex y sin enviar a la papelera de Drive** — `convex/sgc/instrumentosRonda.ts:276-288`, `src/app/(protected)/dashboard/rondas/[id]/sgc/f-psea-21/actions.ts:56-60`
   - **Qué falla**: Al retirar una foto individual (`retirarFotoInstrumentoRondaConfig`), la mutación devuelve `archivoId` y la acción de Next llama a `retirar(archivoId)`. Sin embargo, al eliminar el instrumento completo (`eliminarInstrumentoRondaConfig`), se borra el ítem sin devolver `fotoGeneralArchivoId`/`fotoPlacaArchivoId` ni retirarlos en Drive/Convex.
   - **Cómo verificarlo**: Comparar `eliminarInstrumentoRondaConfig` (`convex/sgc/instrumentosRonda.ts:276-288`, `returns: v.null()`) con `retirarFotoInstrumentoRondaConfig` (`convex/sgc/instrumentosRonda.ts:290+`).
   - **Corrección concreta**: Devolver los `archivoId` de las fotos del ítem eliminado desde `eliminarInstrumentoRondaConfig` y llamar a `retirar()` en `eliminarInstrumentoRondaAction`.

#### Menor
5. **Inconsistencia de carpeta y de tipos admitidos en `scripts/upload-sgc-document-versions.mjs`** — `scripts/upload-sgc-document-versions.mjs:26,34,76`
   - **Qué falla**: (a) El script sube a `carpetaArchivosDrive(['SGC', 'Documentos'])` (`Archivos de la aplicación/SGC/Documentos`), mientras la aplicación sube a `rutaTransversal('SGC', 'Documentos')` (`Archivos de la aplicación/Transversal/SGC/Documentos`, `documentos/actions.ts:145`). (b) El mapa `contentTypes` incluye `.doc` (`application/msword`, rechazado por `TIPOS_ARCHIVO_ADMITIDOS` en `crearArchivoPendiente`) y `.xls` (`application/vnd.ms-excel`, que sí se sube a Drive pero luego es rechazado por `registrarVersionOficial` al no estar en `TIPOS_DOCUMENTO_SGC`, dejando huérfanos en Drive).
   - **Cómo verificarlo**: Comparar `scripts/upload-sgc-document-versions.mjs:24-36,76` con `src/app/(protected)/dashboard/sgc/documentos/actions.ts:143-145` y `src/lib/archivos.ts`.
   - **Corrección concreta**: Alinear la carpeta a `['Transversal', 'SGC', 'Documentos']`, restringir `contentTypes` a los tipos de `TIPOS_DOCUMENTO_SGC` (o validar antes de subir a Drive) y retirar el archivo si falla `registrarVersionOficial`.

6. **Desalineación de acceso si se retira el recurso Drive de F-PSEA-19 sin despublicar el acta** — `convex/sgc/actaInicio.ts:224-229`, `convex/archivos/index.ts:45-48`
   - **Qué falla**: El PDF de F-PSEA-19 vincula su archivo a `entidadTipo: 'sgcActasInicio'` y además lo registra en `sgcDriveRecursos.definitivo`. Si un gestor retira el recurso Drive F-PSEA-19 con `retirarDriveRecursoConfig` sin cambiar el estado de `sgcActasInicio`, el resolvedor `publicadoPorEntidad.sgcActasInicio` sigue devolviendo `true` para el participante.
   - **Cómo verificarlo**: Leer `convex/sgc/actaInicio.ts:224-230` y `convex/archivos/index.ts:45-48`.
   - **Corrección concreta**: Sincronizar el retiro del recurso F-PSEA-19 con el estado del acta o verificar en `publicadoPorEntidad.sgcActasInicio` que el recurso Drive correspondiente no esté retirado.

---

## F3 — PT, certificados, fichas/ARL, casos y migración de `_storage`

### Resumen de lo comprobado
Se revisaron `convex/pt/{scores,certificates,certificate_generation,cases}.ts`, `convex/_lib/driveNode.ts`, `convex/fichas/index.ts`, `convex/migrations.ts`, `src/server/rondas/{resultados,casos}.ts`, `src/app/(protected)/dashboard/rondas/[id]/resultados/actions.ts`, `src/app/(protected)/ronda/[codigo]/resultados/{informe,certificado}/route.ts`, `src/app/(protected)/ronda/[codigo]/casos/actions.ts`, `src/app/(protected)/ronda/[codigo]/casos/[casoId]/page.tsx`, `src/app/(protected)/ronda/[codigo]/casos/[casoId]/documentos/[versionId]/route.ts`, `src/app/(protected)/dashboard/rondas/[id]/casos/[casoId]/documentos/[versionId]/route.ts`, las rutas de `expediente.zip`, `src/components/ficha/FormularioRegistro.tsx`, `src/app/(protected)/dashboard/rondas/[id]/participantes/[participanteId]/ficha/EditorFichaAdmin.tsx`, `src/server/files.ts` (`copiarHeredadosADrive`) y `src/app/api/admin/archivos/migrar-heredados/route.ts`.

### Puntos fuertes
- Generación de certificados PDF en `convex/_lib/driveNode.ts` bien resuelta con subida directa a Google Drive (sin fallback a `_storage`), soporte de Shared Drives (`GOOGLE_DRIVE_SHARED_DRIVE_ID`), escalonamiento de lotes en `prepareCertificates`, validación de respuestas HTTP y saneamiento de nombres de carpeta.
- Subida del informe general PT y de documentos de casos migrada a trozos de 4 MiB en Drive con validación previa de acceso/estado y carpeta estructurada (`Rondas/<codigo>/Casos/<caso.codigo>`).
- Soporte de ARL en ambos editores de ficha (participante y administración) migrado a `<SubidaArchivo>` con validación en Convex de PDF ≤ 10 MB y conservación estricta de los heredados.
- Migración en dos fases (`migrarLote` + `copiarHeredadosADrive` con `POST /api/admin/archivos/migrar-heredados`) idempotente, paginada con `cursor`, `dryRun` por defecto y sin borrar `_storage`.

### Hallazgos

#### Bloqueante
1. **Descarga de documentos de casos PT por el participante completamente rota (siempre 404 para cualquier archivo nuevo en Drive)** — `src/app/(protected)/ronda/[codigo]/casos/[casoId]/documentos/[versionId]/route.ts:6-18`
   - **Qué falla**: `F3.2` migró a `respuestaDesdeUrl` la ruta de administración (`src/app/(protected)/dashboard/rondas/[id]/casos/[casoId]/documentos/[versionId]/route.ts`) y a `leerContenidoDeUrl` el generador de `expediente.zip`, pero **dejó sin migrar la ruta de descarga del participante** `src/app/(protected)/ronda/[codigo]/casos/[casoId]/documentos/[versionId]/route.ts` (enlazada directamente desde `src/app/(protected)/ronda/[codigo]/casos/[casoId]/page.tsx:23`). Para todo documento nuevo en Drive, `getPtCaseDocument` (`convex/pt/cases.ts:266`) devuelve `url: '/api/archivos/<archivoId>'` (ruta relativa). La ruta del participante ejecuta `await fetch(file.url)` en Node.js sobre esa ruta relativa, lo que lanza `TypeError: Failed to parse URL`, capturado por el `catch` de la línea 16 que responde siempre `404 { "error": "not_found_or_forbidden" }`. Además, `F3.md` afirmaba erróneamente que las rutas de descarga de casos ya usaban `respuestaDesdeUrl`.
   - **Cómo reproducirlo o verificarlo**:
     1. Inspeccionar `src/app/(protected)/ronda/[codigo]/casos/[casoId]/documentos/[versionId]/route.ts:6-18` y `convex/pt/cases.ts:266`.
     2. En el flujo real: subir cualquier versión de documento en un caso PT (se guarda con `archivoId` y `storageId: null`) y hacer clic en el enlace de descarga en `/ronda/<codigo>/casos/<casoId>`. La petición `GET` devuelve `404`.
   - **Corrección concreta**: Reemplazar el `fetch(file.url)` por `respuestaDesdeUrl(file.url, { nombre: file.nombreArchivo, mimeType: file.contentType })` (igual que en la ruta de administración), devolver el error de `ArchivoError` o `404` cuando corresponda, y añadir una prueba unitaria para ambas rutas de descarga de casos (`participante` y `dashboard`).

#### Importante
2. **`uploadPtReportAction` no retira el archivo huérfano en Drive si falla `registrarPtGeneralReport`** — `src/app/(protected)/dashboard/rondas/[id]/resultados/actions.ts:39-47`
   - **Qué falla**: Si la validación de tipo (línea 40) o `registrarPtGeneralReport` falla (por ejemplo, no existe borrador importado o la evaluación ya fue publicada), el PDF subido previamente por trozos permanece `activo` sin vincular en Convex y en Drive.
   - **Cómo verificarlo**: Leer `src/app/(protected)/dashboard/rondas/[id]/resultados/actions.ts:39-47`; no hay llamada a `retirar(archivo.archivoId, { soloSinVincular: true })` en el `catch`.
   - **Corrección concreta**: Guardar `archivoId` fuera del `try` (o tras `infoArchivoSubido`) y llamar a `await retirar(archivoId, { soloSinVincular: true }).catch(...)` en el `catch` antes de redirigir con error (sin ejecutarlo cuando `error` sea `NEXT_REDIRECT`).

3. **`uploadCaseDocumentAction` invoca `retirar()` sin `{ soloSinVincular: true }`** — `src/app/(protected)/ronda/[codigo]/casos/actions.ts:70`
   - **Qué falla**: Aunque actualmente está protegido por `casoParaSubida` (exige `!datos.admin`) y por Convex (un no-gestor nunca puede retirar un archivo vinculado), pasar `{ soloSinVincular: true }` explícitamente al `retirar(archivo.archivoId)` en el `catch` evita que un futuro cambio de roles permita retirar por error un archivo ya vinculado si se reenvía un `archivo_id` existente.
   - **Cómo verificarlo**: Leer `src/app/(protected)/ronda/[codigo]/casos/actions.ts:68-71`.
   - **Corrección concreta**: Cambiar a `await retirar(archivo.archivoId, { soloSinVincular: true })`.

#### Menor
4. **`respuestaDesdeUrl` y las rutas proxy de PT/casos no reenvían la cabecera `Range`** — `src/server/files.ts:497-509`, `src/app/(protected)/ronda/[codigo]/resultados/{informe,certificado}/route.ts`, `src/app/(protected)/dashboard/rondas/[id]/casos/[casoId]/documentos/[versionId]/route.ts`
   - **Qué falla**: `respuestaDesdeUrl` llama a `abrirDescarga(id)` sin pasar la cabecera `Range` de la petición entrante (ni siquiera la recibe como parámetro), perdiendo las descargas por rangos/reanudables para informes PT, certificados y documentos de casos.
   - **Cómo verificarlo**: Leer `src/server/files.ts:497-500` y las rutas mencionadas.
   - **Corrección concreta**: Aceptar `range?: string | null` en `respuestaDesdeUrl` y pasarlo a `abrirDescarga(id, { range })` desde las rutas `GET`.

5. **Fase 2 de migración (`copiarHeredadosADrive`) usa `rondaId` crudo en la carpeta de Drive y puede dejar binario huérfano si falla `marcarCopiadoADrive`** — `src/server/files.ts:555-563`
   - **Qué falla**: (a) Construye la carpeta `['Migrados', archivo.rondaId ?? 'Transversal', archivo.entidadTipo ?? 'otros']` usando el ID interno de Convex en lugar del código legible de la ronda (`rutaDeRonda`). (b) Si `subirBytesADrive` tiene éxito pero `marcarCopiadoADrive` falla (p. ej. fallo transitorio de Convex), el binario subido a Drive no se manda a la papelera y en el siguiente intento se creará otro archivo duplicado en Drive.
   - **Cómo verificarlo**: Revisar `src/server/files.ts:555-563`.
   - **Corrección concreta**: Resolver el código legible de la ronda (o aceptarlo en `heredadosPendientesDeCopia`) y, si falla `marcarCopiadoADrive`, enviar `subido.fileId` a la papelera con `trashGoogleDriveFile`.

6. **`validarArchivosArl` no comprueba coherencia de `seguridadSocialArlContentType`/`Size` enviados ni excluye convivencia simultánea con `storageId` en la misma fila** — `convex/fichas/index.ts:393-419`
   - **Qué falla**: Comprueba correctamente que el `archivoId` sea `application/pdf` ≤ 10 MB y que no se registren `storageId` nuevos, pero no valida si la misma fila trae simultáneamente un `seguridadSocialArlArchivoId` y un `seguridadSocialArlStorageId` heredado, ni contrasta los metadatos textuales del acompañante contra el registro `archivos`.
   - **Cómo verificarlo**: Revisar `convex/fichas/index.ts:401-419`.
   - **Corrección concreta**: Cuando `item.seguridadSocialArlArchivoId` esté presente, limpiar o rechazar `item.seguridadSocialArlStorageId` y derivar/validar los metadatos desde `archivo`.

7. **Función heredada sin uso en `src/server/rondas/resultados.ts`** — `src/server/rondas/resultados.ts:28-39`
   - **Qué falla**: `uploadPtGeneralReport` quedó sin llamadores tras la migración de F4.2 a subida por trozos (`registrarPtGeneralReport`).
   - **Cómo verificarlo**: Buscar `uploadPtGeneralReport` en `src/`: solo figura su definición.
   - **Corrección concreta**: Eliminarla para evitar código muerto y posibles confusiones futuras.

---

## F4 — Pendientes de cierre y revisión de seguridad

### Resumen de lo comprobado
Se contrastaron punto por punto `F4.md` (pasos `F4.0`–`F4.7` y `F4.S1`–`F4.S4`) y los 17 hallazgos de `REVISION-F-gemini.md` contra los 9 commits de `diag/F4-pendientes-archivos` (`4e0bcd7..0bd3a12`), incluyendo: `convex/archivos/{index,vinculo,limpieza}.ts`, `convex/crons.ts`, `convex/agent/{archivos,sgc,sgcMutations,index}.ts`, `src/server/agent-router/{archivos,index}.ts`, `src/app/api/admin/archivos/migrar-heredados/route.ts`, `src/proxy.ts`, `next.config.ts`, `src/server/files.ts`, `src/server/google-drive.ts`, `src/components/ui/{CampoArchivo,SubidaArchivo}.tsx`, y la batería de pruebas añadida en F4.

### Puntos fuertes
- Respuesta muy rigurosa a la revisión de seguridad: **15 de los 17 hallazgos** de `REVISION-F-gemini.md` quedaron cerrados de forma verificable, incluyendo todos los críticos (#1–#3) y todos los altos (#4–#8).
- Excelente cobertura de pruebas nuevas centradas en seguridad y resiliencia (`src/server/files-download.test.ts`, `src/server/frontera-archivos.test.ts`, `src/server/sin-convex-storage.test.ts`, `src/server/agent-router/archivos.test.ts`, ampliaciones en `files.test.ts`, `google-drive.test.ts` y `SubidaArchivo.test.ts`).
- El test AST de frontera (`frontera-archivos.test.ts`) detectó y obligó a corregir 3 fugas reales de módulos de servidor hacia el cliente.
- API de agentes (`/agent/v1/sgc/evidencias/:serieId/archivo` y descarga streaming) bien integrada sobre el mismo almacén Drive y con rechazo explícito de `_storage`.
- `F4.md` es transparente al listar riesgos residuales (regenerar `convex/_generated/api.d.ts`, TTL de 30 s, verificación en navegador real de `CSP: sandbox`).

### Hallazgos

#### Importante
1. **Dos hallazgos bajos de `REVISION-F-gemini.md` (#16 y #17) quedaron solo parcialmente cerrados y la revisión de F4 no detectó la regresión bloqueante en la descarga de casos del participante** — `convex/sgc/instrumentosRonda.ts:206-209`, `convex/sgc/drive.ts:585-589`, `src/components/ui/CampoArchivo.tsx:49-51,73-77`, `src/app/(protected)/ronda/[codigo]/casos/[casoId]/documentos/[versionId]/route.ts:7`
   - **Qué falla**: `F4.md` declara cerrados todos los hallazgos `#1–#17`, pero en el código real: (a) en #16 faltó validar `stored.contentType` en `registrarFotoInstrumentoRondaConfig` y metadatos del definitivo en `upsertDriveRecursoConfig`; (b) en #17 quedaron la desincronización visual de `CampoArchivo` tras `submit` y los huérfanos al reemplazar archivo antes de enviar; (c) al endurecer `casos` (#8 y F4.2) no se auditó ni probó la ruta `GET /ronda/[codigo]/casos/[casoId]/documentos/[versionId]`, que sigue rota para archivos Drive.
   - **Cómo verificarlo**: Contrastar la tabla de `F4.md` con los archivos citados arriba.
   - **Corrección concreta**: Cerrar los puntos de #16 y #17, arreglar la ruta de descarga de casos del participante y actualizar `F4.md`.

2. **El cron de limpieza (`F4.5`) solo limpia `pendiente`, sin mecanismo para huérfanos `activo` sin vincular** — `convex/archivos/limpieza.ts`, `convex/crons.ts`
   - **Qué falla**: Al mover la subida a trozos (F4.2) antes de enviar el formulario, el archivo pasa a `estado: 'activo'` con `entidadId: null` en cuanto termina el último trozo. Si el usuario cierra la pestaña antes de enviar el formulario, cambia de archivo en `CampoArchivo`, o falla una de las acciones SGC/PT que no hacen `retirar()`, ese archivo queda `activo` sin `entidadId` indefinidamente: `limpiarPendientesAntiguos` solo consulta el índice `by_estado` con `estado === 'pendiente'`.
   - **Cómo verificarlo**: Leer `convex/archivos/limpieza.ts` y comprobar que únicamente procesa `estado: 'pendiente'`.
   - **Corrección concreta**: Añadir una tarea periódica (o extender el cron) que, tras una ventana segura (p. ej. 24–48 h desde `createdAt`), retire en Convex y mande a la papelera de Drive los registros en `estado: 'activo'` con `entidadId == null` (y `rondaParticipanteId`/`entidadTipo` sin vincular), respetando excepciones explícitas si las hubiera.

#### Menor
3. **`POST /api/admin/archivos/migrar-heredados` no está en `unauthenticatedPaths` de `src/proxy.ts`** — `src/proxy.ts:7-18`, `src/app/api/admin/archivos/migrar-heredados/route.ts:22-25`
   - **Qué falla**: El route handler comprueba `getAuthUser()` y devuelve `401` JSON si no hay sesión, pero `src/proxy.ts` solo excluye `/api/archivos/:path*`. Por ello, una petición `POST` sin sesión a `/api/admin/archivos/migrar-heredados` recibe una redirección HTML hacia `/login` en lugar del `401` JSON esperado por clientes HTTP/scripts administrativos.
   - **Cómo verificarlo**: Revisar `src/proxy.ts:7-18` y `src/app/api/admin/archivos/migrar-heredados/route.ts:19-25`.
   - **Corrección concreta**: Añadir `/api/admin/archivos/:path*` a `unauthenticatedPaths` en `src/proxy.ts` (la ruta ya valida sesión y rol `admin` en Next y en Convex).

4. **Edición manual de `convex/_generated/api.d.ts` y pequeñas inexactitudes en reportes de avance** — `convex/_generated/api.d.ts`, `_workspace/progreso/F4.md`, `_workspace/progreso/F3.md`
   - **Qué falla**: (a) `convex/_generated/api.d.ts` se editó a mano (ya avisado en `F4.md`); aunque pasa `tsc --noEmit`, debe regenerarse con `convex dev`/`codegen` al integrar. (b) `F4.md` reporta «256 en 51 archivos», pero `pnpm test` ejecuta 256 tests en **49** archivos. (c) `F3.md` reportaba que las descargas de casos ya leían con `respuestaDesdeUrl`, lo cual no era cierto para la ruta del participante.
   - **Cómo verificarlo**: Ejecutar `pnpm test` en el worktree (`Test Files  49 passed (49) | Tests  256 passed (256)`).
   - **Corrección concreta**: Regenerar `convex/_generated/` con Convex al hacer merge y corregir los reportes de cierre tras arreglar la ruta de casos.

5. **Evidencias retiradas siguen siendo descargables por el endpoint de agentes (consistente con el dashboard, pero conviene explicitarlo)** — `convex/agent/archivos.ts:104-134`, `convex/agent/sgcMutations.ts:268-279`
   - **Qué falla**: `retirarEvidenciaVersionDefinition` marca `estado: 'retirada'` sin retirar el registro `archivos`, y `accesoEvidenciaDefinition` sirve la descarga aunque `version.estado === 'retirada'`. Esto coincide con `sgc/evidencias.ts:getDownloadUrl` (útil para auditoría interna ISO/IEC 17043), pero conviene dejar explícito en código/pruebas que es intencional o bloquearlo si el contrato de agente no debe descargar versiones retiradas.
   - **Cómo verificarlo**: Leer `convex/agent/sgcMutations.ts:268-279` y `convex/agent/archivos.ts:104-123`.
   - **Corrección concreta**: Documentar explícitamente la política de retención de evidencias retiradas en `accesoEvidenciaDefinition` y añadir un test de contrato en `src/server/agent-router/archivos.test.ts`.

---

## Estado de los hallazgos #1–#17 de `REVISION-F-gemini.md`

| # | Severidad original | Estado | Evidencia en `diag/F4-pendientes-archivos` (`0bd3a12`) |
|---|---|---|---|
| **#1** | Crítico | **Cerrado** | `exigirServidor` con SHA-256 + XOR en tiempo constante en las 9 funciones de `convex/archivos/index.ts`; validación de `mimeType`/`tamano`/`nombre`/`driveFileId`; `appProperties.calaireArchivoId` verificado en `src/server/files.ts:168-176` (nota: ajustar clave de caché a `(id, driveFileId)`); `TIPOS_EN_LINEA` + `CSP: default-src 'none'; sandbox` en `src/server/files.ts:413-420`. |
| **#2** | Crítico | **Cerrado** | `esUrlSesionDrive` (`https`, `www.googleapis.com`, `/upload/drive/v3/`, sin puerto ni credenciales) aplicado en `convex/archivos/index.ts` (`registrarSesionSubida`), `src/server/google-drive.ts` (`createGoogleDriveResumableSession` y `uploadGoogleDriveChunk`), más `exigirServidor`. |
| **#3** | Crítico | **Cerrado** | `sesionSubida` y `accesoArchivo` exigen `exigirServidor` en `convex/archivos/index.ts`; ninguna query pública expone `driveSesionUrl`, `driveFileId` ni `storageUrl`. |
| **#4** | Alto | **Cerrado** | `retirarArchivo` en `convex/archivos/index.ts:232-238` restringe a no-gestores a archivos propios y `!archivo.entidadId`; parámetro `soloSinVincular` añadido también para descartes de UI. |
| **#5** | Alto | **Cerrado** | `publicadoPorEntidad.sgcDriveRecursos` (`convex/archivos/index.ts:34-39`) usa `esRecursoVisibleParaParticipante(recurso)` y exige `definitivo.archivoId === archivo._id`. |
| **#6** | Alto | **Cerrado** | Eliminadas las 4 mutaciones `generateUploadUrl` y sus wrappers; eliminado fallback a `ctx.storage.store` en `convex/pt/certificate_generation.ts`; `exigirArchivoNuevo` bloquea `storageId` nuevos; agente sube evidencias a Drive (`POST /agent/v1/sgc/evidencias/:serieId/archivo`) y ruta vieja rechaza con `MENSAJE_STORAGE_RECHAZADO`; test guardia `src/server/sin-convex-storage.test.ts`. |
| **#7** | Alto | **Cerrado** | `documentoSgcPublicoParaConsulta` en `convex/archivos/index.ts:66-77` autoriza rol `consulta` en documentos SGC públicos; `TIPOS_DOCUMENTO_SGC` y `inferirMimeType` habilitan `.md` y `.txt`. |
| **#8** | Alto | **Cerrado** | `casoParaSubida` (`src/app/(protected)/ronda/[codigo]/casos/actions.ts:30-38`) valida acceso, ronda y estado antes de tocar Drive; ruta usa `caso.codigo`; `uploadCaseDocumentAction` retira el archivo en `catch`. |
| **#9** | Medio | **Cerrado** | Avance estricto (`received > inicio`) y tope de vueltas (`maximoVueltas` / `maxPeticiones`) en `src/server/files.ts`, `src/lib/subir-archivo.ts`; archivos heredados de 0 bytes rechazados en `src/server/files.ts:549`. |
| **#10** | Medio | **Cerrado** | `sesionSubida` devuelve `{ completo: true, tamano }` si ya está `activo` y `subirTrozo` responde `completo` ante reintento del último trozo; `GoogleDriveHttpError` mapea 404/410 → 410 retirando pendiente y sin reintentos en cliente. |
| **#11** | Medio | **Cerrado** | `X-Inicio-Trozo` validada con `/^\d{1,15}$/` en `src/app/api/archivos/[id]/trozo/route.ts`; `leerCuerpoAcotado` corta el stream en `TAMANO_TROZO` sin confiar en `Content-Length`. |
| **#12** | Medio | **Cerrado** | Coalescencia en vuelo (`carpetasEnCurso`) + re-búsqueda `orderBy: 'createdTime'` en `src/server/google-drive.ts` y `convex/_lib/driveNode.ts`; `driveNode.ts` verifica `busqueda.ok`, soporta `GOOGLE_DRIVE_SHARED_DRIVE_ID` y sanea segmentos; `prepareCertificates` escalona el lote. |
| **#13** | Medio | **Cerrado** | `migrarLote` comprueba `ctx.db.system.get(storageId)` en `dryRun` (poblando `sinBinario` sin incluirlo en `plan`); `heredadosPendientesDeCopia` y `copiarHeredadosADrive` paginan con `cursor` y disponen de `POST /api/admin/archivos/migrar-heredados`. |
| **#14** | Medio | **Cerrado** | Los 4 formularios con archivo en UI migrados a `<CampoArchivo>` + `<SubidaArchivo>` (trozos de 4 MiB); `evidencias.ts` preparado con `iniciarSubidaEvidenciaAction`; `next.config.ts` fija `serverActions.bodySizeLimit: '4mb'` para el CSV de puntajes PT. |
| **#15** | Medio | **Cerrado** | `/api/archivos/:path*` añadido a `unauthenticatedPaths` en `src/proxy.ts:17` (conviene añadir también `/api/admin/archivos/:path*`). |
| **#16** | Bajo | **Parcial** | `exigirMetadatos` aplicado en casos, puntajes PT, evidencias, maestro y documentos SGC, y PDF ≤ 10 MB en ARL; **falta** validar `stored.contentType` en `convex/sgc/instrumentosRonda.ts:206-209` y metadatos del definitivo en `convex/sgc/drive.ts:585-589`. |
| **#17** | Bajo | **Parcial** | Foco al cancelar (`requestAnimationFrame`), `limpiarSelector()` en exceso de tamaño, etiqueta WCAG 2.5.3 y descarte en `onSubido` fallido implementados en `SubidaArchivo.tsx`; **quedan** la desincronización visual tras `submit` y huérfanos al reemplazar archivo antes de enviar en `CampoArchivo.tsx:49-51,73-77`. |

---

## Qué haría falta para un 9 o más

Ordenado por prioridad de impacto (bloqueante → importante → pulido):

1. **[P0 — Bloqueante, sube F3 de 6.5 a ~9.0]** Migrar `src/app/(protected)/ronda/[codigo]/casos/[casoId]/documentos/[versionId]/route.ts` de `fetch(file.url)` a `respuestaDesdeUrl(file.url, { nombre: file.nombreArchivo, mimeType: file.contentType })` (reenviando `Range`) y añadir pruebas unitarias para la descarga de casos tanto del participante como de administración.
2. **[P1 — Importante, sube F2 y cierra #16 al 100 %]** Completar la validación de metadatos en Convex en `convex/sgc/instrumentosRonda.ts:206-209` (`stored.contentType === args.contentType`) y en `convex/sgc/drive.ts:585-589` (`exigirMetadatos` sobre `definitivo.archivoId`).
3. **[P1 — Importante, sube F2 y F3]** Corregir `subirEvidenciaAction` (`src/app/(protected)/dashboard/rondas/[id]/sgc/_acciones/evidencias.ts:35-38`) sacando `redirectWith(..., 'success', ...)` del `try` (o usando `unstable_rethrow`) y añadir retirada de huérfanos `retirar(archivoId, { soloSinVincular: true })` en el `catch` de `subirDriveDefinitivoAction`, `registrarVersionOficialAction`, `subirEvidenciaAction`, `generarExportacionesInstrumentosAction`, `uploadPtReportAction` y `uploadCaseDocumentAction`. Retirar también las fotos al eliminar un instrumento en `eliminarInstrumentoRondaConfig`.
4. **[P1 — Importante, sube F1]** Cambiar la caché `vinculos` en `src/server/files.ts:168-176` para indexar por `(archivoId, driveFileId)` (p. ej. `Map<string, string>` de `driveFileId -> calaireArchivoId`) con prueba unitaria dedicada.
5. **[P1 — Importante, sube F4]** Extender `convex/archivos/limpieza.ts` (o un cron hermano) para limpiar archivos `activo` con `entidadId == null` que lleven más de 24–48 h sin vincularse, cerrando la fuga de huérfanos generados por subidas previas al envío del formulario.
6. **[P2 — Pulido, sube F1/F2/F3/F4 por encima de 9]**
   - Sincronizar el reinicio visual de `SubidaArchivo` desde `CampoArchivo` tras `submit` y descartar el archivo previo si el usuario elige otro antes de enviar (cierra #17 al 100 %).
   - Propagar la cabecera `Range` en `respuestaDesdeUrl` y añadir `/api/admin/archivos/:path*` a `unauthenticatedPaths` en `src/proxy.ts`.
   - Alinear carpeta (`Transversal/SGC/Documentos`) y tipos permitidos en `scripts/upload-sgc-document-versions.mjs`.
   - Eliminar el código muerto (`retirarArchivoVinculado` si no se adopta y `uploadPtGeneralReport`).
   - Verificar en navegador real (Chrome/Firefox) el comportamiento de `CSP: default-src 'none'; sandbox` con `?ver=1` para PDF, regenerar `convex/_generated/` con Convex al integrar la rama `diag/F4-pendientes-archivos`, y corregir las cifras/afirmaciones menores en `F3.md` y `F4.md`.
